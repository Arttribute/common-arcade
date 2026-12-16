import { Loader2 } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'
import { Brand } from './brand'

export function StudioOpening({
  title,
  error,
  action,
}: {
  title?: string
  error?: string
  action?: ReactNode
}) {
  return (
    <main className="arcade studio-workspace studio-opening" id="main">
      <nav className="studio-rail" aria-label="Studio navigation">
        <Link href="/studio" className="rail-brand" aria-label="Back to Studio">
          <Brand size={26} />
        </Link>
      </nav>
      <section className="studio-opening-stage" aria-label="Game workspace">
        <div className="studio-opening-message">
          {error ? (
            <p role="status">{error}</p>
          ) : (
            <p role="status">
              <Loader2 size={18} className="spin" aria-hidden />
              {title ? `Opening ${title}…` : 'Opening your game…'}
            </p>
          )}
          {action}
        </div>
      </section>
    </main>
  )
}
