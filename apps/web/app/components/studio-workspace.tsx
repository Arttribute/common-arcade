'use client'

import type { StudioProject } from '@common-arcade/protocol'
import { lazy, Suspense, useEffect, useState } from 'react'
import { ArcadeApiError } from '../../lib/api'
import { loadStudioProject, useStudioAccount } from '../../lib/studio-data'
import { StudioOpening } from './studio-opening'
import type { GameStudioProps } from './game-studio'

const loadWorkspace = () => import('./game-studio')
const GameStudio = lazy(() =>
  loadWorkspace().then(({ GameStudio }) => ({
    default: GameStudio,
  })),
)

export function preloadStudioWorkspace() {
  void loadWorkspace().catch(() => undefined)
}

export function StudioWorkspace(
  props: Omit<GameStudioProps, 'initialProject' | 'user'>,
) {
  const { user, error, refresh } = useStudioAccount()
  if (user === null)
    return (
      <StudioOpening
        error="Sign in to open your game."
        action={
          <a
            className="ui-button"
            href={`/api/auth/login?next=/studio/${props.projectId}`}
          >
            Sign in
          </a>
        }
      />
    )
  if (!user)
    return (
      <StudioOpening
        error={error}
        action={
          error && (
            <button
              className="ui-button"
              type="button"
              onClick={() => void refresh()}
            >
              Try again
            </button>
          )
        }
      />
    )
  return (
    <OpenProject key={`${user.id}:${props.projectId}`} {...props} user={user} />
  )
}

function OpenProject({
  projectId,
  user,
  ...props
}: Omit<GameStudioProps, 'initialProject'>) {
  const [project, setProject] = useState<StudioProject>()
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let active = true
    preloadStudioWorkspace()
    void loadStudioProject(user.id, projectId).then(
      (data) => {
        if (active) setProject(data)
      },
      (cause: unknown) => {
        if (!active) return
        setError(
          cause instanceof ArcadeApiError && [403, 404].includes(cause.status)
            ? 'This game is unavailable to your account.'
            : 'Could not open your game.',
        )
      },
    )
    return () => {
      active = false
    }
  }, [projectId, user.id, attempt])

  if (!project)
    return (
      <StudioOpening
        error={error}
        action={
          error && (
            <button
              className="ui-button"
              type="button"
              onClick={() => {
                setError('')
                setAttempt((previous) => previous + 1)
              }}
            >
              Try again
            </button>
          )
        }
      />
    )

  return (
    <Suspense fallback={<StudioOpening title={project.document.title} />}>
      <GameStudio
        key={JSON.stringify([props.initialSession, props.initialRunId])}
        {...props}
        projectId={projectId}
        user={user}
        initialProject={project}
      />
    </Suspense>
  )
}
