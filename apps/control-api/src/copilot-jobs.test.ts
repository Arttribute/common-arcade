import { afterEach, describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { MemoryDocumentStore } from './store.js'
import { emptyBrowserDocument } from '@common-arcade/studio'
import * as validation from './runtime-validation.js'

process.env.COMMONS_IDENTITY_ISSUER = 'https://auth.agentcommons.io/api/auth'
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

type Call = { url: string; method: string; body?: any }
const headers = {
  Authorization: 'Bearer opaque-commons-token',
  'Content-Type': 'application/json',
}
const rawPrompt =
  'Create a live-ready four-in-a-row strategy game for two players.'
const liveGame = {
  kind: 'browser' as const,
  title: 'Live Lines',
  description: 'Two players race to place four marks in a row.',
  entryFile: 'index.html',
  play: {
    mode: 'turn-based' as const,
    seats: { min: 2, max: 2, default: 2 },
    maxDecisionsPerSecond: 2,
  },
  runtime: {
    kind: 'sandboxed-script' as const,
    entryFile: 'server.js',
    tickRate: 30,
    memoryMiB: 8,
    timeoutMs: 20,
  },
  files: [
    {
      path: 'index.html',
      content: '<main id="game"></main><script src="main.js"></script>',
    },
    {
      path: 'main.js',
      content:
        "window.arcade={render:(state)=>{document.querySelector('#game').textContent=JSON.stringify(state)}};document.querySelector('#game').onclick=()=>window.arcade.submit({type:'place',cell:0});",
    },
    {
      path: 'server.js',
      content:
        "globalThis.arcadeGame={initialize:c=>({roster:c.roster,turn:0,moves:[]}),validateAction:(s,a,c)=>s.roster[s.turn%2].seatId===c.seatId&&a&&a.type==='place'?null:'Not your turn',applyAction:(s,a)=>({state:{...s,turn:s.turn+1,moves:s.moves.concat([a.cell])},events:[{type:'game.move',visibility:'public',payload:a}]}),observe:(s,id)=>({visibleState:s,legalActions:s.roster[s.turn%2].seatId===id?[{type:'place',cell:0}]:[]}),result:s=>s.turn>=4?{winnerSeatId:s.roster[0].seatId}:null};",
    },
  ],
}
const realtimeLiveGame = {
  ...liveGame,
  title: 'Live Duel',
  description: 'Two players shoot and dodge on an authoritative clock.',
  play: { ...liveGame.play, mode: 'realtime' as const },
  files: liveGame.files.map((file) =>
    file.path === 'server.js'
      ? {
          ...file,
          content:
            "globalThis.arcadeGame={initialize:c=>({roster:c.roster,hits:0}),validateAction:(s,a,c)=>s.roster.some(x=>x.seatId===c.seatId)&&a&&a.type==='shoot'?null:'Cannot shoot',applyAction:(s,a,c)=>({state:s,events:[{type:'duel.shot',visibility:'public',payload:{seatId:c.seatId}}]}),tick:s=>({state:{...s,hits:s.hits+1},events:[]}),observe:(s,id,c)=>({visibleState:s,legalActions:[{type:'shoot'}],feedback:{elapsedMs:c.elapsedMs}}),result:()=>null};",
        }
      : file,
  ),
}
const blackjackLiveGame = {
  ...liveGame,
  title: 'Blackjack Table',
  description: 'A turn-based card table with server-owned hands and totals.',
  files: liveGame.files.map((file) =>
    file.path === 'server.js'
      ? {
          ...file,
          content:
            "globalThis.arcadeGame={initialize:c=>({roster:c.roster,turn:0,totals:c.roster.map(()=>12)}),validateAction:(s,a,c)=>s.roster[s.turn%s.roster.length].seatId===c.seatId&&a&&['hit','stand'].includes(a.type)?null:'Not your turn',applyAction:(s,a)=>({state:{...s,turn:s.turn+1,totals:s.totals.map((n,i)=>a.type==='hit'&&i===s.turn%s.roster.length?n+1:n)},events:[{type:'cards.action',visibility:'public',payload:{type:a.type}}]}),observe:(s,id)=>({visibleState:{turn:s.turn,totals:s.totals,seatId:id},legalActions:s.roster[s.turn%s.roster.length].seatId===id?[{type:'hit'},{type:'stand'}]:[]}),result:()=>null};",
        }
      : file,
  ),
}

function sse(events: unknown[]) {
  return new Response(
    events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )
}

function stubCommons(
  options: {
    outage?: boolean
    game?: Record<string, unknown>
    edit?: unknown
  } = {},
) {
  const calls: Call[] = []
  vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
    const url = String(input)
    const method = init.method ?? 'GET'
    const body = init.body ? JSON.parse(init.body) : undefined
    calls.push({ url, method, body })
    if (url.endsWith('/v1/identity'))
      return Response.json({
        actorId: 'usr_creator',
        actorType: 'user',
        credentialType: 'oauth',
        scopes: ['agents:read', 'agents:write'],
      })
    if (url.endsWith('/v1/sessions'))
      return Response.json({ data: { sessionId: 'ses_arcade_project' } })
    if (url.endsWith('/v1/agents/run/stream')) {
      if (options.outage)
        return new Response('<html>bad gateway</html>', { status: 502 })
      return sse([
        { type: 'run_started', runId: 'run_arcade' },
        { type: 'tool', toolName: 'invoke_skill', status: 'success' },
        {
          type: 'cli_tool_request',
          requestId: 'req_read',
          tool: 'arcade_read_project',
          args: {},
        },
        {
          type: 'cli_tool_request',
          requestId: 'req_write',
          tool: options.edit
            ? 'arcade_edit_live_game'
            : 'arcade_write_live_game',
          args: options.edit ?? options.game ?? liveGame,
        },
        {
          type: 'cli_tool_request',
          requestId: 'req_test',
          tool: 'arcade_test_game',
          args: {},
        },
        {
          type: 'final',
          content:
            'Built and tested Live Lines on an authoritative live runtime.',
        },
      ])
    }
    if (url.endsWith('/v1/agents/cli-tool-result')) {
      return Response.json({ ok: true })
    }
    return Response.json({ data: { agentId: 'agt_copilot', name: 'Copilot' } })
  })
  return calls
}

async function poll(app: any, jobId: string) {
  const deadline = Date.now() + 4000
  while (Date.now() < deadline) {
    const job = await (
      await app.request(`/v1/studio/copilot-jobs/${jobId}`, { headers })
    ).json()
    if (job.status !== 'running') return job
    await new Promise((resolve) => setTimeout(resolve, 25))
  }
  throw new Error('job never settled')
}

describe('building a game in a native Commons agent session', () => {
  const setup = () => {
    const store = new MemoryDocumentStore()
    return { store, app: createApp({ store, logRequests: false }) }
  }
  const start = async (app: any, message = rawPrompt) => {
    const project = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: emptyBrowserDocument }),
      })
    ).json()
    const started = await app.request(`/v1/projects/${project.id}/copilot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message, agentId: 'agt_copilot' }),
    })
    expect(started.status).toBe(202)
    return { project, jobId: (await started.json()).jobId }
  }

  it('passes the raw prompt and lets Arcade tool calls create the revision', async () => {
    const calls = stubCommons()
    const { app, store } = setup()
    const smoke = vi.spyOn(validation, 'smokeTestRuntime')
    const list = vi.spyOn(store, 'list')
    const { project, jobId } = await start(app)
    const job = await poll(app, jobId)

    expect(job).toMatchObject({
      status: 'ready',
      response: expect.stringContaining('Built and tested Live Lines'),
      projectRevision: 2,
      sessionId: 'ses_arcade_project',
    })
    expect(job.events.map((event: any) => event.label)).toEqual([
      'Loaded game-building skill',
      'Read Arcade project',
      'Write live-ready Arcade game',
      'Test Arcade game',
    ])
    const run = calls.find((call) => call.url.endsWith('/v1/agents/run/stream'))
    expect(run?.body.messages).toEqual([{ role: 'user', content: rawPrompt }])
    expect(run?.body.cliContext).toContain('untouched blank starter')
    expect(list).toHaveBeenCalledWith(`revisions:${project.id}`, '', [
      'project.revision',
      'project.digest',
      'project.updatedAt',
      'project.document.title',
    ])
    expect(smoke).toHaveBeenCalledTimes(1)
    const tested = JSON.parse(
      calls.find((call) => call.body?.requestId === 'req_test')!.body.result,
    )
    expect(tested).toMatchObject({
      revision: 2,
      liveReady: true,
      runtimeTest: { deterministic: true },
    })
    expect(tested.compiledBytes).toBeGreaterThan(0)
    expect(run?.body.model).toEqual({
      provider: 'openai',
      modelId: 'gpt-6.2-sol',
    })
    expect(run?.body.computerRequest).toEqual({ enabled: false })
    expect(run?.body.sessionId).toBe('ses_arcade_project')
    expect(run?.body.cliTools.map((tool: any) => tool.name)).toEqual([
      'arcade_generate_asset',
      'arcade_read_project',
      'arcade_write_live_game',
      'arcade_edit_live_game',
      'arcade_configure_earnings',
      'arcade_test_game',
      'arcade_publish_game',
      'arcade_unpublish_game',
    ])
    expect(
      calls
        .filter((call) => call.url.endsWith('/v1/agents/cli-tool-result'))
        .map((call) => call.body.requestId),
    ).toEqual(['req_read', 'req_write', 'req_test'])
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.document.title).toBe('Live Lines')
    expect(saved.revision).toBe(2)
  })

  it('only exposes preview writing when the creator explicitly requests it', async () => {
    const calls = stubCommons()
    const { app } = setup()
    const { jobId } = await start(
      app,
      'Create a local preview-only prototype for this experiment.',
    )

    await poll(app, jobId)
    const run = calls.find((call) => call.url.endsWith('/v1/agents/run/stream'))
    expect(run?.body.cliTools.map((tool: any) => tool.name)).toContain(
      'arcade_write_preview_game',
    )
  })

  it('writes and smoke-tests a realtime live game through the Copilot tool boundary', async () => {
    stubCommons({ game: realtimeLiveGame })
    const { app } = setup()
    const { project, jobId } = await start(
      app,
      'Create a live duel where two players shoot and dodge.',
    )

    expect(await poll(app, jobId)).toMatchObject({
      status: 'ready',
      projectRevision: 2,
    })
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.document).toMatchObject({
      title: 'Live Duel',
      play: { mode: 'realtime' },
      runtime: { kind: 'sandboxed-script', entryFile: 'server.js' },
    })
  })

  it('writes and smoke-tests a card game through the same live tool boundary', async () => {
    stubCommons({ game: blackjackLiveGame })
    const { app } = setup()
    const { project, jobId } = await start(
      app,
      'Create a live blackjack game without payments.',
    )

    expect(await poll(app, jobId)).toMatchObject({
      status: 'ready',
      projectRevision: 2,
    })
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.document).toMatchObject({
      title: 'Blackjack Table',
      play: { mode: 'turn-based' },
      runtime: { kind: 'sandboxed-script', entryFile: 'server.js' },
    })
  })

  it('continues later raw turns in the same durable Commons session', async () => {
    const calls = stubCommons()
    const { app } = setup()
    const { project, jobId } = await start(app)
    await poll(app, jobId)
    const secondPrompt = 'Make the jump taller.'
    const second = await app.request(`/v1/projects/${project.id}/copilot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: secondPrompt, agentId: 'agt_copilot' }),
    })
    await poll(app, (await second.json()).jobId)
    expect(
      calls.filter((call) => call.url.endsWith('/v1/sessions')),
    ).toHaveLength(1)
    expect(
      calls
        .filter((call) => call.url.endsWith('/v1/agents/run/stream'))
        .map((call) => call.body.messages[0].content),
    ).toEqual([rawPrompt, secondPrompt])
    const conversation = await (
      await app.request(
        `/v1/projects/${project.id}/copilot-session?agentId=agt_copilot`,
        { headers },
      )
    ).json()
    expect(conversation.sessionId).toBe('ses_arcade_project')
    expect(conversation.messages.map((message: any) => message.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
    ])
    expect(conversation.messages[2].text).toBe(secondPrompt)
  })

  it('shows the reply while the agent is still writing it', async () => {
    stubCommons()
    const others = globalThis.fetch
    const encoder = new TextEncoder()
    let stream!: ReadableStreamDefaultController<Uint8Array>
    const send = (event: unknown) =>
      stream.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`))
    vi.stubGlobal('fetch', async (input: any, init: any) =>
      String(input).endsWith('/v1/agents/run/stream')
        ? new Response(
            new ReadableStream<Uint8Array>({
              start: (controller) => void (stream = controller),
            }),
            { headers: { 'Content-Type': 'text/event-stream' } },
          )
        : others(input, init),
    )
    const { app } = setup()
    const { jobId } = await start(app, 'What makes a good first move?')
    const read = async () =>
      (
        await app.request(`/v1/studio/copilot-jobs/${jobId}`, { headers })
      ).json()
    await vi.waitFor(() => expect(stream).toBeDefined())
    expect(await read()).not.toHaveProperty('response')

    send({ type: 'token', phase: 'commentary', content: 'Thinking aloud.' })
    send({ type: 'token', content: 'I will read the rules.' })
    await vi.waitFor(async () =>
      expect(await read()).toMatchObject({
        status: 'running',
        response: 'I will read the rules.',
      }),
    )

    // Words written after a tool start a new paragraph.
    send({ type: 'toolStart', toolName: 'invoke_skill' })
    send({ type: 'token', content: 'Take the centre' })

    send({ type: 'token', content: ' square.' })
    send({ type: 'final' })
    stream.close()
    expect(await poll(app, jobId)).toMatchObject({
      status: 'ready',
      response: 'I will read the rules.\n\nTake the centre square.',
    })
  })

  it('queues hosted work and completes it only through the private worker', async () => {
    stubCommons()
    const store = new MemoryDocumentStore()
    let queued: any
    const app = createApp({
      store,
      logRequests: false,
      workerSecret: 'worker-test-secret',
      dispatchCopilotJob: async (invocation) => {
        queued = invocation
      },
    })
    const { jobId } = await start(app)
    expect(queued.input.message).toBe(rawPrompt)
    expect(
      await (
        await app.request(`/v1/studio/copilot-jobs/${jobId}`, { headers })
      ).json(),
    ).toMatchObject({ status: 'running', events: [] })
    expect(
      (
        await app.request(`/v1/internal/copilot-jobs/${jobId}/run`, {
          method: 'POST',
          headers: { ...headers, 'X-Arcade-Worker-Secret': 'wrong' },
          body: JSON.stringify(queued.input),
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await app.request(`/v1/internal/copilot-jobs/${jobId}/run`, {
          method: 'POST',
          headers: {
            ...headers,
            'X-Arcade-Worker-Secret': 'worker-test-secret',
          },
          body: JSON.stringify(queued.input),
        })
      ).status,
    ).toBe(200)
    expect(await poll(app, jobId)).toMatchObject({ status: 'ready' })
  })

  it('reports a Commons stream outage in words the creator can act on', async () => {
    stubCommons({ outage: true })
    const { app } = setup()
    const { jobId } = await start(app)
    const job = await poll(app, jobId)
    expect(job.status).toBe('failed')
    expect(job.error).toContain('bad gateway')
  })

  it('keeps one creator out of another creator’s builds', async () => {
    stubCommons()
    const { app } = setup()
    const { jobId } = await start(app)
    await poll(app, jobId)
    vi.stubGlobal('fetch', async (input: any) =>
      String(input).endsWith('/v1/identity')
        ? Response.json({
            actorId: 'usr_someone_else',
            actorType: 'user',
            credentialType: 'oauth',
            scopes: ['agents:read'],
          })
        : Response.json({}),
    )
    expect(
      (await app.request(`/v1/studio/copilot-jobs/${jobId}`, { headers }))
        .status,
    ).toBe(404)
  })
})

// Sessions and edit permissions cross a durable API boundary; cover them here,
// including legacy native-v1 records and attempts to mix projects or agents.
describe('project conversations and reviewed edits', () => {
  async function createProject(app: ReturnType<typeof createApp>) {
    return (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: emptyBrowserDocument }),
      })
    ).json()
  }
  async function turn(
    app: ReturnType<typeof createApp>,
    projectId: string,
    extra: Record<string, unknown> = {},
  ) {
    const response = await app.request(`/v1/projects/${projectId}/copilot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        message: rawPrompt,
        agentId: 'agt_copilot',
        ...extra,
      }),
    })
    expect(response.status).toBe(202)
    return poll(app, (await response.json()).jobId)
  }
  const edit = {
    baseRevision: 1,
    edits: [
      { path: 'index.html', find: '</main>', replace: 'Score $&</main>' },
      { path: 'main.js', find: 'cell:0', replace: 'cell:1' },
    ],
  }
  async function existingGame() {
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const project = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: liveGame }),
      })
    ).json()
    const read = async () =>
      (await app.request(`/v1/projects/${project.id}`, { headers })).json()
    const changes = async (query = '') =>
      (
        await (
          await app.request(
            `/v1/projects/${project.id}/copilot-changes${query}`,
            {
              headers,
            },
          )
        ).json()
      ).changes
    return { app, project, read, changes }
  }
  it.each(['automatic', 'manual', 'read-only'])(
    'applies a focused edit through %s permissions',
    async (approvalMode) => {
      const calls = stubCommons({ edit })
      const { app, project, read, changes } = await existingGame()
      const job = await turn(app, project.id, { approvalMode })
      expect(job.status).toBe('ready')
      const context = calls.find((call) =>
        call.url.endsWith('/v1/agents/run/stream'),
      )!.body.cliContext
      expect(context).toContain('arcade_edit_live_game')
      expect(context).not.toContain('untouched blank starter')
      const result = JSON.parse(
        calls.find((call) => call.body?.requestId === 'req_write')!.body.result,
      )
      if (approvalMode !== 'automatic') expect(await read()).toEqual(project)
      if (approvalMode === 'read-only') {
        expect(result.error).toContain('read-only')
        expect(await changes()).toEqual([])
        return
      }
      if (approvalMode === 'manual') {
        expect(result.approvalRequired).toBe(true)
        expect(await changes()).toMatchObject([
          { tool: 'arcade_edit_live_game', args: edit, status: 'pending' },
        ])
        expect(await changes('?review=1')).toEqual(await changes())
        const route = `/v1/projects/${project.id}/copilot-changes/${result.changeId}/approve`
        expect(
          (await (await app.request(route, { method: 'POST', headers })).json())
            .status,
        ).toBe('applied')
        expect(await changes('?review=1')).toEqual([])
        expect(await changes()).toMatchObject([{ status: 'applied' }])
      } else {
        expect(result).toMatchObject({ ok: true, revision: 2 })
      }
      const saved = await read()
      expect(saved.revision).toBe(2)
      expect(saved.document).toEqual({
        ...project.document,
        files: [
          {
            path: 'index.html',
            content:
              '<main id="game">Score $&</main><script src="main.js"></script>',
          },
          {
            path: 'main.js',
            content: liveGame.files[1]!.content.replace('cell:0', 'cell:1'),
          },
          liveGame.files[2],
        ],
      })
    },
  )
  it.each([
    ['ambiguous', 'main.js', 'window.arcade', 'x'],
    ['missing', 'unknown.js', 'nope', 'y'],
    ['syntax error', 'main.js', 'cell:0', 'cell:('],
    [
      'invalid rules',
      'server.js',
      'globalThis.arcadeGame',
      'globalThis.missing',
    ],
  ])(
    'rejects an entire proposed edit batch on %s',
    async (_, path, find, replace) => {
      const calls = stubCommons({
        edit: { ...edit, edits: [edit.edits[0], { path, find, replace }] },
      })
      const { app, project, read, changes } = await existingGame()
      await turn(app, project.id, { approvalMode: 'manual' })
      expect(
        JSON.parse(
          calls.find((call) => call.body?.requestId === 'req_write')!.body
            .result,
        ).error,
      ).toBeTruthy()
      expect(await changes()).toEqual([])
      expect(await read()).toEqual(project)
    },
  )
  it('rejects edits based on a different saved revision', async () => {
    const calls = stubCommons({ edit: { ...edit, baseRevision: 2 } })
    const { app, project, read } = await existingGame()
    await turn(app, project.id)
    expect(
      JSON.parse(
        calls.find((call) => call.body?.requestId === 'req_write')!.body.result,
      ).error,
    ).toContain('Stale edit')
    expect(await read()).toEqual(project)
  })
  it('preserves the legacy conversation while independently resuming new Commons sessions', async () => {
    const calls = stubCommons()
    const originalFetch = globalThis.fetch
    let created = 0
    vi.stubGlobal('fetch', (input: any, init: any) =>
      String(input).endsWith('/v1/sessions')
        ? Promise.resolve(
            Response.json({
              data: { sessionId: `ses_conversation_${++created}` },
            }),
          )
        : originalFetch(input, init),
    )
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const project = await createProject(app)
    const first = await turn(app, project.id)
    const fresh = await app.request(
      `/v1/projects/${project.id}/copilot-sessions`,
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          agentId: 'agt_copilot',
          title: 'Improve the controls',
        }),
      },
    )
    expect(fresh.status).toBe(201)
    const session = await fresh.json()
    expect(session.sessionId).not.toBe(first.sessionId)
    await turn(app, project.id, {
      sessionId: session.sessionId,
      message: 'Discuss the controls',
      approvalMode: 'read-only',
    })
    const list = await (
      await app.request(`/v1/projects/${project.id}/copilot-sessions`, {
        headers,
      })
    ).json()
    expect(list.sessions).toHaveLength(2)
    const legacy = await (
      await app.request(
        `/v1/projects/${project.id}/copilot-session?agentId=agt_copilot`,
        { headers },
      )
    ).json()
    const resumed = await (
      await app.request(
        `/v1/projects/${project.id}/copilot-session?agentId=agt_copilot&sessionId=${session.sessionId}`,
        { headers },
      )
    ).json()
    expect(legacy.sessionId).toBe(first.sessionId)
    expect(legacy.messages).toHaveLength(2)
    expect(resumed.messages).toHaveLength(2)
    expect(resumed.messages[0].text).toBe('Discuss the controls')
    const other = await createProject(app)
    expect(
      (
        await app.request(
          `/v1/projects/${other.id}/copilot-session?agentId=agt_copilot&sessionId=${session.sessionId}`,
          { headers },
        )
      ).status,
    ).toBe(404)
    expect(
      (
        await app.request(
          `/v1/projects/${project.id}/copilot-session?agentId=another_agent&sessionId=${session.sessionId}`,
          { headers },
        )
      ).status,
    ).toBe(404)
    expect(
      calls.filter((call) => call.url.endsWith('/v1/agents/run/stream')).at(-1)
        ?.body.cliContext,
    ).toContain('current revision 2')
  })
  it('stages manual edits without changing the game, then applies an approved change only once', async () => {
    stubCommons()
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const project = await createProject(app)
    const job = await turn(app, project.id, { approvalMode: 'manual' })
    expect(job.projectRevision).toBe(1)
    const changes = await (
      await app.request(`/v1/projects/${project.id}/copilot-changes`, {
        headers,
      })
    ).json()
    expect(changes.changes).toHaveLength(1)
    const change = changes.changes[0]
    expect(change).toMatchObject({
      status: 'pending',
      baseRevision: 1,
      sessionId: job.sessionId,
    })
    expect(job.events).toContainEqual(
      expect.objectContaining({
        status: 'pending-approval',
        changeId: change.id,
      }),
    )
    const statusRoute = `/v1/projects/${project.id}/copilot-changes/${change.id}`
    const route = `${statusRoute}/approve`
    expect(
      (await (await app.request(statusRoute, { headers })).json()).status,
    ).toBe('pending')
    const results = await Promise.all(
      [0, 1].map(() =>
        app.request(`${route}?includeProject=1`, {
          method: 'POST',
          headers,
          body: '{}',
        }),
      ),
    )
    expect(results.some((response) => response.ok)).toBe(true)
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.revision).toBe(2)
    expect(saved.document.title).toBe('Live Lines')
    const decisions = await Promise.all(
      results.map((response) => response.json()),
    )
    expect(decisions).toContainEqual(
      expect.objectContaining({ status: 'applied', project: saved }),
    )
    const afterApproval = await (
      await app.request(statusRoute, { headers })
    ).json()
    expect(afterApproval).toMatchObject({ status: 'applied', project: saved })
    expect(afterApproval.args).toBeUndefined()
    const legacy = await (
      await app.request(route, { method: 'POST', headers, body: '{}' })
    ).json()
    expect(legacy).toMatchObject({ status: 'applied', args: change.args })
    expect(legacy.project).toBeUndefined()
    expect(
      (
        await (
          await app.request(`/v1/projects/${project.id}`, { headers })
        ).json()
      ).revision,
    ).toBe(2)
  })
  it.each(['missing-runtime', 'invalid-script'])(
    'returns %s proposals to Copilot for repair before asking for approval',
    async (failure) => {
      const game = {
        ...liveGame,
        files:
          failure === 'missing-runtime'
            ? liveGame.files.filter((file) => file.path !== 'server.js')
            : liveGame.files.map((file) =>
                file.path === 'main.js'
                  ? { ...file, content: file.content + " const unfinished = '" }
                  : file,
              ),
      }
      const calls = stubCommons({ game })
      const app = createApp({
        store: new MemoryDocumentStore(),
        logRequests: false,
      })
      const project = await createProject(app)
      const job = await turn(app, project.id, { approvalMode: 'manual' })
      expect(job.status).toBe('ready')
      const result = JSON.parse(
        calls.find(
          (call) =>
            call.url.endsWith('/v1/agents/cli-tool-result') &&
            call.body.requestId === 'req_write',
        )!.body.result,
      )
      expect(typeof result.error).toBe('string')
      expect(result.error).not.toContain('[object Object]')
      if (failure === 'missing-runtime')
        expect(result.error).toContain('runtime.entryFile')
      expect(result.approvalRequired).toBeUndefined()
      const changes = await (
        await app.request(`/v1/projects/${project.id}/copilot-changes`, {
          headers,
        })
      ).json()
      expect(changes.changes).toEqual([])
      const saved = await (
        await app.request(`/v1/projects/${project.id}`, { headers })
      ).json()
      expect(saved.revision).toBe(1)
    },
  )
  it('keeps legacy invalid proposals failed with readable errors and allows rejecting them', async () => {
    stubCommons()
    const store = new MemoryDocumentStore()
    const app = createApp({ store, logRequests: false })
    const project = await createProject(app)
    await turn(app, project.id, { approvalMode: 'manual' })
    const {
      changes: [change],
    } = await (
      await app.request(`/v1/projects/${project.id}/copilot-changes`, {
        headers,
      })
    ).json()
    // Reproduce a proposal saved by the old manual flow with its server file missing.
    await store.put(
      'copilot-changes:usr_creator',
      `${project.id}:${change.id}`,
      {
        ...change,
        version: change.version + 1,
        args: {
          ...liveGame,
          files: liveGame.files.filter((file) => file.path !== 'server.js'),
        },
      },
      change.version,
    )
    const base = `/v1/projects/${project.id}/copilot-changes/${change.id}`
    const decide = async (action: string) => {
      const response = await app.request(`${base}/${action}`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(response.status).toBe(200)
      return response.json()
    }
    const failed = await decide('approve')
    expect(failed.status).toBe('failed')
    expect(failed.result.error).toContain('runtime.entryFile')
    expect(failed.result.error).not.toContain('[object Object]')
    expect((await decide('approve')).status).toBe('failed')
    expect((await decide('reject')).status).toBe('rejected')
    expect((await decide('reject')).status).toBe('rejected')
    expect((await decide('approve')).status).toBe('rejected')
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.revision).toBe(1)
    expect(saved.document).toEqual(project.document)
  })
  it('rejects a valid proposal without saving it and cannot approve it afterwards', async () => {
    stubCommons()
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const project = await createProject(app)
    await turn(app, project.id, { approvalMode: 'manual' })
    const {
      changes: [change],
    } = await (
      await app.request(`/v1/projects/${project.id}/copilot-changes`, {
        headers,
      })
    ).json()
    const base = `/v1/projects/${project.id}/copilot-changes/${change.id}`
    for (const action of ['reject', 'reject', 'approve']) {
      const response = await app.request(`${base}/${action}`, {
        method: 'POST',
        headers,
        body: '{}',
      })
      expect(response.status).toBe(200)
      expect((await response.json()).status).toBe('rejected')
    }
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.revision).toBe(1)
    expect(saved.document).toEqual(project.document)
  })
  it('rejects stale approvals after another revision and supports rejecting proposals', async () => {
    stubCommons()
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const project = await createProject(app)
    await turn(app, project.id, { approvalMode: 'manual' })
    const change = (
      await (
        await app.request(`/v1/projects/${project.id}/copilot-changes`, {
          headers,
        })
      ).json()
    ).changes[0]
    await turn(app, project.id, { approvalMode: 'automatic' })
    const base = `/v1/projects/${project.id}/copilot-changes/${change.id}`
    expect(
      (
        await app.request(`${base}/approve`, {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
    ).toBe(409)
    expect(
      (
        await (
          await app.request(`${base}/reject`, {
            method: 'POST',
            headers,
            body: '{}',
          })
        ).json()
      ).status,
    ).toBe('rejected')
    expect(
      (
        await (
          await app.request(`/v1/projects/${project.id}`, { headers })
        ).json()
      ).revision,
    ).toBe(2)
  })
  it('enforces discuss-only mode at the tool boundary and disables requested computer use', async () => {
    const calls = stubCommons()
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const project = await createProject(app)
    const job = await turn(app, project.id, {
      approvalMode: 'read-only',
      computerEnabled: true,
    })
    expect(job.projectRevision).toBe(1)
    const run = calls.find((call) => call.url.endsWith('/v1/agents/run/stream'))
    expect(run?.body.computerRequest).toEqual({ enabled: false })
    const writeResult = calls.find(
      (call) =>
        call.url.endsWith('/v1/agents/cli-tool-result') &&
        call.body.requestId === 'req_write',
    )
    expect(JSON.parse(writeResult?.body.result).error).toContain('read-only')
  })
  it('prevents concurrent turns from interleaving one conversation', async () => {
    stubCommons()
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
      dispatchCopilotJob: async () => {},
    })
    const project = await createProject(app)
    const body = JSON.stringify({ message: rawPrompt, agentId: 'agt_copilot' })
    const first = await app.request(`/v1/projects/${project.id}/copilot`, {
      method: 'POST',
      headers,
      body,
    })
    expect(first.status).toBe(202)
    const second = await app.request(`/v1/projects/${project.id}/copilot`, {
      method: 'POST',
      headers,
      body,
    })
    expect(second.status).toBe(409)
  })
})

it('reserves a conversation only after its active job is durably visible', async () => {
  stubCommons()
  let release!: () => void
  let reserved!: () => void
  const waitForReservation = new Promise<void>((resolve) => {
    reserved = resolve
  })
  const reservationGate = new Promise<void>((resolve) => {
    release = resolve
  })
  class PausedStore extends MemoryDocumentStore {
    private paused = false
    override async put(
      partition: string,
      key: string,
      document: any,
      version?: number,
    ) {
      await super.put(partition, key, document, version)
      if (
        !this.paused &&
        partition.startsWith('commons-project-sessions:') &&
        document.activeJobId
      ) {
        this.paused = true
        reserved()
        await reservationGate
      }
    }
  }
  const app = createApp({
    store: new PausedStore(),
    logRequests: false,
    dispatchCopilotJob: async () => {},
  })
  const project = await (
    await app.request('/v1/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({ document: emptyBrowserDocument }),
    })
  ).json()
  const body = JSON.stringify({ message: rawPrompt, agentId: 'agt_copilot' })
  const first = app.request(`/v1/projects/${project.id}/copilot`, {
    method: 'POST',
    headers,
    body,
  })
  await waitForReservation
  const second = await app.request(`/v1/projects/${project.id}/copilot`, {
    method: 'POST',
    headers,
    body,
  })
  release()
  expect(second.status).toBe(409)
  expect((await first).status).toBe(202)
})

it('marks a failed worker dispatch so the conversation can be retried immediately', async () => {
  stubCommons()
  const app = createApp({
    store: new MemoryDocumentStore(),
    logRequests: false,
    dispatchCopilotJob: async () => {
      throw new Error('unavailable')
    },
  })
  const project = await (
    await app.request('/v1/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({ document: emptyBrowserDocument }),
    })
  ).json()
  const body = JSON.stringify({ message: rawPrompt, agentId: 'agt_copilot' })
  for (let attempt = 0; attempt < 2; attempt++) {
    const response = await app.request(`/v1/projects/${project.id}/copilot`, {
      method: 'POST',
      headers,
      body,
    })
    expect(response.status).toBe(502)
  }
  const conversation = await (
    await app.request(
      `/v1/projects/${project.id}/copilot-session?agentId=agt_copilot`,
      { headers },
    )
  ).json()
  const job = await (
    await app.request(`/v1/studio/copilot-jobs/${conversation.activeJobId}`, {
      headers,
    })
  ).json()
  expect(job.status).toBe('failed')
})

describe('revision provenance across concurrent conversations', () => {
  async function overlap(mode: 'manual' | 'automatic', retry = false) {
    stubCommons()
    const fallback = globalThis.fetch
    let release!: () => void
    let read!: () => void
    const hasRead = new Promise<void>((resolve) => {
      read = resolve
    })
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const results = new Map<string, any>()
    let sessions = 0
    let runs = 0
    const request = (requestId: string, tool: string, args: unknown) => ({
      type: 'cli_tool_request',
      requestId,
      tool,
      args,
    })
    vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
      const url = String(input)
      const body = init.body ? JSON.parse(init.body) : undefined
      if (url.endsWith('/v1/sessions'))
        return Response.json({
          data: { sessionId: `ses_overlap_${++sessions}` },
        })
      if (url.endsWith('/v1/agents/run/stream')) {
        runs++
        return sse(
          runs === 1
            ? [
                request('read_a', 'arcade_read_project', {}),
                // B saves while A is waiting. Looking at old source afterwards must
                // not label A's old draft as based on B's newer revision.
                request('history_a', 'arcade_read_project', { revision: 1 }),
                request('stale_a', 'arcade_write_live_game', {
                  ...liveGame,
                  title: 'Stale overwrite',
                }),
                ...(retry
                  ? [
                      request('refresh_a', 'arcade_read_project', {}),
                      request('retry_a', 'arcade_write_live_game', {
                        ...liveGame,
                        title: 'Refreshed edit',
                      }),
                      request('followup_a', 'arcade_write_live_game', {
                        ...liveGame,
                        title: 'Follow-up edit',
                      }),
                    ]
                  : []),
                { type: 'final', content: 'Finished A.' },
              ]
            : [
                request('read_b', 'arcade_read_project', {}),
                request('write_b', 'arcade_write_live_game', {
                  ...liveGame,
                  title: 'Concurrent edit',
                }),
                { type: 'final', content: 'Finished B.' },
              ],
        )
      }
      if (url.endsWith('/v1/agents/cli-tool-result')) {
        results.set(body.requestId, JSON.parse(body.result))
        if (body.requestId === 'read_a') {
          read()
          await gate
        }
        return Response.json({ ok: true })
      }
      return fallback(input, init)
    })
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const project = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: emptyBrowserDocument }),
      })
    ).json()
    const turn = async (extra: Record<string, unknown>) => {
      const response = await app.request(`/v1/projects/${project.id}/copilot`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          agentId: 'agt_copilot',
          message: rawPrompt,
          ...extra,
        }),
      })
      expect(response.status).toBe(202)
      return (await response.json()).jobId
    }
    const jobA = await turn({ approvalMode: mode })
    await hasRead
    try {
      const session = await (
        await app.request(`/v1/projects/${project.id}/copilot-sessions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ agentId: 'agt_copilot' }),
        })
      ).json()
      const jobB = await turn({
        sessionId: session.sessionId,
        approvalMode: 'automatic',
      })
      expect((await poll(app, jobB)).status).toBe('ready')
    } finally {
      release()
    }
    expect((await poll(app, jobA)).status).toBe('ready')
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    const proposals = await (
      await app.request(`/v1/projects/${project.id}/copilot-changes`, {
        headers,
      })
    ).json()
    return { saved, results, proposals }
  }

  it.each(['manual', 'automatic'] as const)(
    'rejects stale %s writes without overwriting another conversation',
    async (mode) => {
      const { saved, results, proposals } = await overlap(mode)
      expect(results.get('read_a').currentRevision).toBe(1)
      expect(results.get('read_b').currentRevision).toBe(1)
      expect(results.get('history_a')).toMatchObject({
        currentRevision: 2,
        project: { revision: 1 },
      })
      expect(results.get('stale_a')).toMatchObject({
        expectedRevision: 1,
        currentRevision: 2,
      })
      expect(results.get('stale_a').error).toContain(
        'changed since this run read it',
      )
      expect(saved.revision).toBe(2)
      expect(saved.document.title).toBe('Concurrent edit')
      expect(proposals.changes).toHaveLength(0)
    },
  )

  it('allows a current reread to recover, then advances the baseline after its own successful write', async () => {
    const { saved, results } = await overlap('automatic', true)
    expect(results.get('stale_a').error).toContain(
      'changed since this run read it',
    )
    expect(results.get('refresh_a').project.revision).toBe(2)
    expect(results.get('retry_a')).toMatchObject({ ok: true, revision: 3 })
    expect(results.get('followup_a')).toMatchObject({ ok: true, revision: 4 })
    expect(saved.revision).toBe(4)
    expect(saved.document.title).toBe('Follow-up edit')
  })
})

// A build routinely outlasts one SSE connection and one worker host. Commons
// keeps the run alive, so Arcade must re-attach rather than fail the build.
describe('builds that outlast a connection or a worker', () => {
  const runEvents = [
    { type: 'run_started' },
    {
      type: 'cli_tool_request',
      requestId: 'req_read',
      tool: 'arcade_read_project',
      args: {},
    },
    {
      type: 'cli_tool_request',
      requestId: 'req_write',
      tool: 'arcade_write_live_game',
      args: liveGame,
    },
    {
      type: 'cli_tool_request',
      requestId: 'req_test',
      tool: 'arcade_test_game',
      args: {},
    },
    { type: 'final', content: 'Built Live Lines after a long session.' },
  ].map((event, index) => ({ ...event, runId: 'run_long', seq: index + 1 }))
  const frame = (event: unknown) =>
    new TextEncoder().encode(`data: ${JSON.stringify(event)}\n\n`)

  /** Serves the first `cutAfter` events on the opening connection, then
   * breaks it the way a timed-out proxy or aborted fetch does. */
  function stubLongRun(
    cut: (
      controller: ReadableStreamDefaultController,
      signal?: AbortSignal,
    ) => void,
    cutAfter = 2,
  ) {
    const calls = stubCommons()
    const commons = globalThis.fetch
    vi.stubGlobal('fetch', async (input: any, init: any = {}) => {
      const url = String(input)
      if (url.endsWith('/v1/agents/run/stream')) {
        calls.push({ url, method: 'POST', body: JSON.parse(init.body) })
        return new Response(
          new ReadableStream({
            start(controller) {
              for (const event of runEvents.slice(0, cutAfter))
                controller.enqueue(frame(event))
              cut(controller, init.signal)
            },
          }),
        )
      }
      if (url.endsWith('/v1/agents/runs/run_long/stream')) {
        const body = JSON.parse(init.body)
        calls.push({ url, method: 'POST', body })
        return sse(runEvents.filter((event) => event.seq > body.after))
      }
      return commons(input, init)
    })
    return calls
  }
  const createProjectAndStart = async (app: any) => {
    const project = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: emptyBrowserDocument }),
      })
    ).json()
    const started = await app.request(`/v1/projects/${project.id}/copilot`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ message: rawPrompt, agentId: 'agt_copilot' }),
    })
    return { project, jobId: (await started.json()).jobId }
  }
  const toolResults = (calls: Call[]) =>
    calls
      .filter((call) => call.url.endsWith('/v1/agents/cli-tool-result'))
      .map((call) => call.body.requestId)

  it('re-attaches after the stream times out and finishes the build once', async () => {
    const calls = stubLongRun((controller) =>
      setTimeout(
        () =>
          controller.error(
            new DOMException(
              'The operation was aborted due to timeout',
              'TimeoutError',
            ),
          ),
        20,
      ),
    )
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const { project, jobId } = await createProjectAndStart(app)
    const job = await poll(app, jobId)

    expect(job).toMatchObject({
      status: 'ready',
      response: 'Built Live Lines after a long session.',
      projectRevision: 2,
    })
    expect(
      calls
        .filter((call) => call.url.endsWith('/runs/run_long/stream'))
        .map((call) => call.body),
    ).toEqual([{ after: 2 }])
    expect(toolResults(calls)).toEqual(['req_read', 'req_write', 'req_test'])
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.document.title).toBe('Live Lines')
  })

  it('re-attaches when a proxy closes the stream before the run finishes', async () => {
    const calls = stubLongRun((controller) => controller.close(), 3)
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
    })
    const { jobId } = await createProjectAndStart(app)

    expect(await poll(app, jobId)).toMatchObject({ status: 'ready' })
    expect(
      calls
        .filter((call) => call.url.endsWith('/runs/run_long/stream'))
        .map((call) => call.body),
    ).toEqual([{ after: 3 }])
    expect(toolResults(calls)).toEqual(['req_read', 'req_write', 'req_test'])
  })

  it('hands a run near the worker stop time to a successor that resumes it', async () => {
    const calls = stubLongRun((controller, signal) =>
      signal?.addEventListener('abort', () => controller.error(signal.reason)),
    )
    const queued: any[] = []
    const app = createApp({
      store: new MemoryDocumentStore(),
      logRequests: false,
      workerSecret: 'worker-test-secret',
      dispatchCopilotJob: async (invocation) => {
        queued.push(invocation)
      },
    })
    const { project, jobId } = await createProjectAndStart(app)
    const runWorker = (deadline?: number) =>
      app.request(`/v1/internal/copilot-jobs/${jobId}/run`, {
        method: 'POST',
        headers: {
          ...headers,
          'X-Arcade-Worker-Secret': 'worker-test-secret',
          ...(deadline ? { 'X-Arcade-Worker-Deadline': String(deadline) } : {}),
        },
        body: JSON.stringify(queued.at(-1).input),
      })

    // This host is already inside its hand-off margin.
    expect((await runWorker(Date.now() + 1000)).status).toBe(200)
    expect(queued).toHaveLength(2)
    expect(queued[1]).toMatchObject({ jobId, input: { message: rawPrompt } })
    expect(
      await (
        await app.request(`/v1/studio/copilot-jobs/${jobId}`, { headers })
      ).json(),
    ).toMatchObject({ status: 'running' })
    expect(toolResults(calls)).toEqual(['req_read'])

    expect((await runWorker()).status).toBe(200)
    expect(await poll(app, jobId)).toMatchObject({
      status: 'ready',
      response: 'Built Live Lines after a long session.',
      projectRevision: 2,
    })
    expect(
      calls.filter((call) => call.url.endsWith('/v1/agents/run/stream')),
    ).toHaveLength(1)
    expect(
      calls
        .filter((call) => call.url.endsWith('/runs/run_long/stream'))
        .map((call) => call.body),
    ).toEqual([{ after: 2 }])
    expect(toolResults(calls)).toEqual(['req_read', 'req_write', 'req_test'])
    const saved = await (
      await app.request(`/v1/projects/${project.id}`, { headers })
    ).json()
    expect(saved.revision).toBe(2)
  })

  it('keeps a long build running while its workers keep checking in', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      stubLongRun(() => {}, 1)
      const store = new MemoryDocumentStore()
      const app = createApp({
        store,
        logRequests: false,
        workerSecret: 'worker-test-secret',
        dispatchCopilotJob: async () => {},
      })
      const { jobId } = await createProjectAndStart(app)
      const status = async () =>
        (
          await (
            await app.request(`/v1/studio/copilot-jobs/${jobId}`, { headers })
          ).json()
        ).status
      const checkIn = async () => {
        const job = await store.get<any>('copilot:usr_creator', jobId)
        await store.put(
          'copilot:usr_creator',
          jobId,
          {
            ...job,
            version: job.version + 1,
            heartbeatAt: new Date().toISOString(),
          },
          job.version,
        )
      }
      for (let minute = 0; minute < 40; minute += 10) {
        vi.setSystemTime(Date.now() + 10 * 60_000)
        await checkIn()
        expect(await status()).toBe('running')
      }
      vi.setSystemTime(Date.now() + 17 * 60_000)
      expect(await status()).toBe('failed')
    } finally {
      vi.useRealTimers()
    }
  })
})
