'use client'

import Link from 'next/link'
import { useRef, useState } from 'react'
import { ArrowLeft, Expand, Gamepad2, RotateCcw } from 'lucide-react'
import './solo-player.css'
import { RemixButton } from './remix-button'

export function SoloPlayer({
  title,
  gameId,
  html,
  remixReleaseId,
}: {
  title: string
  gameId: string
  html: string
  remixReleaseId?: string
}) {
  const [round, setRound] = useState(0)
  const [notice, setNotice] = useState('')
  const player = useRef<HTMLDivElement>(null)
  const frame = useRef<HTMLIFrameElement>(null)
  async function fullscreen() {
    try {
      if (document.fullscreenElement) await document.exitFullscreen()
      else await player.current?.requestFullscreen()
    } catch {
      setNotice('Fullscreen is unavailable in this browser.')
    }
  }
  return (
    <div className="solo-player" ref={player}>
      <header className="solo-player-toolbar">
        <Link
          href={`/games/${encodeURIComponent(gameId)}`}
          aria-label="Back to game details"
          title="Back to game details"
        >
          <ArrowLeft size={17} />
        </Link>
        <h1>{title}</h1>
        <span className="solo-player-label">
          <Gamepad2 size={14} /> Solo
        </span>
        <div className="solo-player-controls">
          {remixReleaseId && <RemixButton releaseId={remixReleaseId} />}
          <button
            onClick={() => setRound((value) => value + 1)}
            title="Restart game"
            aria-label="Restart game"
          >
            <RotateCcw size={16} />
            <span>Restart</span>
          </button>
          <button
            onClick={() => void fullscreen()}
            title="Fullscreen"
            aria-label="Fullscreen"
          >
            <Expand size={16} />
          </button>
        </div>
      </header>
      {notice && (
        <p className="solo-player-notice" role="status">
          {notice}
        </p>
      )}
      <iframe
        key={round}
        ref={frame}
        title={`${title} solo game`}
        srcDoc={html}
        sandbox="allow-scripts allow-pointer-lock"
        allow="autoplay; fullscreen; gamepad"
        allowFullScreen
        referrerPolicy="no-referrer"
        onLoad={() => frame.current?.focus()}
      />
    </div>
  )
}
