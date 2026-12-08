'use client'
import { useRef, useState } from 'react'
import {
  Code2,
  Download,
  Gamepad2,
  ImageIcon,
  Images,
  Loader2,
  Music2,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type { GameAsset } from '../../lib/game-assets'

export const assetRoleName = (asset: GameAsset) =>
  ({
    character: 'Character',
    background: 'Background',
    'sprite-sheet': 'Sprite sheet',
    sound: 'Sound',
    other: 'Artwork',
  })[asset.role]

export function StudioProjectFiles({
  title,
  files,
  assets,
  loading,
  error,
  selected,
  onSelect,
  onSource,
}: {
  title: string
  files: readonly { path: string }[]
  assets: GameAsset[]
  loading: boolean
  error: string
  selected: string
  onSelect: (id: string) => void
  onSource: (path: string) => void
}) {
  const [query, setQuery] = useState('')
  const matches = (name: string) =>
    name.toLowerCase().includes(query.trim().toLowerCase())
  return (
    <nav className="studio-project-files" aria-label="Project files">
      <label className="studio-files-search">
        <Search size={14} />
        <input
          aria-label="Search project files"
          placeholder="Search files"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>
      <div className="studio-file-list">
        <button
          className="studio-file-row studio-game-file"
          aria-current={selected === 'game' ? 'page' : undefined}
          onClick={() => onSelect('game')}
        >
          <Gamepad2 size={18} />
          <span>
            <strong>{title}</strong>
            <small>Playable game</small>
          </span>
        </button>
        <button
          className="studio-file-row"
          aria-current={selected === 'assets' ? 'page' : undefined}
          onClick={() => onSelect('assets')}
        >
          <Images size={17} />
          <span>All assets</span>
          <small>{assets.length}</small>
        </button>
        <h3>Artwork & sound</h3>
        {loading && !assets.length && (
          <p className="studio-file-empty" role="status">
            <Loader2 size={13} className="spin" /> Loading assets
          </p>
        )}
        {error && (
          <p className="studio-file-empty" role="alert">
            {error}
          </p>
        )}
        {assets
          .filter((a) => matches(a.name))
          .map((asset) => (
            <button
              key={asset.id}
              className="studio-file-row"
              aria-current={selected === asset.id ? 'page' : undefined}
              onClick={() => onSelect(asset.id)}
              title={asset.name}
            >
              <AssetThumb asset={asset} />
              <span>
                <strong>{asset.name}</strong>
                <small>{assetRoleName(asset)}</small>
              </span>
            </button>
          ))}
        {!loading && !error && !assets.length && (
          <p className="studio-file-empty">
            Add artwork or sound in the chat, then choose how to use it.
          </p>
        )}
        {!!assets.length && !assets.some((a) => matches(a.name)) && (
          <p className="studio-file-empty">No matching assets.</p>
        )}
        <h3>
          Source files <span>{files.length}</span>
        </h3>
        {files
          .filter((f) => matches(f.path))
          .map((file) => (
            <button
              className="studio-file-row"
              key={file.path}
              aria-current={selected === file.path ? 'page' : undefined}
              onClick={() => onSource(file.path)}
              title={file.path}
            >
              <Code2 size={15} />
              <span>{file.path}</span>
            </button>
          ))}
        {!files.some((f) => matches(f.path)) && (
          <p className="studio-file-empty">No matching source files.</p>
        )}
      </div>
    </nav>
  )
}

function AssetThumb({ asset }: { asset: GameAsset }) {
  return (
    <span
      className={`studio-asset-thumb ${asset.mimeType.startsWith('image/') ? 'is-image' : ''}`}
    >
      {asset.mimeType.startsWith('image/') ? (
        <img src={asset.url} alt="" loading="lazy" />
      ) : (
        <Music2 size={20} />
      )}
    </span>
  )
}

export function StudioAssetGallery({
  assets,
  loading,
  error,
  onOpen,
}: {
  assets: GameAsset[]
  loading: boolean
  error: string
  onOpen: (id: string) => void
}) {
  return (
    <section
      className="studio-asset-gallery"
      id="studio-surface-assets"
      role="tabpanel"
      aria-labelledby="studio-tab-assets"
    >
      <header>
        <Images size={19} />
        <div>
          <h2>Project assets</h2>
          <p>Artwork and sound used in your game.</p>
        </div>
        <span>{assets.length}</span>
      </header>
      {error && <p role="alert">{error}</p>}
      {loading && !assets.length ? (
        <p role="status">
          <Loader2 size={15} className="spin" /> Loading assets
        </p>
      ) : !assets.length ? (
        <div className="studio-assets-empty">
          <ImageIcon size={32} strokeWidth={1.25} />
          <h3>Make it your own</h3>
          <p>
            Drop an image or sound into the chat and choose a role. Your saved
            assets will appear here.
          </p>
        </div>
      ) : (
        <div className="studio-assets-grid">
          {assets.map((asset) => (
            <button
              key={asset.id}
              onClick={() => onOpen(asset.id)}
              title={`Open ${asset.name}`}
            >
              <AssetThumb asset={asset} />
              <strong>{asset.name}</strong>
              <small>{assetRoleName(asset)}</small>
            </button>
          ))}
        </div>
      )}
    </section>
  )
}

export function StudioWorkspaceTabs({
  selected,
  assets,
  opened,
  test,
  onSelect,
  onClose,
}: {
  selected: string
  assets: GameAsset[]
  opened: string[]
  test: boolean
  onSelect: (id: string) => void
  onClose: (id: string) => void
}) {
  const host = useRef<HTMLDivElement>(null)
  const tabs = [
    { id: 'game', name: 'Game', Icon: Gamepad2 },
    {
      id: 'assets',
      name: `Assets${assets.length ? ` (${assets.length})` : ''}`,
      Icon: Images,
    },
    { id: 'code', name: 'Source', Icon: Code2 },
    ...(test ? [{ id: 'test', name: 'Test Arena', Icon: Gamepad2 }] : []),
    ...opened.flatMap((id) => {
      const asset = assets.find((a) => a.id === id)
      return asset
        ? [
            {
              id,
              name: asset.name,
              Icon: asset.mimeType.startsWith('audio/') ? Music2 : ImageIcon,
            },
          ]
        : []
    }),
  ]
  const close = (id: string) => {
    onClose(id)
    if (selected === id)
      host.current?.querySelector<HTMLButtonElement>('[role="tab"]')?.focus()
  }
  return (
    <div
      ref={host}
      className="studio-workspace-tabs"
      role="tablist"
      aria-label="Project views"
      onKeyDown={(e) => {
        if (e.key === 'Delete' && opened.includes(selected)) {
          e.preventDefault()
          close(selected)
          return
        }
        const buttons = Array.from(
          host.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]') ||
            [],
        )
        const current = buttons.findIndex((b) => b === document.activeElement)
        let next = -1
        if (e.key === 'ArrowRight') next = (current + 1) % buttons.length
        if (e.key === 'ArrowLeft')
          next = (current - 1 + buttons.length) % buttons.length
        if (e.key === 'Home') next = 0
        if (e.key === 'End') next = buttons.length - 1
        if (next >= 0) {
          e.preventDefault()
          buttons[next]?.focus()
          buttons[next]?.click()
        }
      }}
    >
      {tabs.map(({ id, name, Icon }) => (
        <div
          className={`studio-workspace-tab ${selected === id ? 'is-active' : ''}`}
          key={id}
          role="presentation"
        >
          <button
            id={`studio-tab-${id}`}
            role="tab"
            aria-selected={selected === id}
            aria-controls={`studio-surface-${id}`}
            tabIndex={selected === id ? 0 : -1}
            onClick={() => onSelect(id)}
            title={name}
          >
            <Icon size={14} />
            <span>{name}</span>
          </button>
          {opened.includes(id) && (
            <button
              type="button"
              className="studio-close-asset"
              aria-label={`Close ${name}`}
              onClick={() => close(id)}
              tabIndex={selected === id ? 0 : -1}
            >
              <X size={12} />
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

export function StudioAssetPreview({
  asset,
  canEdit,
  onRevise,
  onRemove,
}: {
  asset: GameAsset
  canEdit: boolean
  onRevise: () => void
  onRemove: () => Promise<void>
}) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [removing, setRemoving] = useState(false)
  async function download() {
    try {
      const r = await fetch(asset.url)
      if (!r.ok) throw Error('Download failed. Please try again.')
      const url = URL.createObjectURL(await r.blob())
      const a = document.createElement('a')
      a.href = url
      a.download = asset.name
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed.')
    }
  }
  return (
    <section
      className="studio-asset-stage"
      role="tabpanel"
      id={`studio-surface-${asset.id}`}
      aria-labelledby={`studio-tab-${asset.id}`}
    >
      <header className="studio-asset-chrome">
        <span className="studio-asset-name">
          {asset.mimeType.startsWith('audio/') ? (
            <Music2 size={16} />
          ) : (
            <ImageIcon size={16} />
          )}
          <span>{asset.name}</span>
        </span>
        <div>
          {canEdit && (
            <button onClick={onRevise} title="Draft a change with your copilot">
              <Pencil size={14} /> Edit with Copilot
            </button>
          )}
          <button onClick={() => void download()}>
            <Download size={14} /> Download
          </button>
        </div>
      </header>
      {error && (
        <p className="studio-asset-error" role="alert">
          {error}
        </p>
      )}
      <div className="studio-asset-media">
        {asset.mimeType.startsWith('audio/') ? (
          <div className="studio-sound-preview">
            <Music2 size={42} strokeWidth={1.25} />
            <h2>{asset.name}</h2>
            <audio
              controls
              preload="metadata"
              src={asset.url}
              onError={() =>
                setError('This sound could not load. Try reopening it.')
              }
              aria-label={`Play ${asset.name}`}
            />
          </div>
        ) : (
          <>
            {loading && !failed && (
              <Loader2 size={22} className="spin studio-asset-loader" />
            )}
            {!failed ? (
              <img
                src={asset.url}
                alt={asset.name}
                onLoad={() => setLoading(false)}
                onError={() => {
                  setLoading(false)
                  setFailed(true)
                  setError('This image could not load. Try reopening it.')
                }}
              />
            ) : (
              <ImageIcon size={40} strokeWidth={1.25} />
            )}
          </>
        )}
      </div>
      <footer>
        <span>
          {assetRoleName(asset)}
          {asset.sizeBytes
            ? ` · ${Math.ceil(asset.sizeBytes / 1024).toLocaleString()} KB`
            : ''}
        </span>
        {canEdit && (
          <button
            disabled={removing}
            title="Remove from future changes. Saved versions keep this asset."
            onClick={() => {
              setRemoving(true)
              void onRemove()
                .catch((e) => setError(e.message))
                .finally(() => setRemoving(false))
            }}
          >
            <Trash2 size={13} />
            {removing ? 'Removing…' : 'Remove from project'}
          </button>
        )}
      </footer>
    </section>
  )
}
