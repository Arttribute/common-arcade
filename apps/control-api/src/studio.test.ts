import { describe, expect, it, vi } from 'vitest'
import { createApp } from './app.js'
import { extractAgentJson } from './studio.js'
import { MemoryDocumentStore } from './store.js'
import {
  emptyBrowserDocument,
  exampleDocument,
  starterDocument as originalStarterDocument,
} from '@common-arcade/studio'

const thumbnail = 'https://example.com/game-cover.webp'
const starterDocument = { ...originalStarterDocument, thumbnail }

describe('hosted Studio boundary', () => {
  const headers = {
    Authorization: 'Bearer local:creator_one',
    'Content-Type': 'application/json',
  }
  const setup = () => {
    const store = new MemoryDocumentStore()
    return {
      store,
      app: createApp({ store, allowLocalAuth: true, logRequests: false }),
    }
  }
  it('rejects local identity tokens in a hosted deployment', async () => {
    const app = createApp({ allowLocalAuth: false, logRequests: false })
    expect((await app.request('/v1/projects', { headers })).status).toBe(401)
  })
  it('returns compact, account-scoped Studio activity with one collection read per partition', async () => {
    const { app, store } = setup()
    const createProject = async (title: string, auth = headers) =>
      (
        await app.request('/v1/projects', {
          method: 'POST',
          headers: auth,
          body: JSON.stringify({
            document: { ...emptyBrowserDocument, thumbnail, title },
          }),
        })
      ).json()

    const older = await createProject('An older game')
    for (let i = 0; i < 8; i++) await createProject(`Game ${i}`)
    const otherHeaders = {
      ...headers,
      Authorization: 'Bearer local:shared_owner',
    }
    const shared = await createProject('Shared game', otherHeaders)
    const grant = (permissions: string[]) =>
      app.request(`/v1/projects/${shared.id}/collaborators`, {
        method: 'PUT',
        headers: otherHeaders,
        body: JSON.stringify({
          collaborators: permissions.length
            ? [{ actorId: 'creator_one', permissions }]
            : [],
        }),
      })
    expect((await grant(['test'])).status).toBe(200)

    await store.put(
      'commons-project-sessions:creator_one',
      `${older.id}:agent:session`,
      {
        version: 1,
        projectId: older.id,
        sessionId: 'conversation',
        agentId: 'agent',
        title: 'Continue building',
        createdAt: '2026-09-03T12:00:00Z',
        updatedAt: '2026-09-05T12:00:00Z',
        messages: [{ text: 'Full conversation content' }],
      },
    )
    await store.put(
      'commons-project-sessions:creator_one',
      `${shared.id}:agent:session`,
      {
        version: 1,
        projectId: shared.id,
        sessionId: 'permitted-only-with-edit',
        agentId: 'agent',
        createdAt: '2026-09-04T12:00:00Z',
      },
    )
    await store.put('browser-runs:creator_one', 'run', {
      version: 1,
      id: 'run',
      projectId: shared.id,
      createdAt: '2026-09-04T12:00:00Z',
      lastEvent: { state: 'Full playtest event' },
    })
    await store.put('browser-runs:shared_owner', 'other-run', {
      version: 1,
      id: 'other-run',
      projectId: shared.id,
      createdAt: '2026-09-05T12:00:00Z',
    })
    const list = vi.spyOn(store, 'list')
    const path = '/v1/studio/overview'
    expect((await app.request(path)).status).toBe(401)
    const response = await app.request(path, { headers })
    expect(response.status).toBe(200)
    expect(response.headers.get('Cache-Control')).toBe('no-store')
    const { projects, recents } = await response.json()
    expect(projects).toHaveLength(10)
    expect(
      projects.find((project: { id: string }) => project.id === older.id),
    ).toEqual({
      id: older.id,
      revision: older.revision,
      updatedAt: older.updatedAt,
      document: {
        title: older.document.title,
        description: older.document.description,
        thumbnail,
      },
    })
    expect(recents).toEqual([
      {
        kind: 'conversation',
        id: 'conversation',
        agentId: 'agent',
        projectId: older.id,
        title: 'Continue building',
        at: '2026-09-05T12:00:00Z',
      },
      {
        kind: 'playtest',
        id: 'run',
        projectId: shared.id,
        title: 'Shared game playtest',
        at: '2026-09-04T12:00:00Z',
      },
    ])
    expect(list.mock.calls.map(([partition]) => partition).sort()).toEqual([
      'browser-runs:creator_one',
      'commons-project-sessions:creator_one',
      'owner:creator_one',
      'project-memberships:creator_one',
    ])
    expect((await grant(['edit'])).status).toBe(200)
    const editing = await (await app.request(path, { headers })).json()
    expect(
      editing.recents.map((recent: { id: string }) => recent.id),
    ).toContain('permitted-only-with-edit')
    expect((await grant([])).status).toBe(200)
    const revoked = await (await app.request(path, { headers })).json()
    expect(revoked.recents).toEqual([recents[0]])
    expect(
      revoked.projects.map((project: { id: string }) => project.id),
    ).not.toContain(shared.id)
  })
  it('persists revisions across application instances and rejects stale saves', async () => {
    const { app, store } = setup()
    const created = await app.request('/v1/projects', {
      method: 'POST',
      headers,
      body: '{}',
    })
    expect(created.status).toBe(201)
    const p = await created.json()
    expect(p.document).toEqual(emptyBrowserDocument)
    const other = createApp({ store, allowLocalAuth: true, logRequests: false })
    expect(
      (await other.request(`/v1/projects/${p.id}`, { headers })).status,
    ).toBe(200)
    const options = {
      method: 'PUT',
      headers: { ...headers, 'If-Match': '1' },
      body: JSON.stringify({ ...starterDocument, title: 'Revised game' }),
    }
    expect((await other.request(`/v1/projects/${p.id}`, options)).status).toBe(
      200,
    )
    expect((await app.request(`/v1/projects/${p.id}`, options)).status).toBe(
      409,
    )
    expect(
      (
        await app.request(`/v1/projects/${p.id}`, {
          headers: { Authorization: 'Bearer local:other_user' },
        })
      ).status,
    ).toBe(403)
  })
  it('requires artwork for a new publication but allows thumbnail-free drafts', async () => {
    const { app } = setup()
    const created = await app.request('/v1/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({ document: originalStarterDocument }),
    })
    expect(created.status).toBe(201)
    const project = await created.json()
    const published = await app.request(`/v1/projects/${project.id}/publish`, {
      method: 'POST',
      headers: { ...headers, 'If-Match': '1' },
      body: '{}',
    })
    expect(published.status).toBe(422)
    expect((await published.json()).code).toBe('THUMBNAIL_REQUIRED')
  })
  it('saves and publishes a full-size game with its required thumbnail', async () => {
    const { app } = setup()
    const sourceBytes = exampleDocument.files.reduce(
      (sum, file) => sum + Buffer.byteLength(file.content),
      0,
    )
    const document = {
      ...exampleDocument,
      files: [
        ...exampleDocument.files,
        { path: 'style.css', content: ' '.repeat(120_000 - sourceBytes) },
      ],
    }
    const created = await app.request('/v1/projects', {
      method: 'POST',
      headers,
      body: JSON.stringify({ document }),
    })
    expect(created.status).toBe(201)
    const project = await created.json()
    const cover = 'data:image/webp;base64,' + 'A'.repeat(89_976)
    const saved = await app.request(`/v1/projects/${project.id}`, {
      method: 'PUT',
      headers: { ...headers, 'If-Match': '1' },
      body: JSON.stringify({ ...document, thumbnail: cover }),
    })
    expect(saved.status).toBe(200)
    const revision = await saved.json()
    expect(revision.digest).not.toBe(project.digest)
    const published = await app.request(`/v1/projects/${project.id}/publish`, {
      method: 'POST',
      headers: { ...headers, 'If-Match': String(revision.revision) },
      body: '{}',
    })
    expect(published.status).toBe(201)
    const release = await published.json()
    expect(release.digest).toBe(revision.digest)
    expect(release.document.files).toEqual(document.files)
    expect(release.manifest.metadata.thumbnail).toBe(cover)
  })
  it('publishes an immutable game discoverable to unauthenticated clients', async () => {
    const { app } = setup()
    const p = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: starterDocument }),
      })
    ).json()
    const publish = () =>
      app.request(`/v1/projects/${p.id}/publish`, {
        method: 'POST',
        headers: { ...headers, 'If-Match': '1' },
        body: '{}',
      })
    const response = await publish()
    expect(response.status).toBe(201)
    const release = await response.json()
    expect(release.manifest.metadata.thumbnail).toBe(thumbnail)
    expect((await (await publish()).json()).id).toBe(release.id)
    const catalog = await (await app.request('/v1/games')).json()
    expect(
      catalog.games.some(
        (g: { metadata: { title: string } }) =>
          g.metadata.title === p.document.title,
      ),
    ).toBe(true)
    expect(
      (
        await app.request(`/v1/studio/releases/${release.id}/preview`)
      ).headers.get('content-security-policy'),
    ).toContain('sandbox allow-scripts')
  })
  it('does not publish preview-only projects into the game catalog', async () => {
    const { app } = setup()
    const project = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: emptyBrowserDocument }),
      })
    ).json()

    const response = await app.request(`/v1/projects/${project.id}/publish`, {
      method: 'POST',
      headers: { ...headers, 'If-Match': '1' },
      body: '{}',
    })

    expect(response.status).toBe(409)
    expect(await response.json()).toMatchObject({
      code: 'GAME_NOT_LIVE_READY',
      title: 'Game is not live-ready',
    })
    const catalog = await (await app.request('/v1/games')).json()
    expect(
      catalog.games.some(
        (game: { metadata: { title: string } }) =>
          game.metadata.title === project.document.title,
      ),
    ).toBe(false)
  })
  it('forks a published release into an isolated project owned by the caller', async () => {
    const { app } = setup()
    const original = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          document: {
            ...starterDocument,
            distribution: {
              license: 'cc-by-4.0',
              remixing: 'allowed',
              attributionRequired: true,
              commercialUse: true,
              revenueShareBps: 500,
            },
          },
        }),
      })
    ).json()
    const release = await (
      await app.request(`/v1/projects/${original.id}/publish`, {
        method: 'POST',
        headers: { ...headers, 'If-Match': '1' },
        body: '{}',
      })
    ).json()
    const fork = await app.request(`/v1/studio/releases/${release.id}/fork`, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer local:challenger',
        'Content-Type': 'application/json',
      },
      body: '{}',
    })
    expect(fork.status).toBe(201)
    expect(await fork.json()).toMatchObject({
      ownerId: 'challenger',
      revision: 1,
      document: original.document,
      annotations: [],
      forkedFrom: {
        releaseId: release.id,
        digest: release.digest,
        originalCreatorId: 'creator_one',
      },
    })
  })
  it('makes a separate owner copy when requested and preserves legacy open-in-Studio behaviour', async () => {
    const { app } = setup()
    const original = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: starterDocument }),
      })
    ).json()
    const release = await (
      await app.request(`/v1/projects/${original.id}/publish`, {
        method: 'POST',
        headers: { ...headers, 'If-Match': '1' },
        body: '{}',
      })
    ).json()
    const legacy = await (
      await app.request(`/v1/studio/releases/${release.id}/fork`, {
        method: 'POST',
        headers,
        body: '{}',
      })
    ).json()
    expect(legacy.id).toBe(original.id)
    const copied = await app.request(`/v1/studio/releases/${release.id}/fork`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ copy: true }),
    })
    expect(copied.status).toBe(201)
    const remix = await copied.json()
    expect(remix.id).not.toBe(original.id)
    expect(remix.document).toEqual(original.document)
    expect(remix.forkedFrom).toMatchObject({
      releaseId: release.id,
      originalCreatorId: 'creator_one',
    })
    const source = await (
      await app.request(`/v1/projects/${original.id}`, { headers })
    ).json()
    expect(source).toMatchObject({
      id: original.id,
      revision: original.revision,
      document: original.document,
      digest: original.digest,
    })
  })
  it('does not let a collaborator copy a restricted release into their own account', async () => {
    const { app } = setup()
    const original = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          document: { ...starterDocument, distribution: undefined },
        }),
      })
    ).json()
    await app.request(`/v1/projects/${original.id}/collaborators`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        collaborators: [{ actorId: 'challenger', permissions: ['edit'] }],
      }),
    })
    const release = await (
      await app.request(`/v1/projects/${original.id}/publish`, {
        method: 'POST',
        headers: { ...headers, 'If-Match': '1' },
        body: '{}',
      })
    ).json()
    const copied = await app.request(`/v1/studio/releases/${release.id}/fork`, {
      method: 'POST',
      headers: { ...headers, Authorization: 'Bearer local:challenger' },
      body: JSON.stringify({ copy: true }),
    })
    expect(copied.status).toBe(403)
    const ownCopy = await app.request(
      `/v1/studio/releases/${release.id}/fork`,
      { method: 'POST', headers, body: JSON.stringify({ copy: true }) },
    )
    expect(ownCopy.status).toBe(201)
  })
  it('keeps published source immutable when its creator disables remixes', async () => {
    const { app } = setup()
    const original = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          document: { ...starterDocument, distribution: undefined },
        }),
      })
    ).json()
    const release = await (
      await app.request(`/v1/projects/${original.id}/publish`, {
        method: 'POST',
        headers: { ...headers, 'If-Match': '1' },
        body: '{}',
      })
    ).json()
    expect(
      (
        await app.request(`/v1/studio/releases/${release.id}/fork`, {
          method: 'POST',
          headers: {
            Authorization: 'Bearer local:challenger',
            'Content-Type': 'application/json',
          },
          body: '{}',
        })
      ).status,
    ).toBe(403)
  })
  it('binds annotations to exact revisions and keeps them private', async () => {
    const { app } = setup()
    const p = await (
      await app.request('/v1/projects', { method: 'POST', headers, body: '{}' })
    ).json()
    const request = (revision: number) =>
      app.request(`/v1/projects/${p.id}/annotations`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          body: 'Change this cell',
          revision,
          x: 0.3,
          y: 0.4,
        }),
      })
    expect((await request(2)).status).toBe(409)
    const saved = await (await request(1)).json()
    expect(saved.annotations[0].digest).toBe(p.digest)
    const revised = await app.request(`/v1/projects/${p.id}`, {
      method: 'PUT',
      headers: { ...headers, 'If-Match': '1' },
      body: JSON.stringify({ ...starterDocument, title: 'Revision two' }),
    })
    expect(revised.status).toBe(200)
    const historical = await request(1)
    expect(historical.status).toBe(200)
    expect((await historical.json()).annotations.at(-1)).toMatchObject({
      revision: 1,
      digest: p.digest,
    })
  })
  it('enforces owner-managed edit, test, and comment project grants', async () => {
    const { app } = setup()
    const project = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: starterDocument }),
      })
    ).json()
    const collaboratorHeaders = {
      Authorization: 'Bearer local:team_member',
      'Content-Type': 'application/json',
    }
    const grant = (permissions: ('test' | 'comment' | 'edit')[]) =>
      app.request(`/v1/projects/${project.id}/collaborators`, {
        method: 'PUT',
        headers,
        body: JSON.stringify({
          collaborators: [{ actorId: 'team_member', permissions }],
        }),
      })

    expect((await grant(['test'])).status).toBe(200)
    expect(
      (
        await app.request(`/v1/projects/${project.id}`, {
          headers: collaboratorHeaders,
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await app.request(`/v1/projects/${project.id}`, {
          method: 'PUT',
          headers: { ...collaboratorHeaders, 'If-Match': '1' },
          body: JSON.stringify({ ...starterDocument, title: 'Not allowed' }),
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await app.request(`/v1/projects/${project.id}/runs`, {
          method: 'POST',
          headers: collaboratorHeaders,
          body: '{}',
        })
      ).status,
    ).toBe(201)
    expect(
      (
        await app.request(`/v1/projects/${project.id}/annotations`, {
          method: 'POST',
          headers: collaboratorHeaders,
          body: JSON.stringify({
            body: 'A note',
            revision: 1,
            x: 0.2,
            y: 0.3,
          }),
        })
      ).status,
    ).toBe(403)

    expect((await grant(['comment'])).status).toBe(200)
    expect(
      (
        await app.request(`/v1/projects/${project.id}/annotations`, {
          method: 'POST',
          headers: collaboratorHeaders,
          body: JSON.stringify({
            body: 'A permitted note',
            revision: 1,
            x: 0.2,
            y: 0.3,
          }),
        })
      ).status,
    ).toBe(200)

    expect((await grant(['edit'])).status).toBe(200)
    expect(
      (
        await app.request(`/v1/projects/${project.id}`, {
          method: 'PUT',
          headers: { ...collaboratorHeaders, 'If-Match': '1' },
          body: JSON.stringify({ ...starterDocument, title: 'Team edit' }),
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await app.request(`/v1/projects/${project.id}/publish`, {
          method: 'POST',
          headers: { ...collaboratorHeaders, 'If-Match': '2' },
          body: '{}',
        })
      ).status,
    ).toBe(403)
  })
  it('steps a pinned test after process replacement and prevents duplicate advancement', async () => {
    const { app, store } = setup()
    const p = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          document: { ...starterDocument, boardSize: 4, winLength: 4 },
        }),
      })
    ).json()
    const created = await app.request(`/v1/projects/${p.id}/runs`, {
      method: 'POST',
      headers,
      body: '{}',
    })
    expect(created.status).toBe(201)
    const run = await created.json()
    const other = createApp({ store, allowLocalAuth: true, logRequests: false })
    const step = () =>
      other.request(`/v1/studio/runs/${run.runId}/step`, {
        method: 'POST',
        headers,
        body: '{"steps":0}',
      })
    const result = await step()
    expect(result.status).toBe(200)
    const advanced = await result.json()
    expect(advanced.steps).toBe(1)
    expect(advanced.diagnostics).toHaveLength(3)
    expect((await step()).status).toBe(409)
    expect(
      (
        await (
          await app.request(`/v1/studio/runs/${run.runId}`, { headers })
        ).json()
      ).replay,
    ).toEqual(advanced.replay)
  })
  it('enforces key scopes, prevents key escalation and supports immediate revocation', async () => {
    const { app } = setup()
    const created = await app.request('/v1/access-keys', {
      method: 'POST',
      headers,
      body: JSON.stringify({
        name: 'Terminal agent',
        scopes: ['projects:read'],
      }),
    })
    expect(created.status).toBe(201)
    const key = await created.json()
    const keyHeaders = { ...headers, Authorization: `Bearer ${key.token}` }
    expect(
      (await app.request('/v1/projects', { headers: keyHeaders })).status,
    ).toBe(200)
    expect(
      (
        await app.request('/v1/projects', {
          method: 'POST',
          headers: keyHeaders,
          body: '{}',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await app.request('/v1/access-keys', {
          method: 'POST',
          headers: keyHeaders,
          body: '{}',
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await app.request(`/v1/access-keys/${key.id}`, {
          method: 'DELETE',
          headers,
        })
      ).status,
    ).toBe(200)
    expect(
      (await app.request('/v1/projects', { headers: keyHeaders })).status,
    ).toBe(401)
  })
})

describe('portable browser playtests', () => {
  it('persists external-agent decisions and scopes runs to their creator', async () => {
    const { emptyBrowserDocument } = await import('@common-arcade/protocol')
    const store = new MemoryDocumentStore(),
      app = createApp({ store, allowLocalAuth: true, logRequests: false })
    const headers = {
      Authorization: 'Bearer local:browser_creator',
      'Content-Type': 'application/json',
    }
    const project = await (
      await app.request('/v1/projects', {
        method: 'POST',
        headers,
        body: JSON.stringify({ document: emptyBrowserDocument }),
      })
    ).json()
    const run = await (
      await app.request(`/v1/projects/${project.id}/browser-runs`, {
        method: 'POST',
        headers,
        body: '{}',
      })
    ).json()
    const decision = {
      step: 0,
      observation: {
        state: { score: 0 },
        actions: [{ id: 'jump', label: 'Jump' }],
      },
      actionId: 'jump',
    }
    expect(
      (
        await app.request(`/v1/studio/browser-runs/${run.id}/decide`, {
          method: 'POST',
          headers,
          body: JSON.stringify(decision),
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await app.request(`/v1/studio/browser-runs/${run.id}/decide`, {
          method: 'POST',
          headers,
          body: JSON.stringify(decision),
        })
      ).status,
    ).toBe(200)
    const result = await (
      await app.request(`/v1/studio/browser-runs/${run.id}`, { headers })
    ).json()
    expect(result.events).toHaveLength(1)
    expect(result.events[0].decision.actionId).toBe('jump')
    expect(
      (
        await app.request(`/v1/studio/browser-runs/${run.id}`, {
          headers: { Authorization: 'Bearer local:someone_else' },
        })
      ).status,
    ).toBe(403)
  })
})

describe('worked example project', () => {
  const headers = {
    Authorization: 'Bearer local:creator_example',
    'Content-Type': 'application/json',
  }
  const setup = () => {
    const store = new MemoryDocumentStore()
    return {
      store,
      app: createApp({ store, allowLocalAuth: true, logRequests: false }),
    }
  }
  it('seeds one live-ready example and publishes only on request', async () => {
    const { app, store } = setup()
    const first = await (await app.request('/v1/projects', { headers })).json()
    expect(first.projects).toHaveLength(1)
    const example = first.projects[0]
    expect(example.document).toEqual(exampleDocument)
    // Listing again must not accumulate copies, including from a second instance.
    const other = createApp({ store, allowLocalAuth: true, logRequests: false })
    expect(
      (await (await other.request('/v1/projects', { headers })).json())
        .projects,
    ).toHaveLength(1)
    const preview = await app.request(`/v1/projects/${example.id}`, { headers })
    expect(preview.status).toBe(200)
    await app.request(`/v1/projects/${example.id}`, {
      method: 'PUT',
      headers: { ...headers, 'If-Match': '1' },
      body: JSON.stringify({ ...example.document, thumbnail }),
    })
    const published = await app.request(`/v1/projects/${example.id}/publish`, {
      method: 'POST',
      headers: { ...headers, 'If-Match': '2' },
      body: '{}',
    })
    expect(published.status).toBe(201)
    expect(await published.json()).toMatchObject({
      manifest: { spec: { runtime: { module: 'sandboxed-script-v1' } } },
    })
  })
  it('leaves an account that already has projects untouched', async () => {
    const { app } = setup()
    await app.request('/v1/projects', {
      method: 'POST',
      headers,
      body: '{}',
    })
    const listed = await (await app.request('/v1/projects', { headers })).json()
    expect(listed.projects).toHaveLength(1)
    expect(listed.projects[0].document).toEqual(emptyBrowserDocument)
  })
})

describe('agent proposal parsing', () => {
  it('reads a proposal that arrives wrapped in prose, fences or content parts', () => {
    const proposal = {
      summary: 'Added a scoreboard',
      document: starterDocument,
    }
    const body = JSON.stringify(proposal)
    for (const result of [
      { content: body },
      { content: '```json\n' + body + '\n```' },
      { content: `Here is the game you asked for:\n${body}\nLet me know.` },
      { content: [{ type: 'text', text: body }] },
      { messages: [{ role: 'assistant', content: body }] },
    ]) {
      expect(extractAgentJson(result)).toEqual(proposal)
    }
  })
  it('reports plain replies as an agent problem rather than a server fault', () => {
    expect(() => extractAgentJson({ content: 'I cannot do that.' })).toThrow(
      /replied with text/,
    )
    expect(() => extractAgentJson({})).toThrow(/without a game proposal/)
  })
})

it('creates and headlessly tests a managed game through the same public schema', async () => {
  const app = createApp({
    store: new MemoryDocumentStore(),
    allowLocalAuth: true,
    logRequests: false,
  })
  const headers = {
    Authorization: 'Bearer local:headless_creator',
    'Content-Type': 'application/json',
  }
  const created = await app.request('/v1/projects', {
    method: 'POST',
    headers,
    body: JSON.stringify({ document: exampleDocument }),
  })
  expect(created.status).toBe(201)
  const project = await created.json()
  const tested = await app.request(`/v1/projects/${project.id}/runs`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ steps: 10 }),
  })
  expect(tested.status).toBe(200)
  expect(await tested.json()).toMatchObject({
    kind: 'runtime-test',
    deterministic: true,
    status: 'completed',
  })
  const rejected = await app.request('/v1/projects', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      document: { ...exampleDocument, runtime: { kind: 'wrong' } },
    }),
  })
  expect(await rejected.json()).toMatchObject({
    violations: expect.arrayContaining([
      expect.objectContaining({ field: 'document.runtime.kind' }),
    ]),
  })
})
