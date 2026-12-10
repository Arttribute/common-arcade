import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createGameAssets,
  gameAssetMime,
  type AssetBlobs,
} from './game-assets.js'
import { MemoryDocumentStore } from './store.js'
import type { Principal } from './identity.js'

const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==',
  'base64',
)
const creator: Principal = {
  id: 'creator',
  provider: 'commons',
  token: 'private',
  scopes: ['projects:write', 'projects:read'],
}
afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.useRealTimers()
})
async function setup() {
  const store = new MemoryDocumentStore()
  await store.put('owner:creator', 'prj_one', {
    version: 1,
    project: {
      id: 'prj_one',
      ownerId: 'creator',
      collaborators: [{ actorId: 'viewer', permissions: ['test'] }],
    },
  })
  await store.put('owner:creator', 'prj_two', {
    version: 1,
    project: { id: 'prj_two', ownerId: 'creator' },
  })
  const bytes = new Map<string, Uint8Array>()
  const blobs: AssetBlobs = {
    put: vi.fn(async (key, b) => {
      bytes.set(key, b)
    }),
    get: vi.fn(async (key) => bytes.get(key)!),
  }
  const request = vi.fn(
    async (_p: Principal, path: string, _body?: unknown): Promise<any> => {
      if (path.endsWith('/download'))
        return {
          url: 'https://library.example/owned-file',
          name: 'My character.png',
        }
      if (path === '/v1/canvas/quote')
        return { estimatedCostUsd: 0.06, estimatedCredits: 1 }
      if (path === '/v1/canvas/generations')
        return {
          jobId: 'media_one',
          status: 'completed',
          outputItemId: 'file_generated',
        }
      throw new Error('Unexpected path ' + path)
    },
  )
  const fetch = vi.fn(
    async () => new Response(png, { headers: { 'content-type': 'image/png' } }),
  )
  vi.stubGlobal('fetch', fetch)
  return {
    store,
    blobs,
    request,
    fetch,
    assets: createGameAssets(store, request, blobs),
  }
}
describe('durable game assets', () => {
  it('imports a full 25 MB original and rejects a larger streamed body', async () => {
    const { assets, fetch, blobs } = await setup()
    const bytes = Buffer.alloc(25 * 1024 * 1024)
    png.copy(bytes)
    fetch.mockResolvedValueOnce(new Response(bytes))
    const asset = await assets.importFile(
      creator,
      'prj_one',
      'large',
      'background',
    )
    expect(asset.sizeBytes).toBe(bytes.length)
    expect(
      Buffer.from((await assets.content(asset.id)).bytes!).equals(bytes),
    ).toBe(true)
    fetch.mockResolvedValueOnce(
      new Response(Buffer.concat([bytes, Buffer.from('x')])),
    )
    await expect(
      assets.importFile(creator, 'prj_one', 'oversized-stream', 'background'),
    ).rejects.toThrow('25 MB')
    expect(blobs.put).toHaveBeenCalledTimes(1)
  })
  it('copies only published asset references, including detached originals, without duplicating bytes', async () => {
    const { assets, blobs, fetch } = await setup()
    const published = await assets.importFile(
      creator,
      'prj_one',
      'published',
      'character',
    )
    const extra = Buffer.concat([png, Buffer.from('different bytes')])
    fetch.mockResolvedValueOnce(new Response(extra))
    await assets.importFile(creator, 'prj_one', 'unpublished', 'background')
    await assets.detach(creator, 'prj_one', published.id)
    await assets.copyPublished(creator, 'prj_two', 'prj_one', {
      files: [{ path: 'index.html', content: `<img src="${published.url}">` }],
    })
    expect(await assets.list(creator, 'prj_two')).toEqual([published])
    expect(blobs.put).toHaveBeenCalledTimes(2)
    await assets.detach(creator, 'prj_two', published.id)
    expect((await assets.content(published.id)).bytes).toEqual(png)
  })
  it('imports the owned original once, reuses its bytes across projects and keeps public URLs stable', async () => {
    const { assets, blobs, request } = await setup()
    const a = await assets.importFile(
      creator,
      'prj_one',
      'file_one',
      'character',
    )
    const again = await assets.importFile(
      creator,
      'prj_two',
      'file_one',
      'background',
    )
    expect(again.id).toBe(a.id)
    expect(again.url).toBe(a.url)
    expect(again.role).toBe('background')
    expect(blobs.put).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(2) // Library access is re-authorized on reuse.
    expect((await assets.content(a.id)).bytes).toEqual(png)
    await assets.detach(creator, 'prj_one', a.id)
    expect(await assets.list(creator, 'prj_one')).toEqual([])
    expect((await assets.content(a.id)).bytes).toEqual(png) // Existing releases remain intact.
  })
  it("rejects access to someone else's project before requesting Library bytes", async () => {
    const { assets, request, blobs } = await setup()
    await expect(
      assets.importFile(
        { ...creator, id: 'other' },
        'prj_one',
        'file_one',
        'character',
      ),
    ).rejects.toThrow()
    expect(request).not.toHaveBeenCalled()
    expect(blobs.put).not.toHaveBeenCalled()
  })
  it('does not copy files when Library authorization fails', async () => {
    const { assets, request, fetch, blobs } = await setup()
    request.mockRejectedValueOnce(new Error('No Library access'))
    await expect(
      assets.importFile(creator, 'prj_one', 'someone-elses-file', 'character'),
    ).rejects.toThrow('No Library access')
    expect(fetch).not.toHaveBeenCalled()
    expect(blobs.put).not.toHaveBeenCalled()
  })
  it('requires uploaded game assets to appear in executable presentation source', async () => {
    const { assets } = await setup()
    const a = await assets.importFile(
      creator,
      'prj_one',
      'file_one',
      'character',
    )
    await expect(
      assets.validateUsage(creator, 'prj_one', {
        files: [{ path: 'index.html', content: '<canvas>stock art</canvas>' }],
      }),
    ).rejects.toThrow('Use the uploaded game assets')
    await expect(
      assets.validateUsage(creator, 'prj_one', {
        files: [{ path: 'assets.json', content: a.url }],
      }),
    ).rejects.toThrow()
    await expect(
      assets.validateUsage(creator, 'prj_one', {
        files: [{ path: 'index.html', content: `<img src="${a.url}">` }],
      }),
    ).resolves.toBeUndefined()
  })
  it('rejects executable and oversized uploads without storing a blob', async () => {
    const { assets, fetch, blobs } = await setup()
    fetch.mockResolvedValueOnce(new Response('<svg onload="evil()"></svg>'))
    await expect(
      assets.importFile(creator, 'prj_one', 'svg', 'character'),
    ).rejects.toThrow('Game assets support')
    fetch.mockResolvedValueOnce(
      new Response(png, {
        headers: { 'content-length': String(25 * 1024 * 1024 + 1) },
      }),
    )
    await expect(
      assets.importFile(creator, 'prj_one', 'huge', 'background'),
    ).rejects.toThrow('25 MB')
    expect(blobs.put).not.toHaveBeenCalled()
  })
  it('recognises sound by its bytes and rejects HTML disguised as PNG', () => {
    expect(gameAssetMime(Buffer.from('RIFF0000WAVEdata'))).toBe('audio/wav')
    expect(gameAssetMime(Buffer.from('OggS0000'))).toBe('audio/ogg')
    expect(() =>
      gameAssetMime(Buffer.from('<html>not an image</html>')),
    ).toThrow()
  })
})
describe('image generation costs', () => {
  const context = {
    buildId: 'build_one',
    operationId: 'call_one',
    agentId: 'agent_one',
    sessionId: 'session_one',
  }
  it('uses Sunburst 2.6, medium quality, transparent characters and reuses the exact completed request', async () => {
    const { assets, request } = await setup()
    const first = await assets.generate(
      creator,
      'prj_one',
      { prompt: 'A friendly cloud creature' },
      context,
    )
    expect(
      await assets.generate(
        creator,
        'prj_one',
        { prompt: 'A friendly cloud creature' },
        context,
      ),
    ).toEqual(first)
    const calls = request.mock.calls.filter(
      (c) => c[1] === '/v1/canvas/generations',
    )
    expect(calls).toHaveLength(1)
    expect(calls[0]![2]).toMatchObject({
      modelKey: 'openai:image:gpt-image-2.6-sunburst',
      settings: { quality: 'medium', background: 'transparent' },
    })
  })
  it('enforces the per-build image count and does not pay for a third request', async () => {
    const { assets, request } = await setup()
    await assets.generate(creator, 'prj_one', { prompt: 'Cloud one' }, context)
    await assets.generate(
      creator,
      'prj_one',
      { prompt: 'Cloud two' },
      { ...context, operationId: 'call_two' },
    )
    await expect(
      assets.generate(
        creator,
        'prj_one',
        { prompt: 'Cloud three' },
        { ...context, operationId: 'call_three' },
      ),
    ).rejects.toThrow('Image budget reached')
    expect(
      request.mock.calls.filter((c) => c[1] === '/v1/canvas/generations'),
    ).toHaveLength(2)
  })
  it('checks the cost quote before creating a generation and fails closed for unavailable estimates', async () => {
    const { assets, request } = await setup()
    request.mockResolvedValueOnce({ estimatedCostUsd: 0.26 })
    await expect(
      assets.generate(
        creator,
        'prj_one',
        { prompt: 'Expensive image', quality: 'high' },
        context,
      ),
    ).rejects.toThrow('Image budget reached')
    expect(
      request.mock.calls.some((c) => c[1] === '/v1/canvas/generations'),
    ).toBe(false)
    request.mockResolvedValueOnce({})
    await expect(
      assets.generate(
        creator,
        'prj_one',
        { prompt: 'Unknown price' },
        { ...context, operationId: 'missing' },
      ),
    ).rejects.toThrow('cost estimate')
  })
  it('never repeats a generation POST after an uncertain network result', async () => {
    const { assets, request } = await setup()
    const base = request.getMockImplementation()!
    request.mockImplementation(async (p, path, body) => {
      if (path === '/v1/canvas/generations')
        throw new Error('Connection closed after request')
      return base(p, path, body)
    })
    await expect(
      assets.generate(creator, 'prj_one', { prompt: 'Cloud' }, context),
    ).rejects.toThrow('Connection closed')
    await expect(
      assets.generate(creator, 'prj_one', { prompt: 'Cloud' }, context),
    ).rejects.toThrow('already running or failed')
    expect(
      request.mock.calls.filter((c) => c[1] === '/v1/canvas/generations'),
    ).toHaveLength(1)
  })
})
