import { afterEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { readSession, copilotCredentialLifetimeMs } from './session'
import { GET, POST } from '../app/api/arcade/[...path]/route'

vi.mock('./session', () => ({
  readSession: vi.fn(),
  copilotCredentialLifetimeMs: 660_000,
  cookieOptions: {},
  sessionCookie: 'test',
}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

describe('Copilot proxy authentication', () => {
  const context = {
    params: Promise.resolve({
      path: ['v1', 'projects', 'prj_test', 'copilot'],
    }),
  }
  const request = (authorization?: string) =>
    new NextRequest(
      'https://arcade.example/api/arcade/v1/projects/prj_test/copilot',
      {
        method: 'POST',
        headers: {
          origin: 'https://arcade.example',
          ...(authorization ? { authorization } : {}),
        },
        body: '{}',
      },
    )
  it('forwards the renewed credential when starting a job', async () => {
    vi.mocked(readSession).mockResolvedValue({
      id: 'creator',
      name: 'Creator',
      accessToken: 'renewed',
      expiresAt: Date.now() + 3600_000,
    })
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ jobId: 'job_1' }, { status: 202 }))
    vi.stubGlobal('fetch', fetch)
    expect((await POST(request(), context)).status).toBe(202)
    expect(readSession).toHaveBeenCalledWith(copilotCredentialLifetimeMs)
    expect(fetch.mock.calls[0]![1].headers.get('authorization')).toBe(
      'Bearer renewed',
    )
  })
  it('does not dispatch when session renewal fails', async () => {
    vi.mocked(readSession).mockResolvedValue(null)
    const fetch = vi.fn()
    vi.stubGlobal('fetch', fetch)
    expect((await POST(request(), context)).status).toBe(401)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('preserves explicit caller credentials without using the browser session', async () => {
    const fetch = vi
      .fn()
      .mockResolvedValue(Response.json({ jobId: 'job_1' }, { status: 202 }))
    vi.stubGlobal('fetch', fetch)
    expect((await POST(request('Bearer external'), context)).status).toBe(202)
    expect(readSession).not.toHaveBeenCalled()
    expect(fetch.mock.calls[0]![1].headers.get('authorization')).toBe(
      'Bearer external',
    )
  })
  it('does not erase a browser login when an upstream deployment returns 401', async () => {
    vi.mocked(readSession).mockResolvedValue({
      id: 'creator',
      name: 'Creator',
      accessToken: 'valid',
      expiresAt: Date.now() + 3600_000,
    })
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json({ detail: 'Not ready' }, { status: 401 }),
        ),
    )
    const response = await POST(request(), context)
    expect(response.status).toBe(401)
    expect(response.headers.get('set-cookie')).toBeNull()
  })
})

describe('public game asset delivery', () => {
  it('forwards only the asset redirect so image bytes are delivered by object storage', async () => {
    vi.mocked(readSession).mockResolvedValue(null)
    const fetch = vi.fn().mockResolvedValue(
      new Response(null, {
        status: 302,
        headers: {
          Location: 'https://assets.example/signed-object',
          'Cache-Control': 'public, max-age=300',
        },
      }),
    )
    vi.stubGlobal('fetch', fetch)
    const id = 'ast_' + 'a'.repeat(32)
    const response = await GET(
      new NextRequest(
        'https://arcade.example/api/arcade/v1/studio/assets/' + id + '/content',
        {
          headers: {
            cookie: 'test=ambient-session',
            authorization: 'Bearer ambient',
          },
        },
      ),
      {
        params: Promise.resolve({
          path: ['v1', 'studio', 'assets', id, 'content'],
        }),
      },
    )
    expect(response.status).toBe(302)
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(response.headers.get('Location')).toBe(
      'https://assets.example/signed-object',
    )
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=300')
    expect(fetch.mock.calls[0]![1].redirect).toBe('manual')
    expect(readSession).not.toHaveBeenCalled()
    expect(fetch.mock.calls[0]![1].headers.has('authorization')).toBe(false)
  })
})
