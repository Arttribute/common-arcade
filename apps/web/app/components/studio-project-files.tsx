'use client'
import { useState } from 'react'
import {
  Code2,
  Gamepad2,
  ImageIcon,
  Images,
  Loader2,
  Music2,
  Search,
} from 'lucide-react'
import type { GameAsset } from '../../lib/game-assets'
import {
  StudioAssetActions,
  type StudioAssetActionsProps,
} from './studio-asset-actions'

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
            No artwork or sound has been added yet.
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
  actions,
}: {
  assets: GameAsset[]
  loading: boolean
  error: string
  onOpen: (id: string) => void
  actions?: StudioAssetActionsProps
}) {
  const content =
    loading && !assets.length ? (
      <p role="status">
        <Loader2 size={15} className="spin" /> Loading assets
      </p>
    ) : !assets.length ? (
      actions ? null : (
        <div className="studio-assets-empty">
          <ImageIcon size={32} strokeWidth={1.25} />
          <h3>No assets yet</h3>
          <p>Artwork and sound for this game will appear here.</p>
        </div>
      )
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
    )
  return (
    <section
      className="studio-asset-gallery"
      id="studio-surface-assets"
      role="region"
      aria-label="Project assets"
    >
      <header>
        <Images size={19} />
        <div>
          <h2>Project assets</h2>
          <p>Artwork and sound for your game.</p>
        </div>
        <span>{assets.length}</span>
      </header>
      {error && <p role="alert">{error}</p>}
      {actions ? (
        <StudioAssetActions {...actions} empty={!assets.length}>
          {content}
        </StudioAssetActions>
      ) : (
        content
      )}
    </section>
  )
}

export async function downloadGameAsset(asset: GameAsset) {
  const response = await fetch(asset.url)
  if (!response.ok) throw new Error('Download failed. Please try again.')
  const url = URL.createObjectURL(await response.blob())
  const link = document.createElement('a')
  link.href = url
  link.download = asset.name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

export function StudioAssetPreview({
  asset,
  zoom = 1,
}: {
  asset: GameAsset
  zoom?: number
}) {
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  return (
    <section
      className="studio-asset-stage"
      role="region"
      aria-label={asset.name}
    >
      {error && (
        <p className="studio-asset-error" role="alert">
          {error}
        </p>
      )}
      <div
        className="studio-asset-media"
        style={
          zoom > 1
            ? { alignItems: 'flex-start', justifyContent: 'flex-start' }
            : undefined
        }
      >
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
                style={{
                  visibility: loading ? 'hidden' : 'visible',
                  transform: `scale(${zoom})`,
                  transformOrigin: zoom > 1 ? 'top left' : 'center',
                }}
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
    </section>
  )
}
