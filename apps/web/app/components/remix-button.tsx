'use client'

import { useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { GitFork } from 'lucide-react'
import { arcade, ArcadeApiError } from '../../lib/api'
import { sessionFetch } from '../../lib/session-client'
import './remix-button.css'

export function RemixButton({ releaseId }: { releaseId: string }) {
  const router = useRouter()
  const locked = useRef(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  function signIn() {
    window.location.assign(
      `/api/auth/login?next=${encodeURIComponent(`/remix/${releaseId}`)}`,
    )
  }
  async function remix() {
    if (locked.current) return
    locked.current = true
    setBusy(true)
    setError('')
    try {
      const response = await sessionFetch('/api/auth/session')
      const session = await response.json()
      if (!response.ok)
        throw new Error(
          session.detail ?? 'Could not check your login. Please retry.',
        )
      if (!session.user) {
        signIn()
        return
      }
      const project = await arcade<{
        id: string
        forkedFrom?: { releaseId: string }
      }>(`studio/releases/${encodeURIComponent(releaseId)}/fork`, {
        copy: true,
      })
      if (project.forkedFrom?.releaseId !== releaseId)
        throw new Error('Could not create a separate copy. Please try again.')
      router.push(`/studio/${encodeURIComponent(project.id)}`)
    } catch (cause) {
      if (cause instanceof ArcadeApiError && cause.status === 401) {
        signIn()
        return
      }
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not create your remix. Please retry.',
      )
      locked.current = false
      setBusy(false)
    }
  }
  return (
    <div className="game-remix-action">
      <button
        type="button"
        className="secondary game-remix-button"
        onClick={() => void remix()}
        disabled={busy}
      >
        <GitFork size={16} aria-hidden />{' '}
        {busy ? 'Creating your copy…' : 'Remix game'}
      </button>
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
    </div>
  )
}
