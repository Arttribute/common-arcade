'use client'

import { usePathname, useSearchParams } from 'next/navigation'
import { useStudioAccount, useStudioOverview } from '../../lib/studio-data'
import { StudioLinkIndicator, StudioProjectLink } from './studio-project-link'

export function SidebarRecents() {
  const path = usePathname()
  const search = useSearchParams()
  const account = useStudioAccount()
  const { data, error, retry } = useStudioOverview(account.user?.id)
  if (account.user === null) return null

  const here = `${path}?${search.toString()}`
  return (
    <section className="sidebar-recents" aria-label="Recent Studio sessions">
      <div className="sidebar-recents-label">Recents</div>
      <div className="sidebar-recents-list">
        {!data ? (
          error || account.error ? (
            <button
              type="button"
              className="sidebar-recent"
              onClick={account.user ? retry : () => void account.refresh()}
            >
              Retry loading Recents
            </button>
          ) : (
            <div role="status" aria-label="Loading recent sessions">
              {[0, 1, 2].map((index) => (
                <span
                  key={index}
                  className="sidebar-recents-skeleton"
                  style={{ opacity: 1 - index * 0.25 }}
                  aria-hidden
                />
              ))}
            </div>
          )
        ) : data.recents.length === 0 ? (
          <p className="sidebar-recents-empty">
            Your Studio conversations and playtests will appear here.
          </p>
        ) : (
          data.recents.map((recent) => {
            const params =
              recent.kind === 'conversation'
                ? new URLSearchParams({
                    session: recent.id,
                    agent: recent.agentId,
                  })
                : new URLSearchParams({ run: recent.id })
            const href = `/studio/${recent.projectId}?${params}`
            return (
              <StudioProjectLink
                key={`${recent.kind}:${recent.id}`}
                projectId={recent.projectId}
                href={href}
                className="sidebar-recent"
                aria-current={here === href ? 'page' : undefined}
                title={recent.title}
              >
                {recent.title}
                <StudioLinkIndicator />
              </StudioProjectLink>
            )
          })
        )}
      </div>
    </section>
  )
}
