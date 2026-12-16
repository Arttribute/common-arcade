'use client'
import * as PopoverPrimitive from '@radix-ui/react-popover'
import { Check, ChevronsUpDown, FolderClosed, Plus, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { StudioProject } from '@common-arcade/protocol'
import { GameArtwork } from './game-artwork'
import { useStudioOverview, warmStudioProject } from '../../lib/studio-data'

/**
 * The Studio project switcher, matching the agent switcher in Agent Commons:
 * the open project's artwork and name in the toolbar, and a searchable popover
 * to jump to another one.
 *
 * It replaces both the plain toolbar title and the <select> that used to sit in
 * the Project panel — the title was stated twice and only one of the two could
 * actually switch projects.
 */
export function ProjectSwitcher({
  current,
  variant = 'toolbar',
  accountId,
  disabled = false,
  disabledReason,
  onCreate,
}: {
  current?: StudioProject
  variant?: 'toolbar' | 'pill' | 'icon'
  accountId: string
  disabled?: boolean
  disabledReason?: string
  onCreate?: () => void
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { data, error, retry } = useStudioOverview(open ? accountId : undefined)
  const title = current?.document.title || 'New game'
  const filtered = useMemo(() => {
    const projects = data?.projects ?? []
    const needle = query.trim().toLowerCase()
    if (!needle) return projects
    return projects.filter((project) =>
      project.document.title.toLowerCase().includes(needle),
    )
  }, [data, query])
  return (
    <PopoverPrimitive.Root open={open} onOpenChange={setOpen}>
      <PopoverPrimitive.Trigger asChild>
        <button
          type="button"
          className={
            variant === 'toolbar'
              ? 'project-switcher-trigger'
              : `studio-chat-project is-${variant}`
          }
          aria-label={
            variant === 'toolbar' ? undefined : `Switch project: ${title}`
          }
          disabled={disabled}
          title={disabled ? disabledReason : 'Switch project'}
        >
          {variant === 'toolbar' ? (
            <span className="project-switcher-art" aria-hidden>
              <GameArtwork title={title} src={current?.document.thumbnail} />
            </span>
          ) : (
            <FolderClosed
              size={variant === 'icon' ? 16 : 14}
              strokeWidth={1.75}
              aria-hidden
            />
          )}
          {variant !== 'icon' && (
            <span className="project-switcher-name">{title}</span>
          )}
          {variant === 'toolbar' && <ChevronsUpDown size={14} aria-hidden />}
        </button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        {/* Radix portals to document.body, outside the `.arcade` shell, so the
            surface carries the class itself to inherit the app's tokens. */}
        <PopoverPrimitive.Content
          className="arcade project-switcher-popover"
          align="start"
          side={variant === 'pill' ? 'top' : 'bottom'}
          sideOffset={6}
        >
          <div className="project-switcher-search">
            <Search size={14} aria-hidden />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Switch project…"
              aria-label="Search your projects"
            />
          </div>
          <div className="project-switcher-list">
            {!data ? (
              error ? (
                <button className="ui-button" type="button" onClick={retry}>
                  Retry loading projects
                </button>
              ) : (
                <p className="project-switcher-empty" role="status">
                  Loading projects…
                </p>
              )
            ) : filtered.length === 0 ? (
              <p className="project-switcher-empty">No projects found</p>
            ) : (
              filtered.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  className="project-switcher-item"
                  aria-current={project.id === current?.id}
                  onClick={() => {
                    setOpen(false)
                    if (project.id !== current?.id) {
                      warmStudioProject(project.id)
                      router.push(`/studio/${project.id}`)
                    }
                  }}
                >
                  <span className="project-switcher-art" aria-hidden>
                    <GameArtwork
                      title={project.document.title}
                      src={project.document.thumbnail}
                    />
                  </span>
                  <span className="project-switcher-item-copy">
                    <strong>{project.document.title}</strong>
                    <small>
                      Revision {project.revision} ·{' '}
                      {new Date(project.updatedAt).toLocaleDateString()}
                    </small>
                  </span>
                  {project.id === current?.id ? (
                    <Check size={15} aria-hidden />
                  ) : null}
                </button>
              ))
            )}
          </div>
          {onCreate ? (
            <button
              type="button"
              className="project-switcher-create"
              onClick={() => {
                setOpen(false)
                onCreate()
              }}
            >
              <Plus size={14} aria-hidden />
              New game
            </button>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  )
}
