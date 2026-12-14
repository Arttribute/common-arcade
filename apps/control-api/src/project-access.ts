import type { StudioProject } from '@common-arcade/protocol'
import { IdentityError } from './identity.js'
import type { DocumentStore, StoredDocument } from './store.js'

export type ProjectPermission = 'view' | 'test' | 'comment' | 'edit'
type ProjectAccessFields = Pick<
  StudioProject,
  'id' | 'ownerId' | 'collaborators'
>
export type ProjectRecord<T = StudioProject> = StoredDocument & { project: T }

type MembershipRecord = StoredDocument & {
  projectId: string
  ownerId: string
  actorId: string
  permissions: ProjectPermission[]
  active: boolean
}

export function grants(
  project: ProjectAccessFields,
  actorId: string,
  required: ProjectPermission,
): boolean {
  if (project.ownerId === actorId) return true
  const member = project.collaborators?.find(
    (candidate) => candidate.actorId === actorId,
  )
  if (!member) return false
  if (required === 'view') return member.permissions.length > 0
  return member.permissions.includes(required)
}

export async function projectAccess(
  store: DocumentStore,
  actorId: string,
  projectId: string,
  required: ProjectPermission,
): Promise<ProjectRecord> {
  const owned = await store.get<ProjectRecord>(`owner:${actorId}`, projectId)
  if (owned && grants(owned.project, actorId, required)) return owned
  const membership = await store.get<MembershipRecord>(
    `project-memberships:${actorId}`,
    projectId,
  )
  if (!membership?.active)
    throw new IdentityError(403, 'Project is unavailable to this account.')
  const record = await store.get<ProjectRecord>(
    `owner:${membership.ownerId}`,
    projectId,
  )
  if (!record || !grants(record.project, actorId, required))
    throw new IdentityError(403, 'Project is unavailable to this account.')
  return record
}

export async function syncProjectMemberships(
  store: DocumentStore,
  before: StudioProject['collaborators'],
  project: StudioProject,
): Promise<void> {
  const actors = new Set([
    ...(before ?? []).map((member) => member.actorId),
    ...(project.collaborators ?? []).map((member) => member.actorId),
  ])
  for (const actorId of actors) {
    const current = await store.get<MembershipRecord>(
      `project-memberships:${actorId}`,
      project.id,
    )
    const permissions =
      project.collaborators?.find((member) => member.actorId === actorId)
        ?.permissions ?? []
    await store.put(
      `project-memberships:${actorId}`,
      project.id,
      {
        version: (current?.version ?? 0) + 1,
        projectId: project.id,
        ownerId: project.ownerId,
        actorId,
        permissions,
        active: permissions.length > 0,
      },
      current?.version,
    )
  }
}

export async function accessibleProjects<
  T extends ProjectAccessFields = StudioProject,
>(
  store: DocumentStore,
  actorId: string,
  fields?: readonly string[],
): Promise<T[]> {
  const [owned, memberships] = await Promise.all([
    store.list<ProjectRecord<T>>(`owner:${actorId}`, 'prj_', fields),
    store.list<MembershipRecord>(`project-memberships:${actorId}`),
  ])
  const ownedIds = new Set(owned.map(({ project }) => project.id))
  const shared = await Promise.all(
    memberships
      .filter(({ active, projectId }) => active && !ownedIds.has(projectId))
      .map(async ({ ownerId, projectId }) => {
        const record = await store
          .get<ProjectRecord<T>>(`owner:${ownerId}`, projectId, fields)
          .catch(() => undefined)
        if (record && grants(record.project, actorId, 'view'))
          return record.project
      }),
  )
  return [
    ...owned.map(({ project }) => project),
    ...shared.filter((project) => project !== undefined),
  ]
}
