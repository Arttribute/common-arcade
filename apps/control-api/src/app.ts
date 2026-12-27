import {
  publishedReleases,
  releaseIsPublished,
  type GamePublicationRecord,
} from './publication.js'
import { REVIEWS_PER_SESSION, reviewStrategy } from './coaching.js'
import { catalogMetadata } from './catalog.js'
import { createBrowserTestApi } from './browser-tests.js'
import { createRecordingApi } from './recordings.js'
import { bodyLimit } from 'hono/body-limit'
import {
  CommonsServiceError,
  CopilotRequestError,
  commonsRequest,
  createStudioApi,
  type CopilotJobInvocation,
} from './studio.js'
import {
  commonsDelegation,
  createAuthenticator,
  IdentityError,
} from './identity.js'
import {
  DynamoDocumentStore,
  MemoryDocumentStore,
  StoreConflict,
  type DocumentStore,
} from './store.js'
import { getTicTacToeManifest } from '@common-arcade/example-tic-tac-toe'
import { gameDocumentSchema, type StudioRelease } from '@common-arcade/studio'
import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import { requestId } from 'hono/request-id'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { z, ZodError } from 'zod'
import {
  LocalArcadePlatform,
  LocalPlatformError,
} from '@common-arcade/match-worker-service'
import {
  ARCADE_API_VERSION,
  MAX_CONTROL_REQUEST_BYTES,
  realtimeEnvelopeSchema,
  type ProblemDetails,
} from '@common-arcade/protocol'
import {
  createPreferencePolicy,
  TicTacToeTestRun,
} from '@common-arcade/test-arena'
import type { DiagnosticDomain } from '@common-arcade/diagnostics'

const startedAt = new Date().toISOString()

export interface ControlApiOptions {
  readonly store?: DocumentStore
  readonly allowLocalAuth?: boolean
  readonly platform?: LocalArcadePlatform
  readonly publicBaseUrl?: string
  readonly realtimeUrl?: string
  readonly logRequests?: boolean
  readonly workerSecret?: string
  readonly dispatchCopilotJob?: (
    invocation: CopilotJobInvocation,
  ) => Promise<void>
}

class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: ContentfulStatusCode,
    readonly retryable: boolean,
    message: string,
  ) {
    super(message)
    this.name = 'ApiError'
  }
}

const createMatchBody = z
  .object({
    releaseId: z.string().min(1),
    configuration: z.json().optional(),
    seed: z.string().min(1).max(200).optional(),
    visibility: z.enum(['public', 'unlisted', 'private']).default('unlisted'),
    lobby: z
      .object({
        joinPolicy: z.enum(['open', 'invite-only']).default('open'),
        allowedControllers: z
          .array(z.enum(['human', 'agent']))
          .min(1)
          .max(2)
          .default(['human', 'agent']),
        invitedActorIds: z
          .array(z.string().min(1).max(200))
          .max(100)
          .default([]),
        spectating: z.enum(['enabled', 'disabled']).default('enabled'),
      })
      .strict()
      .optional(),
    series: z
      .object({
        maximumRounds: z.number().int().min(1).max(99).default(1),
        restartPolicy: z
          .enum(['automatic', 'owner', 'unanimous'])
          .default('owner'),
      })
      .strict()
      .optional(),
  })
  .strict()

const claimSeatBody = z
  .object({
    controllerId: z.string().min(1).max(200),
    controllerKind: z.enum(['human', 'agent']).default('human'),
  })
  .strict()

const joinMatchBody = claimSeatBody

const findMatchBody = createMatchBody.omit({ visibility: true }).extend({
  controllerId: z.string().min(1).max(200),
  controllerKind: z.enum(['human', 'agent']).default('human'),
})

const createSessionBody = z
  .object({
    mode: z.enum(['control', 'spectate']),
    seatId: z.string().min(1).optional(),
    controllerId: z.string().min(1).max(200).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (
      value.mode === 'control' &&
      (value.seatId === undefined || value.controllerId === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        message: 'Control sessions require seatId and controllerId',
      })
    }
  })

const createTestRunBody = z
  .object({
    seed: z.string().min(1).max(200).default('test-arena-seed'),
    firstPreference: z
      .array(z.number().int().min(0).max(8))
      .min(1)
      .default([4, 0, 2, 6, 8, 1, 3, 5, 7]),
    secondPreference: z
      .array(z.number().int().min(0).max(8))
      .min(1)
      .default([0, 2, 6, 8, 4, 1, 3, 5, 7]),
    execution: z.enum(['step', 'complete']).default('complete'),
  })
  .strict()

const diagnosticQuery = z
  .object({
    category: z
      .enum([
        'build',
        'runtime',
        'transport',
        'policy',
        'adaptation',
        'coordination',
        'security',
        'test',
      ])
      .optional(),
    seatId: z.string().optional(),
    level: z.enum(['debug', 'info', 'warn', 'error']).optional(),
    type: z.string().optional(),
    afterSequence: z.coerce.number().int().nonnegative().optional(),
  })
  .strict()

function corsOrigins() {
  return new Set(
    (
      process.env.ARCADE_CORS_ORIGINS ??
      'http://localhost:3000,http://localhost:4100,https://arcade.agentcommons.io'
    )
      .split(',')
      .map((origin) => origin.trim())
      .filter(Boolean),
  )
}

function problem(
  error: unknown,
  requestIdValue: string,
): { body: ProblemDetails; status: ContentfulStatusCode } {
  if (error instanceof CommonsServiceError) {
    return {
      status: error.status,
      body: {
        type: 'about:blank',
        title: error.name,
        status: error.status,
        detail: error.message,
        code:
          error.status === 401
            ? 'COMMONS_AUTH_REQUIRED'
            : error.status === 402
              ? 'COMMONS_CREDITS_REQUIRED'
              : 'COMMONS_AGENT_UNAVAILABLE',
        requestId: requestIdValue,
        retryable: error.status === 429 || error.status === 502,
      },
    }
  }
  if (error instanceof IdentityError || error instanceof StoreConflict) {
    const status = error instanceof IdentityError ? error.status : 409
    return {
      status,
      body: {
        type: 'about:blank',
        title: error.name,
        status,
        detail: error.message,
        code:
          status === 409
            ? 'CONFLICT'
            : status === 401
              ? 'AUTHENTICATION_REQUIRED'
              : 'AUTHORIZATION_DENIED',
        requestId: requestIdValue,
        retryable: false,
      },
    }
  }
  if (
    error instanceof ZodError ||
    (error &&
      typeof error === 'object' &&
      (error as { name?: string }).name === 'ZodError' &&
      Array.isArray((error as { issues?: unknown }).issues))
  ) {
    const validation = error as ZodError
    return {
      status: 422,
      body: {
        type: 'https://arcade.agentcommons.io/problems/invalid-request',
        title: 'Request validation failed',
        status: 422,
        detail: 'One or more request fields are invalid.',
        code: 'INVALID_REQUEST',
        requestId: requestIdValue,
        retryable: false,
        violations: validation.issues.map((issue) => ({
          field: issue.path.join('.') || 'body',
          code: issue.code,
          message: issue.message,
        })),
      },
    }
  }
  if (
    error instanceof LocalPlatformError ||
    error instanceof ApiError ||
    error instanceof CopilotRequestError
  ) {
    return {
      status: error.status as ContentfulStatusCode,
      body: {
        type: `https://arcade.agentcommons.io/problems/${error.code.toLowerCase().replaceAll('_', '-')}`,
        title: error.code
          .toLowerCase()
          .split('_')
          .map((word) => word[0]?.toUpperCase() + word.slice(1))
          .join(' '),
        status: error.status,
        detail: error.message,
        code: error.code,
        requestId: requestIdValue,
        retryable:
          error instanceof ApiError
            ? error.retryable
            : error.status === 429 || error.status >= 500,
      },
    }
  }
  console.error(error)
  return {
    status: 500,
    body: {
      type: 'https://arcade.agentcommons.io/problems/internal-error',
      title: 'Internal Error',
      status: 500,
      detail: 'The control plane could not complete the request.',
      code: 'INTERNAL_ERROR',
      requestId: requestIdValue,
      retryable: false,
    },
  }
}

export function createApp(options: ControlApiOptions = {}) {
  const app = new Hono()
  // Carried before any route runs so every authenticate() in the request,
  // including those inside the studio and recording sub-apps, sees the same
  // delegated creator.
  app.use('*', commonsDelegation)
  const store =
    options.store ??
    (process.env.ARCADE_STUDIO_TABLE
      ? new DynamoDocumentStore(process.env.ARCADE_STUDIO_TABLE)
      : new MemoryDocumentStore())
  const authenticate = createAuthenticator(store, {
    allowLocal:
      options.allowLocalAuth ??
      (Boolean(options.platform) && !process.env.ARCADE_ENV),
  })
  const publicBaseUrl = options.publicBaseUrl ?? 'http://localhost:4100'
  const realtimeUrl = options.realtimeUrl ?? 'ws://localhost:4100/realtime'
  const testRuns = new Map<
    string,
    { readonly ownerId: string; readonly run: TicTacToeTestRun }
  >()
  const testRunIdempotency = new Map<string, string>()
  const requirePlatform = () => {
    if (options.platform === undefined) {
      throw new ApiError(
        'SERVICE_UNAVAILABLE',
        503,
        true,
        'This deployment has no configured durable match service.',
      )
    }
    return options.platform
  }
  const optionalMatchActor = async (authorization?: string) =>
    authorization
      ? (await authenticate(authorization, 'matches:play')).id
      : undefined

  app.use('*', requestId())
  // Some bundled validation errors do not inherit the host realm's Error.
  // Hono rethrows those; normalize them before they escape the Lambda adapter.
  app.use('*', async (context, next) => {
    try {
      await next()
    } catch (error) {
      const response = problem(error, context.get('requestId'))
      return context.json(response.body, response.status)
    }
  })
  app.use('*', bodyLimit({ maxSize: MAX_CONTROL_REQUEST_BYTES }))
  if (options.logRequests !== false) app.use('*', logger())
  app.use(
    '/v1/*',
    cors({
      origin: (origin) => (corsOrigins().has(origin) ? origin : null),
      allowHeaders: [
        'Authorization',
        'Content-Type',
        'Idempotency-Key',
        'If-Match',
      ],
      exposeHeaders: ['X-Request-Id', 'ETag'],
      credentials: true,
    }),
  )

  app.on(
    'GET',
    ['/v1/schemas/game-document', '/v1/schemas/v0alpha1/game-document'],
    (c) =>
      c.json({
        ...z.toJSONSchema(gameDocumentSchema),
        $id: 'https://arcade.agentcommons.io/api/arcade/v1/schemas/v0alpha1/game-document',
      }),
  )
  app.use('/v1/matches*', async (c, next) => {
    if (options.platform || !process.env.ARCADE_REALTIME_CONTROL_URL)
      return next()
    const url = new URL(c.req.url)
    const target = new URL(
      url.pathname + url.search,
      process.env.ARCADE_REALTIME_CONTROL_URL,
    )
    const response = await fetch(target, {
      method: c.req.method,
      headers: {
        Authorization: c.req.header('Authorization') ?? '',
        'Content-Type': 'application/json',
        'Idempotency-Key': c.req.header('Idempotency-Key') ?? '',
      },
      body: ['GET', 'HEAD'].includes(c.req.method)
        ? undefined
        : await c.req.text(),
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    if (!response.ok && !response.headers.get('content-type')?.includes('json'))
      return c.json(
        {
          type: 'https://arcade.agentcommons.io/problems/service-unavailable',
          title: 'Match service unavailable',
          status: response.status,
          detail: 'The match service is temporarily unavailable. Please retry.',
          code: 'SERVICE_UNAVAILABLE',
          retryable: true,
        },
        response.status as ContentfulStatusCode,
      )
    return new Response(response.body, {
      status: response.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    })
  })
  app.use('/v1/matchmaking*', async (c, next) => {
    if (options.platform || !process.env.ARCADE_REALTIME_CONTROL_URL)
      return next()
    const url = new URL(c.req.url)
    const target = new URL(
      url.pathname + url.search,
      process.env.ARCADE_REALTIME_CONTROL_URL,
    )
    const response = await fetch(target, {
      method: c.req.method,
      headers: {
        Authorization: c.req.header('Authorization') ?? '',
        'Content-Type': 'application/json',
        'Idempotency-Key': c.req.header('Idempotency-Key') ?? '',
      },
      body: ['GET', 'HEAD'].includes(c.req.method)
        ? undefined
        : await c.req.text(),
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    })
    if (!response.ok && !response.headers.get('content-type')?.includes('json'))
      return c.json(
        {
          type: 'https://arcade.agentcommons.io/problems/service-unavailable',
          title: 'Match service unavailable',
          status: response.status,
          detail: 'The match service is temporarily unavailable. Please retry.',
          code: 'SERVICE_UNAVAILABLE',
          retryable: true,
        },
        response.status as ContentfulStatusCode,
      )
    return new Response(response.body, {
      status: response.status,
      headers: {
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
    })
  })

  app.route(
    '/',
    createStudioApi(store, authenticate, {
      workerSecret: options.workerSecret,
      dispatchCopilotJob: options.dispatchCopilotJob,
    }),
  )
  app.route('/', createRecordingApi(store, authenticate))
  app.route('/', createBrowserTestApi(store, authenticate))

  app.get('/healthz', (context) =>
    context.json({
      status: 'ok',
      service: 'common-arcade-control-api',
      startedAt,
      matchService: options.platform
        ? 'local'
        : process.env.ARCADE_REALTIME_CONTROL_URL
          ? 'remote'
          : 'unconfigured',
    }),
  )

  app.get('/v1/status', (context) =>
    context.json({
      name: 'Common Arcade',
      phase: 'hosted-creator-alpha',
      protocol: {
        namespace: ARCADE_API_VERSION,
        normative: false,
      },
      capabilities:
        options.platform === undefined
          ? []
          : [
              'games:read',
              'matches:create',
              'matchmaking:join',
              'lobbies:discover',
              'series:restart',
              'seats:claim',
              'sessions:create',
              'replays:read',
              'test-runs:create',
              'diagnostics:read',
            ],
    }),
  )

  app.get('/.well-known/arcade.json', (context) =>
    context.json({
      protocol: ARCADE_API_VERSION,
      issuer: publicBaseUrl,
      catalog: `${publicBaseUrl}/v1/games`,
      openapi: `${publicBaseUrl}/openapi.json`,
      asyncapi: `${publicBaseUrl}/asyncapi.json`,
      keys: `${publicBaseUrl}/.well-known/jwks.json`,
      profiles: [
        'base-v1',
        'turn-based-v1',
        'replay-v1',
        'generic-controls-v1',
      ],
      transports: ['websocket'],
      auth: process.env.COMMONS_IDENTITY_ISSUER
        ? ['oauth2', 'ticket']
        : ['ticket'],
      regions: [process.env.AWS_REGION ?? 'local'],
    }),
  )

  app.get('/.well-known/jwks.json', (context) =>
    context.json({
      keys: [],
      localOnly: !process.env.ARCADE_ENV,
      message:
        'Session HMAC ticket keys are private; release signing keys are not configured in this alpha.',
    }),
  )

  app.get('/v1/games', async (context) => {
    const releases = await publishedReleases(store)
    // Discovery orders by when a game first went public, not its latest revision.
    const firstPublishedAt = new Map<string, string>()
    for (const { release } of releases) {
      const gameId = release.manifest.metadata.id
      const earliest = firstPublishedAt.get(gameId)
      if (release.publishedAt && (!earliest || release.publishedAt < earliest))
        firstPublishedAt.set(gameId, release.publishedAt)
    }
    const games = releases
      .map(({ release }) => release.manifest)
      .filter(
        (game, index, all) =>
          all.findLastIndex(
            (candidate) => candidate.metadata.id === game.metadata.id,
          ) === index,
      )
    return context.json({
      games,
      catalog: await catalogMetadata(
        store,
        games.map((game) => game.metadata.id),
        firstPublishedAt,
      ),
      nextCursor: null,
    })
  })

  app.get('/v1/games/:gameId', async (context) =>
    context.json(
      (await publishedReleases(store, context.req.param('gameId')))
        .map((r) => r.release.manifest)
        .findLast((g) => g.metadata.id === context.req.param('gameId')) ??
        (context.req.param('gameId') === 'gam_tictactoe1'
          ? await getTicTacToeManifest()
          : (() => {
              throw new ApiError('NOT_FOUND', 404, false, 'Game not found.')
            })()),
    ),
  )

  const releases = async (gameId?: string) => {
    const builtin = await getTicTacToeManifest()
    return [
      {
        id: 'rel_tictactoe1',
        gameId: builtin.metadata.id,
        version: builtin.metadata.version,
        digest: builtin.metadata.digest,
        status: 'published' as const,
        profiles: builtin.spec.profiles,
      },
      ...(await publishedReleases(store, gameId)).map(({ release: r }) => ({
        id: r.id,
        gameId: r.manifest.metadata.id,
        version: r.manifest.metadata.version,
        digest: r.manifest.metadata.digest,
        status: 'published' as const,
        profiles: r.manifest.spec.profiles,
      })),
    ]
  }
  app.get('/v1/games/:gameId/releases', async (c) =>
    c.json({
      releases: (await releases(c.req.param('gameId'))).filter(
        (r) => r.gameId === c.req.param('gameId'),
      ),
      nextCursor: null,
    }),
  )
  app.get('/v1/releases/:releaseId', async (c) => {
    const release = (await releases()).find(
      (r) => r.id === c.req.param('releaseId'),
    )
    if (!release)
      throw new ApiError('NOT_FOUND', 404, false, 'Release not found.')
    return c.json(release)
  })

  app.post('/v1/matches', async (context) => {
    const rawIdempotencyKey = context.req.header('Idempotency-Key')
    const identity = await authenticate(
      context.req.header('Authorization'),
      'matches:play',
    )
    const idempotencyKey =
      rawIdempotencyKey === undefined
        ? undefined
        : `${identity.id}:${rawIdempotencyKey}`
    if (idempotencyKey === undefined) {
      throw new ApiError(
        'IDEMPOTENCY_KEY_REQUIRED',
        428,
        false,
        'Idempotency-Key is required for match creation.',
      )
    }
    const body = createMatchBody.parse(await context.req.json())
    if (!(await releaseIsPublished(store, body.releaseId)))
      throw new ApiError(
        'GAME_UNPUBLISHED',
        409,
        false,
        'This game is unavailable for new sessions. The creator can publish it again.',
      )
    const match = await requirePlatform().createMatch({
      ...body,
      idempotencyKey,
      ownerId: identity.id,
    })
    return context.json(match, 201)
  })

  app.get('/v1/matches', async (context) => {
    const scope = z
      .enum(['public', 'mine'])
      .parse(context.req.query('scope') ?? 'public')
    const actorId =
      scope === 'mine'
        ? (
            await authenticate(
              context.req.header('Authorization'),
              'matches:play',
            )
          ).id
        : undefined
    context.header('Cache-Control', 'private, no-store')
    const matches = await requirePlatform().listPublicMatches(actorId)
    const hidden =
      scope === 'public'
        ? new Set(
            (await store.list<GamePublicationRecord>('game-publications'))
              .filter((record) => !record.isPublished)
              .map((record) => record.projectId.replace(/^prj_/, 'gam_')),
          )
        : new Set<string>()
    return context.json({
      matches: matches.filter((match) => !hidden.has(match.gameId)),
    })
  })

  app.post('/v1/matchmaking', async (context) => {
    const identity = await authenticate(
      context.req.header('Authorization'),
      'matches:play',
    )
    const rawIdempotencyKey = context.req.header('Idempotency-Key')
    if (!rawIdempotencyKey)
      throw new ApiError(
        'IDEMPOTENCY_KEY_REQUIRED',
        428,
        false,
        'Idempotency-Key is required for matchmaking.',
      )
    const body = findMatchBody.parse(await context.req.json())
    if (!(await releaseIsPublished(store, body.releaseId)))
      throw new ApiError(
        'GAME_UNPUBLISHED',
        409,
        false,
        'This game is unavailable for new sessions. The creator can publish it again.',
      )
    return context.json(
      await requirePlatform().findOrCreateMatch({
        ...body,
        actorId: identity.id,
        idempotencyKey: `${identity.id}:${rawIdempotencyKey}`,
      }),
      201,
    )
  })

  app.delete('/v1/matches/:matchId', async (context) => {
    const actor = await authenticate(
      context.req.header('Authorization'),
      'matches:play',
    )
    return context.json(
      await requirePlatform().abandonMatch(
        context.req.param('matchId'),
        actor.id,
      ),
    )
  })
  app.get('/v1/matches/:matchId', async (context) =>
    context.json(
      await requirePlatform().getMatch(
        context.req.param('matchId'),
        await optionalMatchActor(context.req.header('Authorization')),
      ),
    ),
  )

  app.get('/v1/matches/:matchId/state', async (context) =>
    context.json(
      await requirePlatform().getMatchView(
        context.req.param('matchId'),
        Number.parseInt(context.req.query('afterEventSequence') ?? '0', 10),
        await optionalMatchActor(context.req.header('Authorization')),
      ),
    ),
  )

  // Agents stay engaged in live play: they review the match on a loop and
  // keep or replace a strategy script that the match worker executes at game
  // speed. There is no autoplay; a seat with no recent review does nothing.
  const strategyEvent = async (
    matchId: string,
    seatId: string,
    applied: { requestId: string; decision: string },
    source: string,
    note?: string,
  ) => {
    if (applied.decision !== 'replace') return
    await store.put(
      `match-strategy-events:${matchId}`,
      `${seatId}:${applied.requestId}`,
      {
        version: 1,
        ...applied,
        ...(note ? { prompt: note } : {}),
        source,
        type: 'policy.strategy.changed',
        createdAt: new Date().toISOString(),
      },
    )
  }

  app.post(
    '/v1/matches/:matchId/seats/:seatId/strategy/requests',
    async (context) => {
      const p = await authenticate(
        context.req.header('Authorization'),
        'matches:play',
      )
      const body = z
        .object({
          agentId: z.string().min(1).max(200).optional(),
          waitForDecisionPoint: z.boolean().optional(),
        })
        .strict()
        .parse(await context.req.json().catch(() => ({})))
      return context.json(
        await requirePlatform().prepareStrategyUpdate(
          context.req.param('matchId'),
          context.req.param('seatId'),
          p.id,
          body,
        ),
      )
    },
  )

  app.delete(
    '/v1/matches/:matchId/seats/:seatId/strategy/requests/:requestId',
    async (context) => {
      await authenticate(context.req.header('Authorization'), 'matches:play')
      requirePlatform().cancelStrategyUpdate(
        context.req.param('matchId'),
        context.req.param('seatId'),
        context.req.param('requestId'),
      )
      return context.json({ cancelled: true })
    },
  )

  app.put('/v1/matches/:matchId/seats/:seatId/strategy', async (context) => {
    const p = await authenticate(
      context.req.header('Authorization'),
      'matches:play',
    )
    const body = z
      .object({
        requestId: z.string().min(1).max(200),
        controllerId: z.string().min(1).max(200),
        update: z.json(),
      })
      .strict()
      .parse(await context.req.json())
    const matchId = context.req.param('matchId'),
      seatId = context.req.param('seatId')
    const applied = await requirePlatform().applyStrategyUpdate(
      matchId,
      seatId,
      p.id,
      body.requestId,
      body.controllerId,
      body.update,
    )
    await strategyEvent(matchId, seatId, applied, 'agent-strategy-update')
    return context.json(applied)
  })

  const reviewBody = z
    .object({
      agentId: z.string().min(1).max(200),
      note: z.string().trim().min(1).max(2000).optional(),
      sessionId: z.string().min(1).max(200).optional(),
    })
    .strict()
  const commonsReview = async (
    p: Awaited<ReturnType<typeof authenticate>>,
    matchId: string,
    seatId: string,
    body: z.infer<typeof reviewBody>,
  ) => {
    const platform = requirePlatform()
    // The Commons service checks access to the requested agent under this owner's token.
    await commonsRequest(p, `/v1/agents/${encodeURIComponent(body.agentId)}`)
    const prepared = await platform.prepareStrategyUpdate(
      matchId,
      seatId,
      p.id,
      {
        agentId: body.agentId,
        waitForDecisionPoint: true,
      },
    )
    let sessionId = body.sessionId
    const discrete = ['turn-based', 'simultaneous'].includes(prepared.mode)
    // Nothing to decide yet: keep the running script and skip a model call.
    // A first strategy is always planned, even in the lobby.
    if (
      prepared.strategyEpoch > 0 &&
      !body.note &&
      (prepared.status !== 'running' ||
        (discrete && !prepared.decisionPoint.ready))
    ) {
      platform.cancelStrategyUpdate(matchId, seatId, prepared.requestId)
      return {
        seatId,
        status: 'waiting',
        strategy: prepared.strategy,
        strategyEpoch: prepared.strategyEpoch,
        reason: prepared.lastReason ?? '',
        ...(sessionId ? { sessionId } : {}),
        reviewsPerSession: REVIEWS_PER_SESSION,
        performance: prepared.performance,
        engaged: prepared.engaged,
        nextReviewInMs: discrete ? 0 : 3_000,
      }
    }
    try {
      const update = await reviewStrategy(p, body.agentId, prepared, {
        ...(body.note ? { note: body.note } : {}),
        ...(sessionId ? { sessionId } : {}),
        onSessionId: (id) => {
          sessionId = id
        },
      })
      const applied = await platform.applyStrategyUpdate(
        matchId,
        seatId,
        p.id,
        prepared.requestId,
        prepared.controllerId,
        update,
      )
      await strategyEvent(
        matchId,
        seatId,
        applied,
        body.note ? 'agent-coaching' : 'agent-review',
        body.note,
      )
      return {
        ...applied,
        ...(sessionId ? { sessionId } : {}),
        reviewsPerSession: REVIEWS_PER_SESSION,
        performance: prepared.performance,
        engaged: true,
      }
    } catch (error) {
      // Release a held turn now instead of waiting out the planning window.
      platform.cancelStrategyUpdate(matchId, seatId, prepared.requestId)
      throw error
    }
  }

  app.post(
    '/v1/matches/:matchId/seats/:seatId/strategy/review',
    async (context) => {
      const p = await authenticate(
        context.req.header('Authorization'),
        'matches:play',
      )
      const body = reviewBody.parse(await context.req.json())
      return context.json(
        await commonsReview(
          p,
          context.req.param('matchId'),
          context.req.param('seatId'),
          body,
        ),
      )
    },
  )

  app.post('/v1/matches/:matchId/seats/:seatId/coach', async (context) => {
    const p = await authenticate(
      context.req.header('Authorization'),
      'matches:play',
    )
    const body = z
      .object({
        prompt: z.string().trim().min(1).max(2000),
        agentId: z.string().min(1).max(200),
      })
      .strict()
      .parse(await context.req.json())
    return context.json(
      await commonsReview(
        p,
        context.req.param('matchId'),
        context.req.param('seatId'),
        { agentId: body.agentId, note: body.prompt },
      ),
    )
  })

  app.post('/v1/matches/:matchId/seats/:seatId/claim', async (context) => {
    const actorId = (
      await authenticate(context.req.header('Authorization'), 'matches:play')
    ).id
    const body = claimSeatBody.parse(await context.req.json())
    return context.json(
      await requirePlatform().claimSeat({
        matchId: context.req.param('matchId'),
        seatId: context.req.param('seatId'),
        actorId,
        controllerId: body.controllerId,
        controllerKind: body.controllerKind,
      }),
    )
  })

  for (const operation of ['release', 'controller'] as const) {
    app.post(
      `/v1/matches/:matchId/seats/:seatId/${operation}`,
      async (context) => {
        const actor = await authenticate(
          context.req.header('Authorization'),
          'matches:play',
        )
        const binding = z.object({
          expectedControllerId: z.string().min(1).max(200),
        })
        const raw = await context.req.json()
        const request = {
          matchId: context.req.param('matchId'),
          seatId: context.req.param('seatId'),
          actorId: actor.id,
        }
        if (operation === 'release')
          return context.json(
            await requirePlatform().releaseSeat({
              ...request,
              ...binding.strict().parse(raw),
            }),
          )
        const body = binding
          .extend({
            controllerId: z.string().min(1).max(200),
            controllerKind: z.enum(['human', 'agent']),
          })
          .strict()
          .parse(raw)
        return context.json(
          await requirePlatform().changeSeatController({ ...request, ...body }),
        )
      },
    )
  }

  app.post('/v1/matches/:matchId/join', async (context) => {
    const actorId = (
      await authenticate(context.req.header('Authorization'), 'matches:play')
    ).id
    const body = joinMatchBody.parse(await context.req.json())
    return context.json(
      await requirePlatform().joinMatch({
        matchId: context.req.param('matchId'),
        actorId,
        ...body,
      }),
    )
  })

  app.post('/v1/matches/:matchId/restart', async (context) => {
    const actorId = (
      await authenticate(context.req.header('Authorization'), 'matches:play')
    ).id
    return context.json(
      await requirePlatform().restartRound(
        context.req.param('matchId'),
        actorId,
      ),
    )
  })

  app.post('/v1/matches/:matchId/sessions', async (context) => {
    const body = createSessionBody.parse(await context.req.json())
    const actorId =
      body.mode === 'spectate' && !context.req.header('Authorization')
        ? `spectator_${crypto.randomUUID()}`
        : (
            await authenticate(
              context.req.header('Authorization'),
              'matches:play',
            )
          ).id
    return context.json(
      {
        ...(await requirePlatform().createSession({
          matchId: context.req.param('matchId'),
          actorId,
          ...body,
        })),
        realtimeUrl,
      },
      201,
    )
  })

  // Replays contain the seed and private checkpoints. Even the host may be a
  // player, so no live round may disclose its replay through the public API.
  async function assertRoundFinished(
    matchId: string,
    actorId?: string,
    round?: number,
  ) {
    const match = await requirePlatform().getMatch(matchId, actorId)
    if (round !== undefined && round < (match.series?.currentRound ?? 1)) return
    if (['lobby', 'ready', 'running', 'paused'].includes(match.status))
      throw new ApiError(
        'REPLAY_NOT_AVAILABLE',
        409,
        false,
        'The full replay becomes available when this round ends.',
      )
  }
  app.get('/v1/matches/:matchId/replay', async (context) => {
    const matchId = context.req.param('matchId')
    const actorId = await optionalMatchActor(
      context.req.header('Authorization'),
    )
    const replay = requirePlatform().getReplay(matchId, actorId)
    await assertRoundFinished(matchId, actorId)
    context.header('Cache-Control', 'private, no-store')
    return context.json(replay)
  })

  app.get('/v1/matches/:matchId/rounds/:round/replay', async (context) => {
    const matchId = context.req.param('matchId')
    const round = z.coerce
      .number()
      .int()
      .positive()
      .parse(context.req.param('round'))
    const actorId = await optionalMatchActor(
      context.req.header('Authorization'),
    )
    const replay = requirePlatform().getRoundReplay(matchId, round, actorId)
    await assertRoundFinished(matchId, actorId, round)
    context.header('Cache-Control', 'private, no-store')
    return context.json(replay)
  })

  app.post('/v1/test-runs', async (context) => {
    requirePlatform()
    const ownerId = (
      await authenticate(context.req.header('Authorization'), 'matches:play')
    ).id
    const rawIdempotencyKey = context.req.header('Idempotency-Key')
    const identity = await authenticate(
      context.req.header('Authorization'),
      'matches:play',
    )
    const idempotencyKey =
      rawIdempotencyKey === undefined
        ? undefined
        : `${identity.id}:${rawIdempotencyKey}`
    if (idempotencyKey === undefined) {
      throw new ApiError(
        'IDEMPOTENCY_KEY_REQUIRED',
        428,
        false,
        'Idempotency-Key is required for test-run creation.',
      )
    }
    const existingId = testRunIdempotency.get(idempotencyKey)
    if (existingId !== undefined) {
      const existing = testRuns.get(existingId)
      if (existing !== undefined)
        return context.json(await existing.run.result())
    }
    const body = createTestRunBody.parse(await context.req.json())
    const suffix = crypto.randomUUID().replaceAll('-', '')
    const [firstPolicy, secondPolicy] = await Promise.all([
      createPreferencePolicy({
        id: `pol_${suffix}_1`,
        name: 'test-player-one',
        preferredCells: body.firstPreference,
      }),
      createPreferencePolicy({
        id: `pol_${suffix}_2`,
        name: 'test-player-two',
        preferredCells: body.secondPreference,
      }),
    ])
    const run = await TicTacToeTestRun.create({
      seed: body.seed,
      controllers: [
        { seatId: `sea_${suffix}_1`, policy: firstPolicy },
        { seatId: `sea_${suffix}_2`, policy: secondPolicy },
      ],
    })
    testRuns.set(run.runId, { ownerId, run })
    testRunIdempotency.set(idempotencyKey, run.runId)
    if (body.execution === 'complete') await run.runToCompletion()
    return context.json(await run.result(), 201)
  })

  const ownedTestRun = (runId: string, ownerId: string) => {
    const record = testRuns.get(runId)
    if (record === undefined)
      throw new ApiError('NOT_FOUND', 404, false, `Unknown test run ${runId}`)
    if (record.ownerId !== ownerId)
      throw new ApiError(
        'AUTHORIZATION_DENIED',
        403,
        false,
        'Test-run diagnostics are visible only to the test owner.',
      )
    return record.run
  }

  app.get('/v1/test-runs/:runId', async (context) => {
    const ownerId = (
      await authenticate(context.req.header('Authorization'), 'matches:play')
    ).id
    return context.json(
      await ownedTestRun(context.req.param('runId'), ownerId).result(),
    )
  })

  app.post('/v1/test-runs/:runId/step', async (context) => {
    const ownerId = (
      await authenticate(context.req.header('Authorization'), 'matches:play')
    ).id
    const run = ownedTestRun(context.req.param('runId'), ownerId)
    const step = await run.step()
    return context.json({ step, run: await run.result() })
  })

  app.get('/v1/test-runs/:runId/diagnostics', async (context) => {
    const ownerId = (
      await authenticate(context.req.header('Authorization'), 'matches:play')
    ).id
    const run = ownedTestRun(context.req.param('runId'), ownerId)
    const query = diagnosticQuery.parse(context.req.query())
    return context.json({
      records: run.timeline.query({
        ...query,
        category: query.category as DiagnosticDomain | undefined,
      }),
      nextCursor: null,
    })
  })

  app.get('/openapi.json', (context) =>
    context.json(openApiDocument(publicBaseUrl)),
  )
  app.get('/asyncapi.json', (context) =>
    context.json(asyncApiDocument(realtimeUrl)),
  )

  app.notFound((context) => {
    const response = problem(
      new ApiError(
        'ROUTE_NOT_FOUND',
        404,
        false,
        'No Common Arcade control-plane route matches this request.',
      ),
      context.get('requestId'),
    )
    return context.json(response.body, response.status)
  })

  app.onError((error, context) => {
    const response = problem(error, context.get('requestId'))
    return context.json(response.body, response.status)
  })

  return app
}

function openApiDocument(serverUrl: string) {
  const document = {
    openapi: '3.1.0',
    info: {
      title: 'Common Arcade Control API',
      version: '0.1.0-v0alpha1',
    },
    servers: [{ url: serverUrl }],
    components: {
      securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer' } },
      schemas: { GameDocument: z.toJSONSchema(gameDocumentSchema) },
    },
    paths: {
      '/v1/me': { get: { summary: 'Read the verified caller and scopes' } },
      '/v1/studio/overview': {
        get: {
          summary: 'List accessible game summaries and recent Studio activity',
        },
      },
      '/v1/projects': {
        get: { summary: 'List owned projects' },
        post: { summary: 'Create a project' },
      },
      '/v1/projects/{id}': {
        get: { summary: 'Read an owned project' },
        put: { summary: 'Save a game document with If-Match revision' },
      },
      '/v1/projects/{id}/revisions': {
        get: { summary: 'Read immutable project revisions' },
      },
      '/v1/projects/{id}/annotations': {
        post: { summary: 'Attach a point or region note to a revision' },
      },
      '/v1/projects/{id}/collaborators': {
        put: { summary: 'Set owner-managed edit, test, and comment grants' },
      },
      '/v1/projects/{id}/publication': {
        get: { summary: 'Read project publication availability' },
      },
      '/v1/projects/{id}/unpublish': {
        post: {
          summary:
            'Owner unpublishes all game releases; existing sessions and history remain available',
        },
      },
      '/v1/projects/{id}/publish': {
        post: { summary: 'Publish the If-Match revision' },
      },
      '/v1/projects/{id}/runs': {
        post: {
          summary: 'Run a bounded authoritative determinism and timing test',
        },
      },
      '/v1/projects/{id}/copilot': {
        post: { summary: 'Request a validated proposal from a Commons agent' },
      },
      '/v1/projects/{id}/copilot-session': {
        get: { summary: 'Resume the durable Studio copilot conversation' },
      },
      '/v1/projects/{id}/copilot-sessions': {
        get: { summary: 'List this game’s Commons conversations' },
        post: { summary: 'Start a new Commons conversation for this game' },
      },
      '/v1/projects/{id}/copilot-changes': {
        get: { summary: 'Review proposed Copilot changes for this game' },
      },
      '/v1/projects/{id}/copilot-changes/{changeId}': {
        get: {
          summary: 'Read the status and saved revision of a Copilot proposal',
        },
      },
      '/v1/projects/{id}/copilot-changes/{changeId}/{action}': {
        post: { summary: 'Approve or reject a version-bound Copilot proposal' },
      },
      '/v1/studio/runs/{id}': {
        get: {
          summary:
            'Inspect test state, diagnostics and replay without advancing',
        },
      },
      '/v1/studio/runs/{id}/step': {
        post: { summary: 'Advance one test decision with expected steps' },
      },
      '/v1/studio/releases/{id}/fork': {
        post: {
          summary:
            'Open an owned project or create a permitted attributed remix',
          requestBody: {
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  additionalProperties: false,
                  properties: {
                    copy: {
                      type: 'boolean',
                      description:
                        'Create a separate editable copy, including for the owner. Published assets and source credit are retained.',
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/v1/commons/agents': {
        get: { summary: 'List canonical Commons agents' },
        post: { summary: 'Create a canonical Commons agent' },
      },
      '/v1/commons/copilot': {
        post: { summary: 'Ensure the signed-in account has an Arcade copilot' },
      },
      '/v1/commons/models': {
        get: { summary: 'List available Commons models' },
      },
      '/v1/projects/{id}/browser-runs': {
        get: { summary: 'List resumable browser playtests for a project' },
        post: { summary: 'Create a pinned browser playtest' },
      },
      '/v1/studio/browser-runs/{id}': {
        get: { summary: 'Read browser observations and action decisions' },
      },
      '/v1/studio/browser-runs/{id}/decide': {
        post: {
          summary: 'Choose a legal action for the expected browser test step',
        },
      },
      '/v1/studio/browser-runs/{id}/controllers/{seatId}/coach': {
        post: {
          summary:
            'Have the owner’s agent prepare and replace its playtest strategy',
        },
      },
      '/v1/matches/{matchId}/seats/{seatId}/strategy/requests': {
        post: {
          summary:
            'Open a strategy review for an owned agent seat: observation, running script, performance and cadence',
        },
      },
      '/v1/matches/{matchId}/seats/{seatId}/strategy/requests/{requestId}': {
        delete: { summary: 'Abandon an open strategy review' },
      },
      '/v1/matches/{matchId}/seats/{seatId}/strategy': {
        put: {
          summary:
            'Keep or replace the strategy script the match worker executes for the seat',
        },
      },
      '/v1/matches/{matchId}/seats/{seatId}/strategy/review': {
        post: {
          summary:
            'Run one strategy review with an owned Commons agent, optionally with owner coaching',
        },
      },
      '/v1/matches/{matchId}/seats/{seatId}/coach': {
        post: {
          summary:
            'Coach an owned Commons agent seat through a strategy review',
        },
      },
      '/v1/studio/browser-runs/{id}/controllers/{seatId}/strategy': {
        post: {
          summary: 'Replace an agent strategy',
        },
      },
      '/v1/studio/browser-runs/{id}/telemetry/{batchId}': {
        post: {
          summary:
            'Save an idempotent batch of sampled client-observed realtime diagnostics',
        },
      },
      '/v1/projects/{id}/recordings': {
        get: { summary: 'List private project recordings' },
        post: { summary: 'Request a bounded recording upload' },
      },
      '/v1/studio/recordings/{id}/complete': {
        post: { summary: 'Verify and finalize a recording upload' },
      },
      '/v1/studio/recordings/{id}': {
        get: { summary: 'Read a recording and a short-lived download URL' },
      },
      '/v1/games/{id}/recordings': {
        get: { summary: 'List shared spectator recordings' },
      },
      '/v1/access-keys': {
        get: { summary: 'List access key metadata' },
        post: { summary: 'Create an expiring scoped access key' },
      },
      '/v1/access-keys/{id}': {
        delete: { summary: 'Revoke an owned access key' },
      },
      '/v1/games': {
        get: {
          summary: 'Discover published games',
          description:
            'Canonical manifests remain unchanged. Separate catalog metadata is keyed by game ID and contains the curated isFeatured flag and publishedAt, when the game first went public.',
          responses: {
            '200': {
              description: 'Published games and catalog metadata',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['games', 'catalog', 'nextCursor'],
                    properties: {
                      games: { type: 'array', items: { type: 'object' } },
                      catalog: {
                        type: 'object',
                        additionalProperties: {
                          type: 'object',
                          required: ['isFeatured'],
                          properties: {
                            isFeatured: { type: 'boolean' },
                            publishedAt: {
                              type: 'string',
                              format: 'date-time',
                            },
                          },
                        },
                      },
                      nextCursor: { type: ['string', 'null'] },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/v1/games/{gameId}': { get: { summary: 'Inspect a game manifest' } },
      '/v1/games/{gameId}/releases': {
        get: { summary: 'List immutable releases for a game' },
      },
      '/v1/releases/{releaseId}': {
        get: { summary: 'Inspect an immutable game release' },
      },
      '/v1/matches': {
        get: { summary: 'List public live and lobby matches' },
        post: { summary: 'Create an idempotent match' },
      },
      '/v1/matches/{matchId}': {
        get: { summary: 'Inspect a match' },
        delete: { summary: 'End a match owned by the caller' },
      },
      '/v1/matches/{matchId}/seats/{seatId}/release': {
        post: {
          summary:
            'Release your seat, cancel held input and revoke its control sessions',
        },
      },
      '/v1/matches/{matchId}/seats/{seatId}/controller': {
        post: {
          summary:
            'Atomically switch your seat between human and agent controllers',
        },
      },
      '/v1/matches/{matchId}/seats/{seatId}/claim': {
        post: { summary: 'Claim a seat for the authenticated actor' },
      },
      '/v1/matchmaking': {
        post: { summary: 'Join the oldest compatible lobby or create one' },
      },
      '/v1/matches/{matchId}/join': {
        post: { summary: 'Atomically claim the first open compatible seat' },
      },
      '/v1/matches/{matchId}/restart': {
        post: { summary: 'Start or vote for the next configured round' },
      },
      '/v1/matches/{matchId}/sessions': {
        post: { summary: 'Mint a one-time realtime session ticket' },
      },
      '/v1/matches/{matchId}/replay': {
        get: { summary: 'Retrieve the authoritative replay' },
      },
      '/v1/matches/{matchId}/rounds/{round}/replay': {
        get: { summary: 'Retrieve one immutable round replay' },
      },
      '/v1/test-runs': {
        post: { summary: 'Run autonomous policies in a private Test Arena' },
      },
      '/v1/test-runs/{runId}': {
        get: { summary: 'Inspect a Test Arena run and replay' },
      },
      '/v1/test-runs/{runId}/diagnostics': {
        get: { summary: 'Query structured test diagnostics' },
      },
    },
  }
  // Keep this alpha document valid and useful for standard OpenAPI clients.
  for (const [path, methods] of Object.entries(document.paths)) {
    for (const [method, value] of Object.entries(methods)) {
      const operation = value as Record<string, unknown>
      operation.responses = {
        '200': { description: 'Successful response' },
        '201': { description: 'Resource created' },
        '401': { description: 'Valid bearer credential required' },
        '403': { description: 'Scope or ownership denied' },
        '409': { description: 'Revision or step conflict' },
        '422': { description: 'Invalid request' },
      }
      operation.parameters = [...path.matchAll(/\{(\w+)\}/g)].map((match) => ({
        name: match[1],
        in: 'path',
        required: true,
        schema: { type: 'string' },
      }))
      if (
        method !== 'get' ||
        path.startsWith('/v1/projects') ||
        path === '/v1/me' ||
        path.startsWith('/v1/access-keys') ||
        path.startsWith('/v1/commons') ||
        path === '/v1/studio/overview' ||
        path.startsWith('/v1/studio/browser-runs') ||
        path.startsWith('/v1/studio/runs')
      )
        operation.security = [{ bearerAuth: [] }]
      if (path === '/v1/projects/{id}' && method === 'put')
        operation.requestBody = {
          required: true,
          content: {
            'application/json': {
              schema: { $ref: '#/components/schemas/GameDocument' },
            },
          },
        }
    }
  }
  return document
}

function asyncApiDocument(realtimeUrl: string) {
  return {
    asyncapi: '3.0.0',
    info: {
      title: 'Common Arcade Realtime Session API',
      version: '0.1.0-v0alpha1',
    },
    servers: {
      gateway: {
        host: new URL(realtimeUrl).host,
        protocol: new URL(realtimeUrl).protocol === 'wss:' ? 'wss' : 'ws',
      },
    },
    channels: {
      matchSession: {
        address: '/realtime?match={matchId}',
        messages: {
          envelope: {
            payload: z.toJSONSchema(realtimeEnvelopeSchema),
          },
        },
      },
    },
  }
}

export type ControlApi = ReturnType<typeof createApp>

export { DynamoDocumentStore, MemoryDocumentStore } from './store.js'
export type { DocumentStore } from './store.js'
