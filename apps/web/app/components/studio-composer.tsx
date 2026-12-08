'use client'
import { useEffect, useState, type ReactNode } from 'react'
import { type ComposerAttachment } from '@agent-commons/ui'
import type { GameAttachment, GameAssetRole } from '../../lib/game-assets'
import { ChatComposer } from './chat-composer'
import { AgentSelect } from './agent-select'
import { arcade } from '../../lib/api'

export type CommonsAgent = {
  agentId: string
  name: string
  avatar?: string | null
  modelId?: string | null
  modelProvider?: string
}
export function useArcadeIdentity() {
  const [user, setUser] = useState<{ id: string; name: string } | null>(null)
  const [agents, setAgents] = useState<CommonsAgent[]>([])
  const [copilotId, setCopilotId] = useState('')
  const [models, setModels] = useState<
    { provider: string; modelId: string; displayName: string; tier?: string }[]
  >([])
  const [defaultModelName, setDefaultModelName] = useState('GPT-6.2 Sol')
  const [gameAssetsEnabled, setGameAssetsEnabled] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let active = true
    void (async () => {
      try {
        const session = await fetch('/api/auth/session').then((r) => r.json())
        if (!active) return
        setUser(session.user)
        if (!session.user) return
        void arcade<{
          defaultModel?: { provider: string; modelId: string }
          imageModel?: string
          models: {
            provider: string
            modelId: string
            displayName: string
            tier?: string
          }[]
        }>('commons/models')
          .then((result) => {
            if (active) {
              setModels(result.models.filter((m) => m.tier !== 'local'))
              setGameAssetsEnabled(Boolean(result.imageModel))
              const selected = result.models.find(
                (m) =>
                  m.provider === result.defaultModel?.provider &&
                  m.modelId === result.defaultModel?.modelId,
              )
              setDefaultModelName(
                selected?.displayName ||
                  result.defaultModel?.modelId ||
                  'GPT-5.5',
              )
            }
          })
          .catch(() => undefined)
        // Listing is independent of project loading and copilot provisioning.
        const result = await arcade<{
          agents: CommonsAgent[] | { agents: CommonsAgent[] }
        }>('commons/agents')
        if (!active) return
        const all = Array.isArray(result.agents)
          ? result.agents
          : (result.agents.agents ?? [])
        setAgents(all)
        let copilot: CommonsAgent | undefined
        for (let attempt = 0; attempt < 8 && active; attempt++) {
          try {
            copilot = await arcade<CommonsAgent>('commons/copilot', {})
            break
          } catch (e) {
            if (
              !(e instanceof Error) ||
              !e.message.includes('record changed') ||
              attempt === 7
            )
              throw e
            await new Promise((resolve) => setTimeout(resolve, 2000))
          }
        }
        if (active && copilot) {
          setCopilotId(copilot.agentId)
          setAgents([
            copilot,
            ...all.filter((a) => a.agentId !== copilot!.agentId),
          ])
        }
      } catch (e) {
        if (active)
          setError(
            e instanceof Error
              ? e.message
              : 'Could not load your Commons agents.',
          )
      } finally {
        if (active) setLoading(false)
      }
    })()
    return () => {
      active = false
    }
  }, [])
  return {
    user,
    agents,
    copilotId,
    models,
    defaultModelName,
    gameAssetsEnabled,
    error,
    loading,
  }
}
export function ArcadeComposer({
  value,
  onChange,
  onSubmit,
  identity,
  onAgentChange,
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
      if (file.size > 4 * 1024 * 1024) {
        setError(`${file.name} exceeds the 4 MB attachment limit.`)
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
        const form = new FormData()
        form.set('agentId', identity.copilotId)
        form.append('files', file)
        const response = await fetch('/api/files/upload', {
          method: 'POST',
          body: form,
        })
        const result = await response.json()
        if (!response.ok)
          throw new Error(result.detail ?? result.message ?? 'Upload failed.')
        const uploaded = (result.data ?? result)[0]
        if (!uploaded?.fileId)
          throw new Error('Upload did not return a file reference.')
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
          <AgentSelect
            compact
            agents={identity.agents}
            value={identity.copilotId}
            onChange={onAgentChange}
            disabled={!identity.user || busy}
            ariaLabel="Agent"
          />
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
