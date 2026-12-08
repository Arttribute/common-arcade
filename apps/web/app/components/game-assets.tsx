'use client'
import { useEffect, useState } from 'react'
import { ImageIcon, Music2, X } from 'lucide-react'
import { arcade, ArcadeApiError } from '../../lib/api'
import type { GameAsset } from '../../lib/game-assets'

export function GameAssets({
  projectId,
  revision,
  refreshKey,
  canEdit,
}: {
  projectId: string
  revision?: number
  refreshKey?: number
  canEdit: boolean
}) {
  const [assets, setAssets] = useState<GameAsset[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void arcade<{ assets: GameAsset[] }>(`projects/${projectId}/assets`)
      .then((result) => {
        if (active) {
          setAssets(result.assets)
          setError('')
        }
      })
      .catch((e) => {
        if (active)
          setError(
            e instanceof ArcadeApiError && e.status === 404 ? '' : e.message,
          )
      })
    return () => {
      active = false
    }
  }, [projectId, revision, refreshKey])
  return (
    <section className="studio-section" aria-label="Game assets">
      <div className="studio-section-label">
        <ImageIcon size={13} />
        Game assets
      </div>
      <p className="studio-help">
        Drop artwork or sound into the chat and choose how to use it. Saved
        assets are reused across changes.
      </p>
      {error && (
        <p role="alert" className="studio-help">
          {error}
        </p>
      )}
      {assets.map((asset) => (
        <div
          key={asset.id}
          style={{
            display: 'flex',
            gap: 8,
            alignItems: 'center',
            padding: '6px 0',
          }}
        >
          {asset.mimeType.startsWith('image/') ? (
            <img
              src={asset.url}
              alt=""
              width={40}
              height={40}
              style={{ objectFit: 'contain', borderRadius: 5 }}
            />
          ) : (
            <Music2 size={20} />
          )}
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', overflowWrap: 'anywhere' }}>
              {asset.name}
            </span>
            <small>{asset.role.replace('-', ' ')}</small>
          </span>
          {canEdit && (
            <button
              type="button"
              aria-label={`Remove ${asset.name} from project`}
              title="Remove from future changes. Saved versions keep their assets."
              onClick={() => {
                void arcade(
                  `projects/${projectId}/assets/${asset.id}`,
                  undefined,
                  'DELETE',
                )
                  .then(() =>
                    setAssets((all) => all.filter((a) => a.id !== asset.id)),
                  )
                  .catch((e) => setError(e.message))
              }}
            >
              <X size={13} />
            </button>
          )}
        </div>
      ))}
    </section>
  )
}
