'use client'
import type { GameAttachment } from '../../lib/game-assets'
import { Header } from './header'
import { PageHeader } from './page-header'
import { GameArtwork } from './game-artwork'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ArrowUpRight, ChevronRight, Plus, SquareTerminal } from 'lucide-react'
import type { StudioProject } from '@common-arcade/protocol'
import { ArcadeComposer, useArcadeIdentity } from './studio-composer'
import { arcade } from '../../lib/api'
import { ExternalAgentDialog } from './external-agent-dialog'
import { StudioProjectLink, StudioLinkIndicator } from './studio-project-link'
import { preloadStudioWorkspace } from './studio-workspace'
import {
  rememberNewStudioProject,
  useStudioAccount,
  useStudioOverview,
} from '../../lib/studio-data'

export function StudioHome() {
  const account = useStudioAccount()
  const identity = useArcadeIdentity(account.user, account.error)
  const router = useRouter()
  const {
    data,
    error: overviewError,
    retry,
  } = useStudioOverview(account.user?.id)
  const [agentId, setAgentId] = useState(''),
    [prompt, setPrompt] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    if (identity.copilotId)
      setAgentId((current) => current || identity.copilotId)
  }, [identity.copilotId])
  async function create(
    attachments: GameAttachment[],
    generate = true,
    model?: { provider: string; modelId: string },
  ) {
    if (!account.user) return
    preloadStudioWorkspace()
    setBusy(true)
    setError('')
    try {
      const project = await arcade<StudioProject>('projects', {})
      rememberNewStudioProject(account.user.id, project)
      // The workspace runs the build, so the creator watches their game take
      // shape in the studio instead of waiting on this page for it to appear.
      sessionStorage.setItem(
        `arcade-prompt:${project.id}`,
        generate
          ? JSON.stringify({ message: prompt, agentId, attachments, model })
          : '',
      )
      router.push(`/studio/${project.id}`)
    } catch (e) {
      setError(
        e instanceof Error ? e.message : 'Could not create your project.',
      )
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="arcade studio-home" id="main">
      <Header />
      <PageHeader title="Studio" description="Create and manage your games." />
      <section className="studio-home-create">
        <h2>What shall we play?</h2>
        <p>
          Create a game or simulation with your Commons agents.
          <br />
          Imagine it. Build it. Make it yours.
        </p>
        <ArcadeComposer
          value={prompt}
          onChange={setPrompt}
          identity={{ ...identity, copilotId: agentId }}
          onAgentChange={setAgentId}
          busy={busy}
          onSubmit={(attachments, model) =>
            void create(attachments, true, model)
          }
        />
        {busy && (
          <p role="status" className="studio-thinking">
            Opening your workspace…
          </p>
        )}
        {error && <p role="alert">{error}</p>}
        <ExternalAgentDialog
          signedIn={!!identity.user}
          trigger={
            <button type="button" className="studio-external-agent-trigger">
              <SquareTerminal size={14} aria-hidden />
              Build with Claude Code, Codex or your own agent
            </button>
          }
        />
        {!identity.user && !identity.loading && (
          <a
            className="ac-button ac-button-primary"
            href="/api/auth/login?next=/studio"
          >
            Continue with Commons
          </a>
        )}
        <div className="studio-home-suggestions">
          {[
            'A neon racing game with drifting',
            'A cooperative space adventure',
            'A tactical card duel',
          ].map((idea) => (
            <button key={idea} onClick={() => setPrompt(idea)} disabled={busy}>
              {idea}
              <ArrowUpRight size={12} />
            </button>
          ))}
        </div>
      </section>
      {account.user !== null && (
        <section className="studio-games">
          <div className="studio-games-heading">
            <h2>Your games</h2>
            <button
              className="ui-button"
              disabled={busy || !account.user}
              onClick={() => void create([], false)}
            >
              <Plus size={14} aria-hidden />
              Blank project
            </button>
          </div>
          {data?.projects.length ? (
            <div className="studio-games-list">
              {data.projects.map((p) => (
                <StudioProjectLink
                  href={`/studio/${p.id}`}
                  projectId={p.id}
                  key={p.id}
                  className="studio-game-row"
                >
                  <span className="studio-game-icon" aria-hidden>
                    <GameArtwork
                      title={p.document.title}
                      src={p.document.thumbnail}
                    />
                  </span>
                  <span className="studio-game-copy">
                    <strong>{p.document.title}</strong>
                    <small>
                      {p.document.description || 'Ready for your next idea.'}
                    </small>
                  </span>
                  <StudioLinkIndicator>
                    <ChevronRight
                      size={16}
                      className="studio-game-chevron"
                      aria-hidden
                    />
                  </StudioLinkIndicator>
                </StudioProjectLink>
              ))}
            </div>
          ) : data ? (
            <p className="studio-games-empty">
              Your saved games will appear here.
            </p>
          ) : overviewError || account.error ? (
            <div className="studio-games-empty" role="status">
              <p>Could not load your games.</p>
              <button
                type="button"
                className="ui-button"
                onClick={account.user ? retry : () => void account.refresh()}
              >
                Try again
              </button>
            </div>
          ) : (
            <div
              className="studio-games-list"
              role="status"
              aria-label="Loading your games"
            >
              {[0, 1, 2, 3].map((row) => (
                <div
                  className="studio-game-row studio-game-placeholder"
                  key={row}
                  aria-hidden
                >
                  <span className="studio-game-icon" />
                  <span className="studio-game-copy">
                    <span />
                    <span />
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </main>
  )
}
