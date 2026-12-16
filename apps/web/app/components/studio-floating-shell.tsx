'use client'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react'
import {
  ChevronDown,
  Code2,
  Gamepad2,
  ImageIcon,
  Images,
  Music2,
  X,
} from 'lucide-react'
import type { GameAsset } from '../../lib/game-assets'
import { AgentAvatar, type SelectableAgent } from './agent-select'

const chatWidthKey = 'commons.canvas.chatWidth'
const clampWidth = (width: number) =>
  Math.max(340, Math.min(620, Math.round(width)))

export function StudioFloatingShell({
  toolbar,
  left,
  right,
  details,
  dock,
  bottom,
  children,
  chatOpen,
  chatDocked,
  agent,
  noteCount = 0,
  working = false,
  onChat,
  className = '',
  leftWidth = 330,
}: {
  toolbar: ReactNode
  left?: ReactNode
  right?: ReactNode
  details?: ReactNode
  dock: ReactNode
  bottom?: ReactNode
  children: ReactNode
  chatOpen: boolean
  chatDocked: boolean
  agent?: SelectableAgent
  noteCount?: number
  working?: boolean
  onChat: () => void
  className?: string
  leftWidth?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const shell = useRef<HTMLDivElement>(null)
  const [height, setHeight] = useState(180)
  const [width, setWidth] = useState(400)
  const drag = useRef<{ x: number; width: number } | null>(null)
  useEffect(() => {
    try {
      const value = Number(localStorage.getItem(chatWidthKey))
      if (value > 0 && Number.isFinite(value)) setWidth(clampWidth(value))
    } catch {
      // Storage is optional in private browsing.
    }
  }, [])
  function resize(value: number, save = false) {
    const next = clampWidth(value)
    setWidth(next)
    if (save) {
      try {
        localStorage.setItem(chatWidthKey, String(next))
      } catch {
        // Keep the width for this visit.
      }
    }
  }
  useEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver((entries) => {
      const value = entries[0]?.contentRect.height
      if (value && value > 0) setHeight(value)
    })
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    const close = (event: PointerEvent) =>
      shell.current
        ?.querySelectorAll<HTMLDetailsElement>('details[open]')
        .forEach((detail) => {
          if (!detail.contains(event.target as Node)) detail.open = false
        })
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  return (
    <div
      ref={shell}
      className={`ac-canvas studio-floating-canvas ${className}`}
      data-chat-open={chatOpen}
      data-chat-docked={chatDocked}
      style={
        {
          '--studio-chat-width': `${width}px`,
          '--studio-files-width': `${leftWidth}px`,
          '--studio-composer-height': `${height}px`,
        } as CSSProperties
      }
    >
      <div className="studio-artifact-canvas">
        <section
          className="ac-canvas-center"
          aria-label="Game and asset canvas"
        >
          {children}
          {bottom && (
            <section className="ac-canvas-bottom" aria-label="Diagnostics">
              {bottom}
            </section>
          )}
        </section>
      </div>
      <header className="studio-floating-toolbar">{toolbar}</header>
      {left && (
        <aside className="studio-floating-files" aria-label="Project panel">
          {left}
        </aside>
      )}
      {details}
      {right && (
        <aside
          className="studio-floating-chat"
          aria-label={
            agent ? `Chat with ${agent.name}` : 'Copilot conversation'
          }
        >
          <div
            className="studio-chat-resize"
            role="separator"
            tabIndex={0}
            aria-label="Resize chat"
            aria-orientation="vertical"
            aria-valuemin={340}
            aria-valuemax={620}
            aria-valuenow={width}
            onPointerDown={(event) => {
              if (event.button !== 0) return
              event.currentTarget.setPointerCapture(event.pointerId)
              drag.current = { x: event.clientX, width }
            }}
            onPointerMove={(event) => {
              if (drag.current)
                resize(drag.current.width + drag.current.x - event.clientX)
            }}
            onPointerUp={(event) => {
              if (drag.current)
                resize(
                  drag.current.width + drag.current.x - event.clientX,
                  true,
                )
              drag.current = null
            }}
            onLostPointerCapture={() => {
              drag.current = null
            }}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
                return
              event.preventDefault()
              resize(width + (event.key === 'ArrowLeft' ? 20 : -20), true)
            }}
          />
          {right}
        </aside>
      )}
      <div ref={ref} className="studio-composer-dock">
        {dock}
      </div>
      {!chatOpen && !chatDocked && (
        <button
          type="button"
          className="studio-reopen-chat"
          aria-label={`Chat with ${agent?.name || 'Copilot'}`}
          title={
            working
              ? 'Copilot is working…'
              : `Chat with ${agent?.name || 'Copilot'}`
          }
          data-working={working}
          onClick={() => {
            onChat()
            requestAnimationFrame(() =>
              ref.current?.querySelector('textarea')?.focus(),
            )
          }}
        >
          <AgentAvatar
            agent={agent ?? { agentId: '', name: 'Copilot' }}
            size={44}
          />
          {noteCount > 0 && (
            <span className="studio-chat-notes">{noteCount}</span>
          )}
        </button>
      )}
    </div>
  )
}

export function StudioChromeGroup({ children }: { children: ReactNode }) {
  return <div className="studio-chrome-group">{children}</div>
}

export function StudioFloatingPanel({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  return (
    <section
      className="studio-floating-detail"
      aria-label={title}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <header>
        <strong>{title}</strong>
        <button
          aria-label={`Close ${title.toLowerCase()}`}
          title="Close"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </header>
      <div>{children}</div>
    </section>
  )
}

export function StudioArtifactPicker({
  title,
  assets,
  selected,
  onSelect,
  projectPicker,
  canEdit,
  onRemove,
  onDownload,
}: {
  title: string
  assets: GameAsset[]
  selected: string
  onSelect: (id: string) => void
  projectPicker: ReactNode
  canEdit: boolean
  onRemove: () => void
  onDownload: () => void
}) {
  const ref = useRef<HTMLDetailsElement>(null)
  const asset = assets.find((a) => a.id === selected)
  const name =
    asset?.name ||
    (selected === 'code'
      ? `${title} · source`
      : selected === 'assets'
        ? 'Project assets'
        : title)
  const Icon = asset
    ? asset.mimeType.startsWith('audio/')
      ? Music2
      : ImageIcon
    : selected === 'code'
      ? Code2
      : Gamepad2
  function choose(id: string) {
    onSelect(id)
    if (ref.current) ref.current.open = false
  }
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!ref.current?.contains(event.target as Node) && ref.current)
        ref.current.open = false
    }
    document.addEventListener('pointerdown', close)
    return () => document.removeEventListener('pointerdown', close)
  }, [])
  return (
    <details
      ref={ref}
      className="studio-artifact-picker"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && ref.current) {
          ref.current.open = false
          ref.current.querySelector('summary')?.focus()
        }
      }}
    >
      <summary aria-label={`Open file: ${name}`} title="Choose game or asset">
        <Icon size={17} />
        <span>{name}</span>
        <ChevronDown size={14} />
      </summary>
      <div
        className="studio-artifact-menu"
        aria-label="Game and project assets"
      >
        <button
          onClick={() => choose('game')}
          aria-current={selected === 'game' ? 'page' : undefined}
        >
          <Gamepad2 size={16} />
          <span>{title}</span>
          <small>Game</small>
        </button>
        {assets.map((a) => (
          <button
            key={a.id}
            onClick={() => choose(a.id)}
            aria-current={selected === a.id ? 'page' : undefined}
          >
            {a.mimeType.startsWith('audio/') ? (
              <Music2 size={16} />
            ) : (
              <ImageIcon size={16} />
            )}
            <span>{a.name}</span>
          </button>
        ))}
        <hr />
        <button onClick={() => choose('assets')}>
          <Images size={16} /> {assets.length ? 'All assets' : 'Add assets'}{' '}
          <small>{assets.length}</small>
        </button>
        <button onClick={() => choose('code')}>
          <Code2 size={16} /> Game source
        </button>
        {asset && (
          <>
            <hr />
            <button
              onClick={() => {
                onDownload()
                if (ref.current) ref.current.open = false
              }}
            >
              Download asset
            </button>
            {canEdit && (
              <button
                title="Saved versions keep their assets"
                onClick={() => {
                  onRemove()
                  if (ref.current) ref.current.open = false
                }}
              >
                Remove from project
              </button>
            )}
          </>
        )}
        <hr />
        <div className="studio-project-picker-slot">{projectPicker}</div>
      </div>
    </details>
  )
}
