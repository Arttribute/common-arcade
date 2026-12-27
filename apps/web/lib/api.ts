import { sessionFetch } from './session-client'
import type { GameAttachment } from './game-assets'
import { ControlClient } from '@common-arcade/control-client'
import { errorMessage } from './error-message'
export class ArcadeApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message)
    this.name = 'ArcadeApiError'
  }
}
export async function arcade<T>(
  path: string,
  body?: unknown,
  method = body === undefined ? 'GET' : 'POST',
  headers: Record<string, string> = {},
  signal?: AbortSignal,
): Promise<T> {
  const response = await sessionFetch(`/api/arcade/v1/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  })
  const text = await response.text()
  let result
  try {
    result = JSON.parse(text)
  } catch {
    throw new Error(
      response.ok
        ? 'Arcade returned an invalid response. Please retry.'
        : `Arcade is temporarily unavailable (HTTP ${response.status}). Please retry.`,
    )
  }
  if (!response.ok)
    throw new ArcadeApiError(errorMessage(result), response.status)
  return result as T
}

export type CopilotActivity = {
  sequence: number
  type: 'status' | 'tool'
  label: string
  tool?: string
  status?: string
  changeId?: string
  timestamp: string
}
export type CopilotResult = {
  jobId: string
  response: string
  projectRevision: number
  agentId: string
  sessionId?: string
  durationSeconds: number
  events: CopilotActivity[]
}
/** A turn as the studio reads it while the agent works. */
export type CopilotJob = {
  status: 'running' | 'ready' | 'failed'
  error?: string
} & Partial<CopilotResult>
/**
 * Paces the checks on a running turn. They are quick while the first words are
 * due and whenever something just changed, and slow during a long build.
 */
export function copilotPollPace(startedAt = Date.now()) {
  let changedAt = startedAt
  let seen = ''
  return (job?: Pick<CopilotJob, 'response' | 'events'>, now = Date.now()) => {
    const latest = job?.events?.at(-1)
    const state = `${job?.response?.length ?? 0}:${latest?.sequence ?? 0}:${latest?.status ?? ''}`
    if (job && state !== seen) {
      seen = state
      changedAt = now
    }
    return now - startedAt < 15_000 || now - changedAt < 5_000 ? 400 : 2000
  }
}
/**
 * Runs one copilot turn to completion. The build itself is a single agent run;
 * it is collected by polling because a whole game takes minutes and every CDN
 * in front of the control plane closes a response long before then.
 */
export async function arcadeCopilot(
  projectId: string,
  request: {
    message: string
    agentId: string
    sessionId?: string
    approvalMode?: 'manual' | 'automatic' | 'read-only'
    computerEnabled?: boolean
    attachments?: GameAttachment[]
    model?: { provider: string; modelId: string }
  },
  options: {
    signal?: AbortSignal
    onStarted?: (sessionId: string) => void
    onWait?: (seconds: number) => void
    onUpdate?: (events: CopilotActivity[], response: string) => void
  } = {},
): Promise<CopilotResult> {
  const started = await arcade<{ jobId?: string; sessionId?: string }>(
    `projects/${projectId}/copilot`,
    request,
  )
  if (!started.jobId)
    throw new Error('The build could not be started. Please retry.')
  if (started.sessionId) options.onStarted?.(started.sessionId)
  const startedAt = Date.now()
  const pace = copilotPollPace(startedAt)
  let wait = pace()
  for (;;) {
    await new Promise((resolve) => setTimeout(resolve, wait))
    if (options.signal?.aborted) throw new Error('Build cancelled.')
    const job = await arcade<CopilotJob>(`studio/copilot-jobs/${started.jobId}`)
    wait = pace(job)
    options.onUpdate?.(job.events ?? [], job.response ?? '')
    if (job.status === 'ready')
      return {
        jobId: started.jobId,
        response: job.response ?? 'Done.',
        projectRevision: job.projectRevision ?? 0,
        agentId: job.agentId ?? request.agentId,
        sessionId: job.sessionId,
        durationSeconds: job.durationSeconds ?? 0,
        events: job.events ?? [],
      }
    if (job.status === 'failed')
      throw new Error(job.error ?? 'The agent could not build this game.')
    options.onWait?.(Math.round((Date.now() - startedAt) / 1000))
  }
}

export function browserControlClient() {
  return new ControlClient({
    baseUrl: 'https://arcade.invalid',
    fetch: (input, init) => {
      const url = new URL(String(input))
      return sessionFetch(`/api/arcade${url.pathname}${url.search}`, init)
    },
  })
}
