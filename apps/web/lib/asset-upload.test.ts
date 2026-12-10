// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { uploadGameAssets } from './asset-upload'
vi.mock('./session-client', () => ({
  sessionFetch: (...args: Parameters<typeof fetch>) => fetch(...args),
}))
afterEach(() => vi.unstubAllGlobals())
const response = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status })
describe('direct project uploads', () => {
  it('saves uploads immediately, assigns sound roles and never runs Copilot', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(
        response({ data: { url: 'https://files.example/pip' } }),
      )
      .mockResolvedValueOnce(response({ data: [{ fileId: 'pip' }] }))
      .mockResolvedValueOnce(response({ id: 'pip-asset' }))
      .mockResolvedValueOnce(
        response({ data: { url: 'https://files.example/song' } }),
      )
      .mockResolvedValueOnce(response({ data: [{ fileId: 'song' }] }))
      .mockResolvedValueOnce(response({ id: 'song-asset' }))
    vi.stubGlobal('fetch', fetcher)
    const added = vi.fn()
    await uploadGameAssets(
      'project',
      [new File(['png'], 'Pip.png'), new File(['ogg'], 'Theme.ogg')],
      added,
    )
    expect(fetcher.mock.calls.map(([path]) => path)).toEqual([
      '/api/files/upload-ticket',
      'https://files.example/pip',
      '/api/arcade/v1/projects/project/assets',
      '/api/files/upload-ticket',
      'https://files.example/song',
      '/api/arcade/v1/projects/project/assets',
    ])
    expect(JSON.parse(fetcher.mock.calls[2]![1].body)).toEqual({
      fileId: 'pip',
      role: 'other',
    })
    expect(JSON.parse(fetcher.mock.calls[5]![1].body)).toEqual({
      fileId: 'song',
      role: 'sound',
    })
    expect(added.mock.calls).toEqual([
      [{ id: 'pip-asset' }],
      [{ id: 'song-asset' }],
    ])
  })
  it('rejects oversized or unsupported files before uploading', async () => {
    const fetcher = vi.fn()
    vi.stubGlobal('fetch', fetcher)
    const large = new File(['x'], 'Large.png')
    Object.defineProperty(large, 'size', { value: 25 * 1024 * 1024 + 1 })
    await expect(
      uploadGameAssets(
        'project',
        [large, new File(['svg'], 'script.svg')],
        vi.fn(),
      ),
    ).rejects.toThrow(/25 MB[\s\S]*PNG/)
    expect(fetcher).not.toHaveBeenCalled()
  })
  it('keeps successful files when another file fails and reports that failure', async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response({ detail: 'Storage unavailable' }, 503))
      .mockResolvedValueOnce(
        response({ data: { url: 'https://files.example/ok' } }),
      )
      .mockResolvedValueOnce(response({ data: [{ fileId: 'ok' }] }))
      .mockResolvedValueOnce(response({ id: 'saved' }))
    vi.stubGlobal('fetch', fetcher)
    const added = vi.fn()
    await expect(
      uploadGameAssets(
        'project',
        [new File(['x'], 'Fail.png'), new File(['x'], 'Ok.png')],
        added,
      ),
    ).rejects.toThrow('Fail.png: Storage unavailable')
    expect(added).toHaveBeenCalledWith({ id: 'saved' })
  })
})
