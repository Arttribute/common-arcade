import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'
import { POST } from './route'
import { readSession } from '../../../../lib/session'
vi.mock('../../../../lib/session', () => ({ readSession: vi.fn() }))
const session = { id: 'owner', accessToken: 'private-test-token' }
const request = (body: unknown, origin = 'https://arcade.example') =>
  new NextRequest('https://arcade.example/api/files/upload-ticket', {
    method: 'POST',
    headers: { Origin: origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
beforeEach(() => {
  vi.mocked(readSession).mockResolvedValue(session as any)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.clearAllMocks()
})
describe('upload ticket boundary', () => {
  it('binds tickets to the signed-in owner and trusted Commons endpoint', async () => {
    vi.stubEnv('AGENT_COMMONS_API_URL', 'https://commons.example')
    const fetcher = vi
      .fn()
      .mockResolvedValue(Response.json({ data: { ticket: 'one-use' } }))
    vi.stubGlobal('fetch', fetcher)
    const result = await POST(
      request({
        name: 'art.png',
        size: 25 * 1024 * 1024,
        mimeType: 'image/png',
        ownerId: 'spoofed',
        url: 'https://attacker.example',
      }),
    )
    expect(await result.json()).toEqual({
      data: {
        url: 'https://commons.example/v1/files/upload-direct?ticket=one-use',
      },
    })
    const call = fetcher.mock.calls[0]!
    expect(call[1].headers['x-owner-id']).toBe('owner')
    expect(call[1].headers.Authorization).toBe('Bearer private-test-token')
    expect(JSON.parse(call[1].body)).toEqual({
      name: 'art.png',
      size: 25 * 1024 * 1024,
      mimeType: 'image/png',
    })
    expect(result.headers.get('cache-control')).toBe('no-store')
  })
  it.each([
    null,
    { name: 'big.png', size: 25 * 1024 * 1024 + 1 },
    { name: 'x', size: 0 },
  ])('rejects invalid or oversized metadata', async (body) => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    expect((await POST(request(body))).status).toBe(400)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('rejects cross-origin and signed-out requests before contacting Commons', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    expect((await POST(request({}, 'https://attacker.example'))).status).toBe(
      403,
    )
    vi.mocked(readSession).mockResolvedValue(null)
    expect((await POST(request({}))).status).toBe(401)
    expect(fetcher).not.toHaveBeenCalled()
  })
})
