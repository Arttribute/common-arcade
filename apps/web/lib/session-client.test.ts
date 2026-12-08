// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  let queue = Promise.resolve<unknown>(undefined)
  vi.stubGlobal('navigator', {
    locks: {
      request: (_name: string, work: () => Promise<unknown>) => {
        const result = queue.then(work)
        queue = result.catch(() => undefined)
        return result
      },
    },
  })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const identity = () => ({
  user: { id: 'creator', name: 'Creator' },
  expiresAt: Date.now() + 3600_000,
})
describe('browser session coordination', () => {
  it('coalesces parallel requests before forwarding each mutation exactly once', async () => {
    const fetcher = vi.fn(async (input: unknown) =>
      String(input).includes('/api/auth/session')
        ? Response.json(identity())
        : Response.json({ ok: true }),
    )
    vi.stubGlobal('fetch', fetcher)
    const { sessionFetch } = await import('./session-client')
    await Promise.all([
      sessionFetch('/api/files/upload', { method: 'POST' }),
      sessionFetch('/api/arcade/v1/projects/p/copilot', { method: 'POST' }),
    ])
    expect(
      fetcher.mock.calls.filter(([url]) =>
        String(url).includes('/api/auth/session'),
      ),
    ).toHaveLength(1)
    expect(
      fetcher.mock.calls.filter(
        ([url]) => !String(url).includes('/api/auth/session'),
      ),
    ).toHaveLength(2)
  })
  it('serializes renewal across independently loaded tab modules', async () => {
    let refreshes = 0,
      rotated = false,
      active = 0,
      maximum = 0
    const fetcher = vi.fn(async (input: unknown) => {
      if (!String(input).includes('/api/auth/session'))
        return Response.json({ ok: true })
      active++
      maximum = Math.max(maximum, active)
      if (!rotated) {
        refreshes++
        await new Promise((resolve) => setTimeout(resolve, 5))
        rotated = true
      }
      active--
      return Response.json(identity())
    })
    vi.stubGlobal('fetch', fetcher)
    const first = await import('./session-client')
    vi.resetModules()
    const second = await import('./session-client')
    await Promise.all([
      first.sessionFetch('/api/files/upload', { method: 'POST' }),
      second.sessionFetch('/api/files/upload', { method: 'POST' }),
    ])
    expect(maximum).toBe(1)
    expect(refreshes).toBe(1)
    expect(localStorage.length).toBe(0)
  })
  it('blocks protected operations during a temporary outage without manufacturing a sign-out', async () => {
    vi.useFakeTimers()
    const fetcher = vi.fn(async () =>
      Response.json(
        { user: identity().user, retryable: true },
        { status: 503 },
      ),
    )
    vi.stubGlobal('fetch', fetcher)
    const { sessionFetch } = await import('./session-client')
    const results = await Promise.all([
      sessionFetch('/api/files/upload', { method: 'POST' }),
      sessionFetch('/api/auth/session'),
    ])
    expect(results.map((r) => r.status)).toEqual([503, 503])
    expect(fetcher).toHaveBeenCalledOnce()
    expect(await results[1]!.json()).toMatchObject({
      user: { id: 'creator' },
      retryable: true,
    })
  })
  it('queues explicit logout after renewal and clears its cached identity', async () => {
    let signedOut = false
    const paths: string[] = []
    const fetcher = vi.fn(async (input: unknown) => {
      const path = String(input)
      paths.push(path)
      if (path.includes('/api/auth/logout')) {
        signedOut = true
        return Response.json({ signedOut: true })
      }
      if (path.includes('/api/auth/session'))
        return Response.json(signedOut ? { user: null } : identity())
      return Response.json({ ok: true })
    })
    vi.stubGlobal('fetch', fetcher)
    const { sessionFetch } = await import('./session-client')
    await Promise.all([
      sessionFetch('/api/auth/session'),
      sessionFetch('/api/auth/logout', { method: 'POST' }),
    ])
    expect(paths[0]).toContain('/api/auth/session')
    expect(paths[1]).toBe('/api/auth/logout')
    expect(await (await sessionFetch('/api/auth/session')).json()).toEqual({
      user: null,
    })
  })
})
