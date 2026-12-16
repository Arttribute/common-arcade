import type { StudioRelease } from '@common-arcade/studio'
import type { DocumentStore, StoredDocument } from './store.js'

/** Availability is mutable; immutable release payloads and pinned games remain intact. */
export type GamePublicationRecord = StoredDocument & {
  projectId: string
  isPublished: boolean
  updatedAt: string
}
export type ReleaseRecord = StoredDocument & { release: StudioRelease }

export async function publicationRecord(
  store: DocumentStore,
  projectId: string,
) {
  return store.get<GamePublicationRecord>('game-publications', projectId)
}

export async function setPublication(
  store: DocumentStore,
  projectId: string,
  isPublished: boolean,
  previous: GamePublicationRecord | undefined,
) {
  if (previous?.isPublished === isPublished) return previous
  const next: GamePublicationRecord = {
    version: (previous?.version ?? 0) + 1,
    projectId,
    isPublished,
    updatedAt: new Date().toISOString(),
  }
  await store.put('game-publications', projectId, next, previous?.version)
  return next
}

type CatalogRelease = StoredDocument & {
  release: Pick<
    StudioRelease,
    'projectId' | 'id' | 'revision' | 'manifest' | 'publishedAt'
  >
}

export async function publishedReleases(store: DocumentStore, gameId?: string) {
  // Studio release keys use rel_<project hex>_<revision>_<digest>. A single
  // game page needs only this game's manifests and its current availability.
  const key = gameId?.match(/^gam_([a-f0-9]{32})$/)?.[1]
  const projectId = key && `prj_${key}`
  const [releases, availability] = await Promise.all([
    store.list<CatalogRelease>('releases', key ? `rel_${key}_` : '', [
      'release.projectId',
      'release.id',
      'release.revision',
      'release.manifest',
      'release.publishedAt',
    ]),
    projectId
      ? publicationRecord(store, projectId).then((record) =>
          record ? [record] : [],
        )
      : store.list<GamePublicationRecord>('game-publications'),
  ])
  const unpublished = new Set(
    availability
      .filter((record) => !record.isPublished)
      .map((record) => record.projectId),
  )
  // Pre-existing releases have no availability record and stay published.
  // DynamoDB orders release IDs lexically (revision 11 precedes revision 8).
  // All public readers use the last release per game, so order by revision.
  const byProject = new Map<string, CatalogRelease[]>()
  for (const record of releases) {
    if (projectId && record.release.projectId !== projectId) continue
    if (gameId && record.release.manifest.metadata.id !== gameId) continue
    if (unpublished.has(record.release.projectId)) continue
    const group = byProject.get(record.release.projectId) ?? []
    group.push(record)
    byProject.set(record.release.projectId, group)
  }
  return [...byProject.values()].flatMap((group) =>
    group.sort(
      (a, b) =>
        a.release.revision - b.release.revision ||
        a.release.id.localeCompare(b.release.id),
    ),
  )
}

export async function releaseIsPublished(
  store: DocumentStore,
  releaseId: string,
) {
  if (releaseId === 'rel_tictactoe1') return true
  const record = await store.get<ReleaseRecord>('releases', releaseId)
  return Boolean(
    record &&
    (await publicationRecord(store, record.release.projectId))?.isPublished !==
      false,
  )
}
