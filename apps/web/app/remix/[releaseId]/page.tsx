import Link from 'next/link'
import { notFound } from 'next/navigation'
import type { StudioRelease } from '@common-arcade/studio'
import { RemixButton } from '../../components/remix-button'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Remix a game · Common Arcade' }

export default async function RemixPage({
  params,
}: {
  params: Promise<{ releaseId: string }>
}) {
  const { releaseId } = await params
  const api = process.env.ARCADE_API_URL ?? 'http://localhost:4100'
  const response = await fetch(
    `${api}/v1/studio/releases/${encodeURIComponent(releaseId)}`,
    { cache: 'no-store' },
  )
  if (response.status === 404) notFound()
  if (!response.ok)
    throw new Error('Could not load this game. Please try again.')
  const release = (await response.json()) as StudioRelease
  const allowed = release.distribution?.remixing === 'allowed'
  return (
    <main className="arcade" id="main">
      <section className="page-intro">
        <p className="eyebrow">Make it your own</p>
        <h1>{release.document.title}</h1>
        <p>{release.document.description}</p>
        <p>
          {allowed
            ? 'Start with an editable copy, including the game’s artwork and sound. The original stays unchanged and credited.'
            : 'The creator has not enabled remixes for this release.'}
        </p>
        {allowed && <RemixButton releaseId={releaseId} />}
        <p>
          <Link
            href={`/games/${encodeURIComponent(release.manifest.metadata.id)}`}
          >
            View original game
          </Link>
        </p>
      </section>
    </main>
  )
}
