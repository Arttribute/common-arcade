'use client'
import { useEffect, useRef, useState } from 'react'
import { arcade, ArcadeApiError } from '../../lib/api'
import type { GameAsset } from '../../lib/game-assets'
const EMPTY_ASSETS: GameAsset[] = []

export function useProjectAssets(
  projectId?: string,
  revision?: number,
  refreshKey?: number,
) {
  const currentProjectId = useRef(projectId)
  currentProjectId.current = projectId
  const [bundle, setBundle] = useState<{
    projectId?: string
    assets: GameAsset[]
  }>({ assets: [] })
  const assets = bundle.projectId === projectId ? bundle.assets : EMPTY_ASSETS
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    if (!projectId) {
      setBundle({ assets: [] })
      return
    }
    setLoading(true)
    setError('')
    void arcade<{ assets: GameAsset[] }>(`projects/${projectId}/assets`)
      .then((result) => {
        if (active) {
          setBundle({ projectId, assets: result.assets })
          setError('')
        }
      })
      .catch((e) => {
        if (active)
          setError(
            e instanceof ArcadeApiError && e.status === 404 ? '' : e.message,
          )
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [projectId, revision, refreshKey])
  async function remove(id: string) {
    if (!projectId) return
    await arcade(`projects/${projectId}/assets/${id}`, undefined, 'DELETE')
    setBundle((current) =>
      current.projectId === projectId
        ? {
            ...current,
            assets: current.assets.filter((asset) => asset.id !== id),
          }
        : current,
    )
  }
  function add(targetProjectId: string, asset: GameAsset) {
    if (currentProjectId.current !== targetProjectId) return
    setBundle((current) => ({
      projectId: targetProjectId,
      assets: [
        ...(current.projectId === targetProjectId ? current.assets : []).filter(
          (item) => item.id !== asset.id,
        ),
        asset,
      ],
    }))
  }
  return { assets, loading, error, remove, add }
}
