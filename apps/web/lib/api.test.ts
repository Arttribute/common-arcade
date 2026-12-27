import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  emptyBrowserDocument,
  gameDocumentSchema,
} from '@common-arcade/protocol'
import {
  arcade,
  ArcadeApiError,
  arcadeCopilot,
  copilotPollPace,
  type CopilotJob,
} from './api'
import { errorMessage } from './error-message'

afterEach(() => vi.unstubAllGlobals())

describe('readable API and Copilot errors', () => {
  it('shows the actual source size and remedy for local Studio validation errors', () => {
    const result = gameDocumentSchema.safeParse({
      ...emptyBrowserDocument,
      files: [{ path: 'index.html', content: 'é'.repeat(60_001) }],
    })
    const message = errorMessage(result.error)
    expect(message).toContain('120,002 bytes')
    expect(message).toContain('120,000 bytes')
    expect(message).toContain('Project assets')
    expect(message).not.toContain('"code"')
  })
  it.each([
    [
      {
        error: [
          { path: 'runtime.entryFile', message: 'Server file is missing.' },
        ],
      },
      'runtime.entryFile: Server file is missing.',
    ],
    [
      {
        detail: 'Invalid game.',
        violations: [
          { field: 'files.2.content', message: 'Incomplete source.' },
        ],
      },
      'Invalid game.; files.2.content: Incomplete source.',
    ],
    [{ error: { message: 'Approval failed.' } }, 'Approval failed.'],
    [{ detail: {} }, 'Request failed. Please retry.'],
    [null, 'Request failed. Please retry.'],
  ])('preserves useful details in %j', async (body, expected) => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(Response.json(body, { status: 422 })),
    )
    await expect(
      arcade('projects/p/copilot-changes/c/approve', {}),
    ).rejects.toMatchObject({
      name: 'ArcadeApiError',
      status: 422,
      message: expected,
    })
  })
  it('supports validation arrays saved by older Copilot versions', () => {
    expect(
      errorMessage([
        { path: ['runtime', 'entryFile'], message: 'Missing server.js' },
      ]),
    ).toBe('runtime.entryFile: Missing server.js')
    expect(errorMessage(new ArcadeApiError('Game changed.', 409))).toBe(
      'Game changed.',
    )
  })
})

describe('a Copilot reply while it is written', () => {
  it('shows the first words well before the turn finishes', async () => {
    vi.useFakeTimers()
    try {
      const jobs: CopilotJob[] = [
        { status: 'running', events: [] },
        { status: 'running', events: [], response: 'A good first' },
        { status: 'running', events: [], response: 'A good first move is' },
        {
          status: 'ready',
          events: [],
          response: 'A good first move is the centre.',
          projectRevision: 1,
        },
      ]
      vi.stubGlobal('fetch', async (input: RequestInfo | URL) =>
        String(input).includes('/copilot-jobs/')
          ? Response.json(jobs.shift())
          : Response.json({ jobId: 'job_1', sessionId: 'ses_1' }),
      )
      const startedAt = Date.now()
      const seen: { text: string; at: number }[] = []
      const turn = arcadeCopilot(
        'prj_1',
        { message: 'What is a good first move?', agentId: 'agt_1' },
        {
          onUpdate: (_events, text) =>
            seen.push({ text, at: Date.now() - startedAt }),
        },
      )
      await vi.advanceTimersByTimeAsync(2000)
      expect(await turn).toMatchObject({
        response: 'A good first move is the centre.',
      })
      expect(seen.map(({ text }) => text)).toEqual([
        '',
        'A good first',
        'A good first move is',
        'A good first move is the centre.',
      ])
      expect(seen[1]!.at).toBeLessThan(1000)
    } finally {
      vi.useRealTimers()
    }
  })
  it('checks slowly during a long build and quickly again when it moves', () => {
    const pace = copilotPollPace(0)
    const building = {
      events: [
        {
          sequence: 1,
          type: 'tool' as const,
          label: 'Writing the game',
          status: 'running',
          timestamp: '',
        },
      ],
    }
    expect(pace(undefined, 0)).toBe(400)
    expect(pace(building, 14_000)).toBe(400)
    expect(pace(building, 20_000)).toBe(2000)
    const answering = { ...building, response: 'The game is' }
    expect(pace(answering, 60_000)).toBe(400)
    expect(pace(answering, 64_000)).toBe(400)
    expect(pace(answering, 66_000)).toBe(2000)
  })
})
