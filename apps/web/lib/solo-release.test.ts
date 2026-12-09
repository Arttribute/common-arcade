import { describe, expect, it, vi } from 'vitest'
import type { GameDocument, StudioRelease } from '@common-arcade/studio'
import { supportsSoloPlay } from './solo-play'
import { loadSoloRelease } from './solo-release'

const document: GameDocument = {
  kind: 'browser',
  title: 'Sky Hop',
  description: 'Fly through the gates.',
  entryFile: 'index.html',
  files: [{ path: 'index.html', content: '<button>Start</button>' }],
  play: {
    mode: 'realtime',
    seats: { min: 1, max: 1, default: 1 },
    maxDecisionsPerSecond: 10,
  },
}
const release = {
  id: 'rel_sky',
  document,
  manifest: { metadata: { id: 'gam_sky' } },
} as StudioRelease
const json = (value: unknown) =>
  new Response(JSON.stringify(value), { status: 200 })

describe('published solo play', () => {
  it('recognizes one-player games independently of their simulation tempo or server module', () => {
    expect(supportsSoloPlay(document)).toBe(true)
    if (document.kind !== 'browser') throw new Error('Browser fixture required')
    expect(
      supportsSoloPlay({
        ...document,
        play: { ...document.play!, mode: 'turn-based' as const },
      }),
    ).toBe(true)
    expect(
      supportsSoloPlay({
        ...document,
        play: { ...document.play!, seats: { min: 1, max: 2, default: 1 } },
      }),
    ).toBe(false)
    expect(supportsSoloPlay({ ...document, play: undefined })).toBe(false)
    expect(
      supportsSoloPlay({
        ...document,
        play: {
          ...document.play!,
          roles: [{ id: 'player', title: 'Player', count: 2 }],
        },
      }),
    ).toBe(false)
  })
  it('loads a pinned public release anonymously and rechecks publication without caching', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(release))
      .mockResolvedValueOnce(json({ releases: [{ id: release.id }] }))
    expect(
      await loadSoloRelease('rel_sky', 'https://arcade.test', fetcher),
    ).toEqual(release)
    expect(fetcher.mock.calls).toEqual([
      ['https://arcade.test/v1/studio/releases/rel_sky', { cache: 'no-store' }],
      ['https://arcade.test/v1/games/gam_sky/releases', { cache: 'no-store' }],
    ])
  })
  it('prevents new solo plays after unpublishing while immutable content remains', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(release))
      .mockResolvedValueOnce(json({ releases: [] }))
    expect(
      await loadSoloRelease('rel_sky', 'https://arcade.test', fetcher),
    ).toBeUndefined()
  })
  it('rejects multiplayer releases and unknown release IDs', async () => {
    if (document.kind !== 'browser') throw new Error('Browser fixture required')
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(
      json({
        ...release,
        document: {
          ...document,
          play: { ...document.play, seats: { min: 2, max: 2, default: 2 } },
        },
      }),
    )
    expect(
      await loadSoloRelease('rel_sky', 'https://arcade.test', fetcher),
    ).toBeUndefined()
    expect(fetcher).toHaveBeenCalledOnce()
    expect(
      await loadSoloRelease(
        'missing',
        'https://arcade.test',
        vi
          .fn<typeof fetch>()
          .mockResolvedValue(new Response(null, { status: 404 })),
      ),
    ).toBeUndefined()
  })
  it('does not turn a backend failure into permission to play', async () => {
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(release))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
    await expect(
      loadSoloRelease('rel_sky', 'https://arcade.test', fetcher),
    ).rejects.toThrow('availability')
  })
})
