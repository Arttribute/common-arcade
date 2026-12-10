import type { Metadata } from 'next'
import { cache } from 'react'
import { notFound } from 'next/navigation'
import { compilePresentation } from '@common-arcade/studio'
import { loadSoloRelease } from '../../../../lib/solo-release'
import { SoloPlayer } from '../../../components/solo-player'

export const dynamic = 'force-dynamic'
const releaseFor = cache(loadSoloRelease)
type Props = { params: Promise<{ releaseId: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { releaseId } = await params
  const release = await releaseFor(releaseId)
  if (!release) return { title: 'Game unavailable' }
  const { title, description, thumbnail } = release.document
  return {
    title: `${title} · Play solo`,
    description,
    openGraph: {
      title,
      description,
      ...(thumbnail?.startsWith('https://') ? { images: [thumbnail] } : {}),
    },
  }
}

export default async function SoloGamePage({ params }: Props) {
  const { releaseId } = await params
  const release = await releaseFor(releaseId)
  if (!release) notFound()
  return (
    <main id="main">
      <SoloPlayer
        title={release.document.title}
        gameId={release.manifest.metadata.id}
        remixReleaseId={
          release.distribution?.remixing === 'allowed' ? release.id : undefined
        }
        html={compilePresentation(release.document, undefined, true, {
          managedPreview: true,
        })}
      />
    </main>
  )
}
