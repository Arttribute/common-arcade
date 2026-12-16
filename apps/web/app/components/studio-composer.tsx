'use client'
import {
  getSessionAccount,
  sessionRetryEvent,
  type SessionAccount,
} from '../../lib/session-client'
import { useEffect, useState, type ReactNode } from 'react'
import { type ComposerAttachment } from '@agent-commons/ui'
import type { GameAttachment, GameAssetRole } from '../../lib/game-assets'
import { ChatComposer } from './chat-composer'
import { AgentSelect } from './agent-select'
import { arcade } from '../../lib/api'
import { MAX_FILE_UPLOAD_BYTES, uploadCommonsFile } from '../../lib/file-upload'

export type CommonsAgent = {
  agentId: string
  name: string
  avatar?: string | null
  modelId?: string | null
  modelProvider?: string
}
type StudioModels = {
  defaultModel?: { provider: string; modelId: string }
  imageModel?: string
  models: {
    provider: string
    modelId: string
    displayName: string
    tier?: string
  }[]
}

type ComposerRequests = {
  owner: string
  expiresAt: number
  agents: Promise<CommonsAgent[]>
  copilot: Promise<CommonsAgent>
  models: Promise<StudioModels>
}
let composerRequests: ComposerRequests | undefined

function loadComposer(owner: string) {
  if (
    composerRequests?.owner === owner &&
    composerRequests.expiresAt > Date.now()
  )
    return composerRequests

  const models = arcade<StudioModels>('commons/models')
  const agents = arcade<{
    agents: CommonsAgent[] | { agents: CommonsAgent[] }
  }>('commons/agents').then(({ agents }) =>
    Array.isArray(agents) ? agents : (agents.agents ?? []),
  )
  const copilot = agents.then(async () => {
    for (let attempt = 0; ; attempt++) {
      if (getSessionAccount()?.id !== owner)
        throw new Error('Sign in to load your Commons agents.')
      try {
        return await arcade<CommonsAgent>('commons/copilot', {})
      } catch (error) {
        if (
          !(error instanceof Error) ||
          !error.message.includes('record changed') ||
          attempt === 7
        )
          throw error
        await new Promise((resolve) => setTimeout(resolve, 2000))
      }
    }
  })
  const requests = { owner, models, agents, copilot, expiresAt: Infinity }
  composerRequests = requests
  void Promise.allSettled([models, agents, copilot]).then((results) => {
    if (results.every((result) => result.status === 'fulfilled'))
      requests.expiresAt = Date.now() + 60_000
    else if (composerRequests === requests) composerRequests = undefined
  })
  return requests
}

const emptyComposer = {
  agents: [] as CommonsAgent[],
  copilotId: '',
  models: [] as StudioModels['models'],
  defaultModelName: 'GPT-6.2 Sol',
  gameAssetsEnabled: false,
  error: '',
  loading: true,
}
export function useArcadeIdentity(
  user: SessionAccount | null | undefined,
  sessionError = '',
) {
  const owner = user?.id
  const [preferences, setPreferences] = useState<
    typeof emptyComposer & { owner?: string }
  >(emptyComposer)
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    const again = () => setRetry((value) => value + 1)
    window.addEventListener(sessionRetryEvent, again)
    return () => window.removeEventListener(sessionRetryEvent, again)
  }, [])
  useEffect(() => {
    if (!owner) return
    let active = true
    setPreferences((previous) =>
      previous.owner === owner
        ? { ...previous, error: '' }
        : { ...emptyComposer, owner },
    )
    const requests = loadComposer(owner)
    void requests.models
      .then((result) => {
        if (!active) return
        const selected = result.models.find(
          (model) =>
            model.provider === result.defaultModel?.provider &&
            model.modelId === result.defaultModel?.modelId,
        )
        setPreferences((previous) => ({
          ...previous,
          models: result.models.filter((model) => model.tier !== 'local'),
          defaultModelName:
            selected?.displayName || result.defaultModel?.modelId || 'GPT-5.5',
          gameAssetsEnabled: Boolean(result.imageModel),
        }))
      })
      .catch(() => undefined)
    void requests.agents
      .then((agents) => {
        if (active) setPreferences((previous) => ({ ...previous, agents }))
      })
      .catch(() => undefined)
    void Promise.all([requests.agents, requests.copilot]).then(
      ([agents, copilot]) => {
        if (active)
          setPreferences((previous) => ({
            ...previous,
            agents: [
              copilot,
              ...agents.filter((agent) => agent.agentId !== copilot.agentId),
            ],
            copilotId: copilot.agentId,
            loading: false,
          }))
      },
      (error: unknown) => {
        if (active)
          setPreferences((previous) => ({
            ...previous,
            error:
              error instanceof Error
                ? error.message
                : 'Could not load your Commons agents.',
            loading: false,
          }))
      },
    )
    return () => {
      active = false
    }
  }, [owner, retry])
  const composer = preferences.owner === owner ? preferences : emptyComposer
  return {
    ...composer,
    user: user ?? null,
    error: sessionError || composer.error,
    loading: user !== null && composer.loading,
  }
}
export function ArcadeComposer({
  value,
  onChange,
  onSubmit,
  identity,
  onAgentChange,
  chatView,
  busy,
  context,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  onSubmit: (
    attachments: GameAttachment[],
    model?: { provider: string; modelId: string },
  ) => void
  identity: ReturnType<typeof useArcadeIdentity>
  onAgentChange: (id: string) => void
  chatView?: 'composer' | 'panel'
  busy?: boolean
  context?: ReactNode
  placeholder?: string
}) {
  const [attachments, setAttachments] = useState<
    (ComposerAttachment & {
      fileId?: string
      assetRole?: GameAssetRole | 'reference'
      assetKind?: 'image' | 'audio'
      previewUrl?: string
    })[]
  >([])
  const [error, setError] = useState('')
  const [modelKey, setModelKey] = useState('')
  async function upload(files: File[]) {
    setError('')
    for (const file of files) {
      if (file.size > MAX_FILE_UPLOAD_BYTES) {
        setError(`${file.name} exceeds the 25 MB attachment limit.`)
        continue
      }
      const id = crypto.randomUUID()
      const assetRole =
        identity.gameAssetsEnabled &&
        /^(image\/(png|jpeg|webp)|audio\/(mpeg|mp3|wav|x-wav|ogg))$/.test(
          file.type,
        )
          ? file.type.startsWith('audio/')
            ? 'sound'
            : 'character'
          : 'reference'
      const previewUrl = file.type.startsWith('image/')
        ? URL.createObjectURL(file)
        : undefined
      setAttachments((all) => [
        ...all,
        {
          id,
          name: file.name,
          status: 'uploading',
          assetRole,
          previewUrl,
          assetKind: file.type.startsWith('image/')
            ? 'image'
            : file.type.startsWith('audio/')
              ? 'audio'
              : undefined,
        },
      ])
      try {
        const uploaded = await uploadCommonsFile(file, {
          agentId: identity.copilotId,
        })
        setAttachments((all) =>
          all.map((a) =>
            a.id === id
              ? { ...a, fileId: uploaded.fileId, status: 'ready' }
              : a,
          ),
        )
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Upload failed.')
        setAttachments((all) =>
          all.map((a) => (a.id === id ? { ...a, status: 'error' } : a)),
        )
      }
    }
  }
  return (
    <div className="arcade-composer-wrap">
      {(identity.error || error) && (
        <p role="alert" className="studio-help">
          {error || identity.error}
        </p>
      )}
      <ChatComposer
        value={value}
        onChange={onChange}
        onSubmit={() => {
          if (attachments.some((a) => a.status !== 'ready')) return
          const selected = identity.models.find(
            (m) => `${m.provider}:${m.modelId}` === modelKey,
          )
          onSubmit(
            attachments.flatMap((a) =>
              a.fileId
                ? [
                    {
                      fileId: a.fileId,
                      ...(identity.gameAssetsEnabled &&
                      a.assetRole &&
                      a.assetRole !== 'reference'
                        ? { useInGame: true, role: a.assetRole }
                        : {}),
                    },
                  ]
                : [],
            ),
            selected
              ? { provider: selected.provider, modelId: selected.modelId }
              : undefined,
          )
          attachments.forEach((a) => {
            if (a.previewUrl) URL.revokeObjectURL(a.previewUrl)
          })
          setAttachments([])
        }}
        busy={busy}
        disabled={!identity.user || !identity.copilotId}
        placeholder={
          identity.user
            ? placeholder || 'Describe a game, an idea, or a change…'
            : 'Sign in to create with your Commons agents'
        }
        agentPicker={
          chatView !== 'panel' && (
            <AgentSelect
              compact
              canvas={chatView === 'composer' ? 'avatar' : undefined}
              agents={identity.agents}
              value={identity.copilotId}
              onChange={onAgentChange}
              disabled={!identity.user || busy}
              ariaLabel="Agent"
            />
          )
        }
        models={[
          { id: '', name: `Studio default (${identity.defaultModelName})` },
          ...identity.models.map((m) => ({
            id: `${m.provider}:${m.modelId}`,
            name: m.displayName,
          })),
        ]}
        modelId={modelKey}
        onModelChange={setModelKey}
        onFiles={(files) => void upload(files)}
        attachments={attachments}
        onAttachmentRoleChange={
          identity.gameAssetsEnabled
            ? (id, role) =>
                setAttachments((all) =>
                  all.map((a) => (a.id === id ? { ...a, assetRole: role } : a)),
                )
            : undefined
        }
        onRemoveAttachment={(id) => {
          const attachment = attachments.find((a) => a.id === id)
          if (attachment?.previewUrl) URL.revokeObjectURL(attachment.previewUrl)
          setAttachments((all) => all.filter((a) => a.id !== id))
        }}
        context={context}
      />
    </div>
  )
}
