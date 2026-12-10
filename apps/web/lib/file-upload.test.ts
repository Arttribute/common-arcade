// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadCommonsFile, MAX_FILE_UPLOAD_BYTES } from './file-upload'
vi.mock('./session-client', () => ({
  sessionFetch: (...args: Parameters<typeof fetch>) => fetch(...args),
}))
afterEach(() => vi.unstubAllGlobals())

describe('25 MB direct uploads', () => {
  it('sends only metadata through the web function and bytes directly without credentials', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          data: {
            url: 'https://api.example/v1/files/upload-direct?ticket=one-use',
          },
        }),
      )
      .mockResolvedValueOnce(Response.json({ data: [{ fileId: 'uploaded' }] }))
    vi.stubGlobal('fetch', fetcher)
    const file = new File(['bytes'], 'art.png', { type: 'image/png' })
    Object.defineProperty(file, 'size', { value: MAX_FILE_UPLOAD_BYTES })
    expect(await uploadCommonsFile(file, { agentId: 'copilot' })).toEqual({
      fileId: 'uploaded',
    })
    expect(fetcher.mock.calls[0]![0]).toBe('/api/files/upload-ticket')
    expect(JSON.parse(fetcher.mock.calls[0]![1].body)).toEqual({
      name: 'art.png',
      mimeType: 'image/png',
      size: MAX_FILE_UPLOAD_BYTES,
      agentId: 'copilot',
    })
    const direct = fetcher.mock.calls[1]![1]
    expect(direct.body).toBeInstanceOf(FormData)
    expect(direct.body.get('files')).toBe(file)
    expect(direct.credentials).toBe('omit')
    expect(direct.referrerPolicy).toBe('no-referrer')
    expect(direct.headers).toBeUndefined()
    expect(direct.redirect).toBe('error')
  })
  it.each([0, MAX_FILE_UPLOAD_BYTES + 1])(
    'rejects %s bytes before issuing a ticket',
    async (size) => {
      const fetcher = vi.fn()
      vi.stubGlobal('fetch', fetcher)
      const file = new File(['x'], 'art.png')
      Object.defineProperty(file, 'size', { value: size })
      await expect(uploadCommonsFile(file)).rejects.toThrow('25 MB')
      expect(fetcher).not.toHaveBeenCalled()
    },
  )
  it('reports a failed direct upload without retrying a used ticket', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ data: { url: 'https://api.example/upload' } }),
      )
      .mockResolvedValueOnce(
        Response.json({ message: 'Storage unavailable' }, { status: 503 }),
      )
    vi.stubGlobal('fetch', fetcher)
    await expect(uploadCommonsFile(new File(['x'], 'art.png'))).rejects.toThrow(
      'Storage unavailable',
    )
    expect(fetcher).toHaveBeenCalledTimes(2)
  })
})
