import { createHash, randomUUID } from 'node:crypto'
import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3'
import { getSignedUrl } from '@aws-sdk/s3-request-presigner'
import { z } from 'zod'
import type { Principal } from './identity.js'
import { IdentityError } from './identity.js'
import { projectAccess } from './project-access.js'
import {
  StoreConflict,
  type DocumentStore,
  type StoredDocument,
} from './store.js'

export const assetRole = z.enum([
  'character',
  'background',
  'sprite-sheet',
  'sound',
  'other',
])
export const gameAttachment = z
  .object({
    fileId: z.string().min(1).max(200),
    useInGame: z.boolean().optional(),
    role: assetRole.optional(),
  })
  .strict()
export const imageAssetRequest = z
  .object({
    prompt: z.string().trim().min(1).max(8000),
    role: assetRole.exclude(['sound']).default('character'),
    quality: z.enum(['medium', 'high']).default('medium'),
    referenceAssetIds: z.array(z.string().max(100)).max(4).default([]),
    replaceAssetId: z.string().max(100).optional(),
  })
  .strict()
export type GameAsset = StoredDocument & {
  id: string
  ownerId: string
  fileId: string
  name: string
  mimeType: string
  sizeBytes: number
  objectKey: string
  sha256: string
}
type ProjectAsset = GameAsset & {
  role: z.infer<typeof assetRole>
  active: boolean
}
type RequestCommons = (
  p: Principal,
  path: string,
  body?: unknown,
) => Promise<any>
export interface AssetBlobs {
  put(key: string, bytes: Uint8Array, mimeType: string): Promise<void>
  get(key: string): Promise<Uint8Array>
  downloadUrl?(key: string, mimeType: string): Promise<string>
}
export class S3AssetBlobs implements AssetBlobs {
  private client = new S3Client({
    endpoint: process.env.ARCADE_OBJECT_STORE_ENDPOINT,
    forcePathStyle: Boolean(process.env.ARCADE_OBJECT_STORE_ENDPOINT),
    region: process.env.AWS_REGION ?? 'eu-west-1',
  })
  private bucket() {
    const bucket =
      process.env.ARCADE_ASSETS_BUCKET || process.env.ARCADE_RECORDINGS_BUCKET
    if (!bucket) throw new Error('Game asset storage is not configured.')
    return bucket
  }
  async put(key: string, bytes: Uint8Array, mimeType: string) {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket(),
        Key: key,
        Body: bytes,
        ContentType: mimeType,
      }),
    )
  }
  async get(key: string) {
    const r = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket(), Key: key }),
    )
    if (!r.Body) throw new Error('Asset bytes unavailable.')
    return r.Body.transformToByteArray()
  }
  async downloadUrl(key: string, mimeType: string) {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({
        Bucket: this.bucket(),
        Key: key,
        ResponseContentType: mimeType,
        ResponseContentDisposition: 'inline',
        ResponseCacheControl: 'public, max-age=31536000, immutable',
      }),
      { expiresIn: 600 },
    )
  }
}
// Upload tickets send originals directly to Commons. Object-store delivery
// keeps these bytes out of Lambda and Vercel response bodies.
const MAX_BYTES = 25 * 1024 * 1024
export function gameAssetMime(bytes: Uint8Array) {
  const b = Buffer.from(bytes)
  if (b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])))
    return 'image/png'
  if (b[0] === 255 && b[1] === 216 && b[2] === 255) return 'image/jpeg'
  if (
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp'
  if (
    b.toString('ascii', 0, 4) === 'RIFF' &&
    b.toString('ascii', 8, 12) === 'WAVE'
  )
    return 'audio/wav'
  if (b.toString('ascii', 0, 4) === 'OggS') return 'audio/ogg'
  if (
    b.toString('ascii', 0, 3) === 'ID3' ||
    (b[0] === 255 && (b[1]! & 0xe0) === 0xe0)
  )
    return 'audio/mpeg'
  throw new Error(
    'Game assets support PNG, JPEG, WebP, MP3, WAV and Ogg. Attach other files as references.',
  )
}
async function downloadAsset(url: string) {
  if (new URL(url).protocol !== 'https:')
    throw new Error('Asset storage must use HTTPS.')
  const r = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
  })
  if (!r.ok || Number(r.headers.get('content-length') || 0) > MAX_BYTES)
    throw new Error('Could not load an asset up to 25 MB.')
  const reader = r.body?.getReader()
  if (!reader) throw new Error('Asset is empty.')
  const parts: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.byteLength
      if (size > MAX_BYTES)
        throw new Error('Game assets must be 25 MB or smaller.')
      parts.push(next.value)
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  if (!size) throw new Error('Asset is empty.')
  return Buffer.concat(parts)
}
export function createGameAssets(
  store: DocumentStore,
  request: RequestCommons,
  blobs: AssetBlobs = new S3AssetBlobs(),
) {
  const url = (id: string) =>
    `${(process.env.ARCADE_PUBLIC_BASE_URL || 'http://localhost:4100').replace(/\/$/, '')}/v1/studio/assets/${id}/content`
  const summary = (a: ProjectAsset) => ({
    id: a.id,
    fileId: a.fileId,
    name: a.name,
    role: a.role,
    mimeType: a.mimeType,
    sizeBytes: a.sizeBytes,
    url: url(a.id),
  })
  async function list(p: Principal, projectId: string) {
    await projectAccess(store, p.id, projectId, 'view')
    return (await store.list<ProjectAsset>(`game-assets:${projectId}`))
      .filter((a) => a.active)
      .map(summary)
  }
  async function attach(
    p: Principal,
    projectId: string,
    a: GameAsset,
    role: z.infer<typeof assetRole>,
  ) {
    await projectAccess(store, p.id, projectId, 'edit')
    const old = await store.get<ProjectAsset>(`game-assets:${projectId}`, a.id)
    if (old?.active && old.role === role) return summary(old)
    const linked = {
      ...a,
      role,
      active: true,
      version: (old?.version || 0) + 1,
    }
    await store.put(`game-assets:${projectId}`, a.id, linked, old?.version)
    return summary(linked)
  }
  async function importFile(
    p: Principal,
    projectId: string,
    fileId: string,
    role: z.infer<typeof assetRole>,
  ) {
    await projectAccess(store, p.id, projectId, 'edit')
    // Always re-authorize the Library source, including on a cache hit.
    const source = await request(
      p,
      `/v1/library/${encodeURIComponent(fileId)}/download`,
    )
    const old = await store.get<GameAsset>(`asset-files:${p.id}`, fileId)
    if (old) return attach(p, projectId, old, role)
    if ((await list(p, projectId)).length >= 64)
      throw new Error('A project can use up to 64 game assets.')
    const bytes = await downloadAsset(source.url)
    const mimeType = gameAssetMime(bytes)
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const dedup = await store.get<GameAsset>(`asset-hashes:${p.id}`, sha256)
    if (dedup) return attach(p, projectId, dedup, role)
    const id = `ast_${randomUUID().replaceAll('-', '')}`
    const asset: GameAsset = {
      version: 1,
      id,
      ownerId: p.id,
      fileId,
      name: String(source.name || 'Game asset').slice(0, 200),
      mimeType,
      sizeBytes: bytes.length,
      sha256,
      objectKey: `game-assets/${id}`,
    }
    await blobs.put(asset.objectKey, bytes, mimeType)
    await store.put('game-asset-blobs', id, asset)
    // Concurrent imports can share the first completed immutable asset.
    try {
      await store.put(`asset-hashes:${p.id}`, sha256, asset)
    } catch (e) {
      if (!(e instanceof StoreConflict)) throw e
      const winner = await store.get<GameAsset>(`asset-hashes:${p.id}`, sha256)
      if (winner) return attach(p, projectId, winner, role)
    }
    try {
      await store.put(`asset-files:${p.id}`, fileId, asset)
    } catch (e) {
      if (!(e instanceof StoreConflict)) throw e
    }
    return attach(p, projectId, asset, role)
  }
  async function detach(p: Principal, projectId: string, id: string) {
    await projectAccess(store, p.id, projectId, 'edit')
    const a = await store.get<ProjectAsset>(`game-assets:${projectId}`, id)
    if (a?.active)
      await store.put(
        `game-assets:${projectId}`,
        id,
        { ...a, active: false, version: a.version + 1 },
        a.version,
      )
    // Bytes remain immutable for saved and published revisions that reference them.
  }
  /** Called only after the release's remix permission has been checked. Copy
   * links to immutable published bytes, never the source's unpublished assets. */
  async function copyPublished(
    p: Principal,
    projectId: string,
    sourceProjectId: string,
    document: unknown,
  ) {
    const source = JSON.stringify(document)
    for (const asset of await store.list<ProjectAsset>(
      `game-assets:${sourceProjectId}`,
    )) {
      if (source.includes(url(asset.id)))
        await attach(p, projectId, asset, asset.role)
    }
  }
  async function validateUsage(
    p: Principal,
    projectId: string,
    document: { files?: { path: string; content: string }[] },
  ) {
    const source = (document.files || [])
      .filter((f) => /\.(html?|[cm]?[jt]sx?|css)$/i.test(f.path))
      .map((f) => f.content)
      .join('\n')
    const missing = (await list(p, projectId)).filter(
      (a) => !source.includes(a.url),
    )
    if (missing.length)
      throw new Error(
        `Use the uploaded game assets in the presentation: ${missing.map((a) => a.name).join(', ')}. Read arcade_read_project for their exact URLs. Do not substitute generated drawings. Remove an asset from the project first if it should no longer be used.`,
      )
  }
  async function generate(
    p: Principal,
    projectId: string,
    raw: unknown,
    context: {
      buildId: string
      operationId: string
      agentId: string
      sessionId?: string
    },
  ) {
    await projectAccess(store, p.id, projectId, 'edit')
    const input = imageAssetRequest.parse(raw)
    const operationKey = `${context.buildId}:${context.operationId}`
    type Generation = StoredDocument & {
      status: string
      mediaJobId?: string
      asset?: unknown
      error?: string
    }
    let operation = await store.get<Generation>(
      `asset-generations:${p.id}`,
      operationKey,
    )
    if (operation?.asset) return operation.asset
    if (operation)
      throw new Error(
        'This image request is already running or failed. Check its saved result before starting another generation.',
      )
    const refs = await list(p, projectId)
    if (
      input.replaceAssetId &&
      !refs.some((a) => a.id === input.replaceAssetId)
    )
      throw new Error('Choose a project asset to replace.')
    const selected = input.referenceAssetIds.map((id) => {
      const asset = refs.find(
        (a) => a.id === id && a.mimeType.startsWith('image/'),
      )
      if (!asset)
        throw new Error(
          'Use an image asset from this project as the reference.',
        )
      return asset.fileId
    })
    const body = {
      modelKey:
        process.env.ARCADE_IMAGE_MODEL_KEY ||
        'openai:image:gpt-image-2.6-sunburst',
      prompt: input.prompt,
      operation: selected.length ? 'transform' : 'generate',
      inputItemIds: selected,
      settings: {
        quality: input.quality,
        aspectRatio: input.role === 'background' ? '3:2' : '1:1',
        background:
          input.role === 'character' || input.role === 'sprite-sheet'
            ? 'transparent'
            : 'opaque',
      },
      agentId: context.agentId,
      sessionId: context.sessionId,
      toolCallId: operationKey,
    }
    const quote = await request(p, '/v1/canvas/quote', body)
    const estimated = Number(quote.estimatedCostUsd)
    if (!Number.isFinite(estimated) || estimated < 0)
      throw new Error('An image cost estimate is required before generation.')
    operation = { version: 1, status: 'reserved' }
    await store.put(`asset-generations:${p.id}`, operationKey, operation)
    try {
      const key = `${projectId}:${context.buildId}`
      const budget = await store.get<StoredDocument>(
        `asset-budgets:${p.id}`,
        key,
      )
      const count = Number(budget?.count || 0),
        usd = Number(budget?.estimatedUsd || 0)
      const maxCount = Math.min(
        4,
        Math.max(0, Number(process.env.ARCADE_MAX_IMAGES_PER_BUILD || 2)),
      )
      const maxUsd = Number(process.env.ARCADE_IMAGE_BUDGET_USD || 0.25)
      if (!Number.isFinite(maxCount) || !Number.isFinite(maxUsd) || maxUsd < 0)
        throw new Error('The image budget is not configured correctly.')
      if (count >= maxCount || usd + estimated > maxUsd)
        throw new Error(
          `Image budget reached for this build. Reuse existing assets. Default limit: ${maxCount} images and $${maxUsd} estimated provider cost per build.`,
        )
      await store.put(
        `asset-budgets:${p.id}`,
        key,
        {
          version: (budget?.version || 0) + 1,
          count: count + 1,
          estimatedUsd: usd + estimated,
        },
        budget?.version,
      )
      // Never retry a creation POST. Network uncertainty must not buy a second image.
      const created = await request(p, '/v1/canvas/generations', body)
      operation = {
        ...operation,
        version: operation.version + 1,
        status: 'running',
        mediaJobId: created.jobId,
      }
      await store.put(
        `asset-generations:${p.id}`,
        operationKey,
        operation,
        operation.version - 1,
      )
      let job = created
      for (
        let i = 0;
        i < 180 && !['completed', 'failed'].includes(job.status);
        i++
      ) {
        await new Promise((resolve) => setTimeout(resolve, 2000))
        job = await request(
          p,
          `/v1/canvas/generations/${encodeURIComponent(created.jobId)}`,
        )
      }
      if (job.status !== 'completed' || !job.outputItemId)
        throw new Error(
          job.errorMessage ||
            'Image generation is still pending or failed. Do not generate it again; inspect the existing media job.',
        )
      const asset = await importFile(p, projectId, job.outputItemId, input.role)
      if (input.replaceAssetId && input.replaceAssetId !== asset.id)
        await detach(p, projectId, input.replaceAssetId)
      const result = {
        ...asset,
        modelKey: body.modelKey,
        estimatedCostUsd: estimated,
        estimatedCredits: quote.estimatedCredits,
      }
      await store.put(
        `asset-generations:${p.id}`,
        operationKey,
        {
          ...operation,
          version: operation.version + 1,
          status: 'ready',
          asset: result,
        },
        operation.version,
      )
      return result
    } catch (e) {
      await store
        .put(
          `asset-generations:${p.id}`,
          operationKey,
          {
            ...operation,
            version: operation.version + 1,
            status: 'failed',
            error: e instanceof Error ? e.message : 'Generation failed',
          },
          operation.version,
        )
        .catch(() => undefined)
      throw e
    }
  }
  async function content(id: string) {
    if (!/^ast_[a-f0-9]{32}$/.test(id))
      throw new IdentityError(403, 'Asset unavailable.')
    const a = await store.get<GameAsset>('game-asset-blobs', id)
    if (!a) throw new IdentityError(403, 'Asset unavailable.')
    return blobs.downloadUrl
      ? {
          downloadUrl: await blobs.downloadUrl(a.objectKey, a.mimeType),
          mimeType: a.mimeType,
        }
      : { bytes: await blobs.get(a.objectKey), mimeType: a.mimeType }
  }
  return {
    list,
    importFile,
    detach,
    copyPublished,
    validateUsage,
    generate,
    content,
  }
}
