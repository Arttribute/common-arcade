import { afterEach, describe, expect, it, vi } from 'vitest'
import { readSession, SessionUnavailable } from './session'
import { GET } from '../app/api/auth/session/route'
vi.mock('./session', async (original) => ({
  ...(await original<typeof import('./session')>()),
  readSession: vi.fn(),
}))
afterEach(() => vi.clearAllMocks())
describe('identity session status', () => {
  it('preserves a valid cookie and identity during a temporary renewal failure', async () => {
    vi.mocked(readSession).mockRejectedValue(
      new SessionUnavailable({ id: 'owner', name: 'Creator' }),
    )
    const response = await GET(
      new Request('https://arcade.test/api/auth/session'),
    )
    expect(response.status).toBe(503)
    expect(response.headers.get('set-cookie')).toBeNull()
    expect(await response.json()).toMatchObject({
      user: { id: 'owner', name: 'Creator' },
      retryable: true,
    })
  })
  it('clears the cookie only when the grant has ended', async () => {
    vi.mocked(readSession).mockResolvedValue(null)
    const response = await GET(
      new Request('https://arcade.test/api/auth/session'),
    )
    expect(await response.json()).toEqual({ user: null })
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0')
  })
})
