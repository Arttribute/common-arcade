import { type StudioRelease } from '@common-arcade/studio'
import { supportsSoloPlay } from './solo-play'

/** Public immutable content is playable only while its game is published. */
export async function loadSoloRelease(
  releaseId: string,
  api = process.env.ARCADE_API_URL ?? 'http://localhost:4100',
  fetcher: typeof fetch = fetch,
): Promise<StudioRelease | undefined> {
  const response = await fetcher(
    `${api}/v1/studio/releases/${encodeURIComponent(releaseId)}`,
    { cache: 'no-store' },
  )
  if (response.status === 404) return undefined
  if (!response.ok)
    throw new Error('Could not load this game. Try again shortly.')
  const release = (await response.json()) as StudioRelease
  if (release.id !== releaseId || !supportsSoloPlay(release.document))
    return undefined
  const available = await fetcher(
    `${api}/v1/games/${encodeURIComponent(release.manifest.metadata.id)}/releases`,
    { cache: 'no-store' },
  )
  if (available.status === 404) return undefined
  if (!available.ok) throw new Error('Could not check game availability.')
  const listing = (await available.json()) as { releases: { id: string }[] }
  return listing.releases.some((entry) => entry.id === releaseId)
    ? release
    : undefined
}
