import {
  copilotCredentialLifetimeMs,
  sessionRefreshMarginMs,
} from './auth-policy'

export type SessionAccount = { id: string; name: string }
type Profile = {
  user?: SessionAccount | null
  expiresAt?: number
  retryable?: boolean
  detail?: string
}
type Snapshot = { body: Profile; status: number; readAt: number }
let cached: Snapshot | undefined
let account: Profile['user']
let logoutGeneration = 0
const accountListeners = new Set<() => void>()
let pending: Promise<Snapshot> | undefined
let retryTimer: ReturnType<typeof setTimeout> | undefined
let retryDelay = 2000
export const sessionRetryEvent = 'arcade-session-retry'
const lockName = 'commons-arcade-session-renewal'
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function getSessionAccount() {
  return account
}
export function subscribeSessionAccount(listener: () => void) {
  accountListeners.add(listener)
  return () => {
    accountListeners.delete(listener)
  }
}
function setAccount(next: SessionAccount | null) {
  if (
    account === next ||
    (account && next && account.id === next.id && account.name === next.name)
  )
    return
  account = next
  for (const listener of accountListeners) listener()
}
function endSession() {
  logoutGeneration++
  cached = undefined
  setAccount(null)
}

async function locked<T>(work: () => Promise<T>): Promise<T> {
  if (navigator.locks) return navigator.locks.request(lockName, work)
  // Older browsers share a short lease containing no credentials. Refreshes
  // must still serialize across tabs when Web Locks is unavailable.
  const owner = crypto.randomUUID(),
    deadline = Date.now() + 35_000
  const read = () =>
    JSON.parse(localStorage.getItem(lockName) || 'null') as {
      owner: string
      expires: number
    } | null
  while (Date.now() < deadline) {
    const held = read()
    if (
      !held ||
      held.expires <= Date.now() ||
      held.expires > Date.now() + 30_000
    ) {
      localStorage.setItem(
        lockName,
        JSON.stringify({ owner, expires: Date.now() + 30_000 }),
      )
      await wait(40)
      if (read()?.owner === owner) {
        try {
          return await work()
        } finally {
          if (read()?.owner === owner) localStorage.removeItem(lockName)
        }
      }
    }
    await wait(80)
  }
  throw new Error('Your login is reconnecting. Please retry shortly.')
}
function retryLater() {
  if (retryTimer) return
  retryTimer = setTimeout(() => {
    retryTimer = undefined
    window.dispatchEvent(new Event(sessionRetryEvent))
  }, retryDelay)
  retryDelay = Math.min(30_000, retryDelay * 2)
}
function fresh(snapshot: Snapshot | undefined, minimum: number) {
  if (!snapshot || snapshot.status !== 200) return false
  return snapshot.body.user
    ? Number(snapshot.body.expiresAt) >
        Date.now() + minimum + sessionRefreshMarginMs
    : Date.now() - snapshot.readAt < 1000
}
async function profile(minimum = 30_000): Promise<Snapshot> {
  if (fresh(cached, minimum)) return cached!
  if (pending) {
    const previous = await pending
    if (previous.status !== 200) return previous
    if (fresh(cached, minimum)) return cached!
  }
  const task = locked(async () => {
    if (fresh(cached, minimum)) return cached!
    const generation = logoutGeneration
    try {
      const response = await fetch(
        `/api/auth/session?minimumLifetimeMs=${minimum}`,
        { cache: 'no-store', signal: AbortSignal.timeout(20_000) },
      )
      const body = (await response.json()) as Profile
      const next = { body, status: response.status, readAt: Date.now() }
      if (response.ok && generation === logoutGeneration) {
        cached = next
        setAccount(body.user ?? null)
        retryDelay = 2000
        if (retryTimer) {
          clearTimeout(retryTimer)
          retryTimer = undefined
        }
      } else if (!response.ok) retryLater()
      return next
    } catch {
      retryLater()
      return {
        body: {
          user: cached?.body.user,
          retryable: true,
          detail:
            'Commons is temporarily unavailable. Your login has been kept.',
        },
        status: 503,
        readAt: Date.now(),
      }
    }
  })
  pending = task
  try {
    return await task
  } finally {
    if (pending === task) pending = undefined
  }
}

/** Serialize refreshes before API fan-out, including across independent Vercel
 * functions and cold deployments. Only profile/expiry metadata lives here;
 * access and refresh credentials remain inside the HttpOnly server cookie. */
export async function sessionFetch(
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response> {
  if (typeof window === 'undefined') return fetch(input, init)
  const url = new URL(
    input instanceof Request ? input.url : String(input),
    window.location.origin,
  )
  if (
    url.origin !== window.location.origin ||
    !url.pathname.startsWith('/api/')
  )
    return fetch(input, init)
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (url.pathname === '/api/auth/logout')
    return locked(async () => {
      const result = await fetch(input, init)
      if (result.ok) {
        endSession()
        if (retryTimer) {
          clearTimeout(retryTimer)
          retryTimer = undefined
        }
        try {
          localStorage.setItem('arcade-session-ended', String(Date.now()))
        } catch {}
      }
      return result
    })
  const minimum = /^\/api\/arcade\/v1\/projects\/[^/]+\/copilot$/.test(
    url.pathname,
  )
    ? copilotCredentialLifetimeMs
    : 30_000
  const snapshot = await profile(minimum).catch(() => {
    retryLater()
    return {
      body: {
        user: cached?.body.user,
        retryable: true,
        detail: 'Your login is reconnecting. Please retry shortly.',
      },
      status: 503,
      readAt: Date.now(),
    }
  })
  if (init?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
  if (url.pathname === '/api/auth/session' || snapshot.status !== 200)
    return Response.json(snapshot.body, {
      status: snapshot.status,
      headers: { 'Cache-Control': 'no-store' },
    })
  return fetch(input, init)
}
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key === 'arcade-session-ended') {
      endSession()
      window.dispatchEvent(new Event(sessionRetryEvent))
    }
  })
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') cached = undefined
  })
}
