'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  MessageSquare,
  ShieldCheck,
  Monitor,
  Check,
  ChevronRight,
} from 'lucide-react'
import {
  arcade,
  ArcadeApiError,
  copilotPollPace,
  type CopilotActivity,
  type CopilotJob,
} from '../../lib/api'
import { getSessionAccount } from '../../lib/session-client'
import { invalidateStudioOverview } from '../../lib/studio-data'
import { errorMessage } from '../../lib/error-message'
import { Select, SelectOption } from './ui/select'
import { SwitchField } from './ui/switch'
import { Field } from './ui/field'
import type { StudioProject } from '@common-arcade/protocol'
import type { GameAsset } from '../../lib/game-assets'

type Message = { role: 'user' | 'assistant'; text: string; sessionId?: string }
type Conversation = {
  sessionId: string
  agentId: string
  title?: string
  createdAt: string
  activeJobId?: string
  messages?: Message[]
}
type Change = {
  id: string
  sessionId: string
  buildId?: string
  tool: string
  args?: unknown
  baseRevision: number
  status: string
  result?: { error?: unknown; revision?: number; asset?: GameAsset }
}
export type ReviewedChange = Change & { project?: StudioProject }
const approvalCheckDelays = [1000, 2000, 4000, 8000, 12000, 16000]
export type ApprovalMode = 'manual' | 'automatic' | 'read-only'

export function useProjectCopilot(
  projectId: string,
  agentId: string,
  onMessages: (messages: Message[]) => void,
  initialSessionId?: string,
) {
  // A deep-linked conversation wins over the remembered one, once.
  const pendingInitial = useRef(initialSessionId)
  const [sessions, setSessions] = useState<Conversation[]>([])
  const [sessionId, setSessionId] = useState('')
  const [changes, setChanges] = useState<Change[]>([])
  const [loading, setLoading] = useState(true)
  const [activeJobId, setActiveJobId] = useState('')
  const [recoveredActivity, setRecoveredActivity] = useState<CopilotActivity[]>(
    [],
  )
  const [recoveredReply, setRecoveredReply] = useState('')
  const [recoveredRevision, setRecoveredRevision] = useState(0)
  const [error, setError] = useState('')
  const [jobError, setJobError] = useState('')
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>('manual')
  const [computerEnabled, setComputerEnabled] = useState(false)
  const storageKey = `arcade-copilot:${projectId}:${agentId}`
  const rememberSession = useCallback(
    (id: string) => {
      setSessionId(id)
      try {
        sessionStorage.setItem(storageKey, id)
      } catch {}
    },
    [storageKey],
  )
  const generation = useRef(0)
  const messages = useRef(onMessages)
  messages.current = onMessages
  const refresh = useCallback(async () => {
    const current = generation.current
    const [history, proposals] = await Promise.all([
      arcade<{ sessions: Conversation[] }>(
        `projects/${projectId}/copilot-sessions`,
      ),
      arcade<{ changes: Change[] }>(
        `projects/${projectId}/copilot-changes?review=1`,
      ),
    ])
    if (current !== generation.current) return
    setSessions(history.sessions)
    setChanges(proposals.changes)
  }, [projectId])
  const choose = useCallback(
    async (id = '') => {
      const current = ++generation.current
      setLoading(true)
      setError('')
      setJobError('')
      try {
        let selected = id
        if (!selected && pendingInitial.current) {
          selected = pendingInitial.current
          pendingInitial.current = undefined
        }
        if (!selected) {
          try {
            selected = sessionStorage.getItem(storageKey) ?? ''
          } catch {}
        }
        const read = (session: string) =>
          arcade<Conversation>(
            `projects/${projectId}/copilot-session?agentId=${encodeURIComponent(agentId)}${session ? `&sessionId=${encodeURIComponent(session)}` : ''}`,
          )
        const conversationRequest = read(selected).catch(async (cause) => {
          if (
            !id &&
            selected &&
            cause instanceof ArcadeApiError &&
            cause.status === 404
          ) {
            try {
              sessionStorage.removeItem(storageKey)
            } catch {}
            return read('')
          }
          throw cause
        })
        // Starting a build waits for the active conversation and the review
        // list. Both are scoped to this project and can load together.
        const [conversation] = await Promise.all([
          conversationRequest,
          refresh(),
        ])
        if (current !== generation.current) return
        rememberSession(conversation.sessionId ?? '')
        setActiveJobId(conversation.activeJobId ?? '')
        messages.current(
          (conversation.messages ?? []).map((message) => ({
            ...message,
            sessionId: conversation.sessionId,
          })),
        )
      } catch (cause) {
        if (current === generation.current)
          setError(
            cause instanceof Error
              ? cause.message
              : 'Could not load conversation.',
          )
      } finally {
        if (current === generation.current) setLoading(false)
      }
    },
    [projectId, agentId, refresh, storageKey, rememberSession],
  )
  useEffect(() => {
    setSessionId('')
    setActiveJobId('')
    setRecoveredActivity([])
    setRecoveredReply('')
    setRecoveredRevision(0)
    messages.current([])
    setSessions([])
    setChanges([])
    if (agentId) void choose()
    return () => {
      generation.current++
    }
  }, [choose, agentId])
  useEffect(() => {
    if (!activeJobId) return
    let canceled = false
    let timer: ReturnType<typeof setTimeout>
    const current = generation.current
    const pace = copilotPollPace()
    async function poll() {
      try {
        const job = await arcade<CopilotJob>(
          `studio/copilot-jobs/${activeJobId}`,
        )
        if (canceled || current !== generation.current) return
        setRecoveredActivity(job.events ?? [])
        setRecoveredReply(job.response ?? '')
        if (job.status === 'running') {
          timer = setTimeout(poll, pace(job))
          return
        }
        const conversation = await arcade<Conversation>(
          `projects/${projectId}/copilot-session?agentId=${encodeURIComponent(agentId)}&sessionId=${encodeURIComponent(sessionId)}`,
        )
        if (canceled || current !== generation.current) return
        messages.current(
          (conversation.messages ?? []).map((message) => ({
            ...message,
            sessionId,
          })),
        )
        if (job.projectRevision) setRecoveredRevision(job.projectRevision)
        await refresh()
        if (canceled || current !== generation.current) return
        if (job.status === 'failed')
          setJobError(job.error ?? 'The previous Copilot turn did not finish.')
        setActiveJobId('')
      } catch (cause) {
        if (!canceled && current === generation.current) {
          setActiveJobId('')
          setError(
            cause instanceof Error
              ? cause.message
              : 'Could not resume Copilot progress.',
          )
        }
      }
    }
    void poll()
    return () => {
      canceled = true
      clearTimeout(timer)
    }
  }, [activeJobId, projectId, agentId, sessionId, refresh])
  async function create() {
    const current = ++generation.current
    const owner = getSessionAccount()?.id
    setLoading(true)
    setError('')
    try {
      const conversation = await arcade<Conversation>(
        `projects/${projectId}/copilot-sessions`,
        { agentId },
      )
      if (owner) invalidateStudioOverview(owner)
      if (current !== generation.current) return
      await choose(conversation.sessionId)
    } catch (cause) {
      if (current !== generation.current) return
      setError(
        cause instanceof Error
          ? cause.message
          : 'Could not start a conversation.',
      )
      setLoading(false)
    }
  }
  return {
    sessions,
    sessionId,
    setSessionId: rememberSession,
    changes,
    updateChange: (change: Change) =>
      setChanges((current) =>
        current.map((item) =>
          item.id === change.id ? { ...item, ...change } : item,
        ),
      ),
    loading: loading || Boolean(activeJobId),
    activeJobId,
    recoveredActivity,
    recoveredReply,
    recoveredRevision,
    jobError,
    error,
    setError,
    choose,
    create,
    refresh,
    approvalMode,
    setApprovalMode,
    computerEnabled,
    setComputerEnabled,
  }
}

/** The title shown above the conversation — the open session's own name. */
export function copilotSessionTitle(
  copilot: ReturnType<typeof useProjectCopilot>,
) {
  if (!copilot.sessionId) return 'New conversation'
  const session = copilot.sessions.find(
    (candidate) => candidate.sessionId === copilot.sessionId,
  )
  return session?.title || 'Game conversation'
}

/**
 * Past conversations, as their own tab beside Notes and Revisions.
 *
 * This used to be a <select> pinned above the chat, which spent a whole row of
 * the panel on a control that is used once a session — and put a border
 * between the heading and the first message.
 */
export function CopilotSessionList({
  copilot,
  agentId,
  busy,
  onOpen,
}: {
  copilot: ReturnType<typeof useProjectCopilot>
  agentId: string
  busy: boolean
  onOpen: () => void
}) {
  const disabled = busy || copilot.loading
  const sessions = copilot.sessions.filter(
    (session) => session.agentId === agentId,
  )
  return (
    <div className="copilot-session-list">
      {sessions.length === 0 ? (
        <p className="copilot-session-empty">
          Past conversations about this game will be listed here.
        </p>
      ) : (
        sessions.map((session) => (
          <button
            key={session.sessionId}
            type="button"
            className="copilot-session-row"
            aria-current={session.sessionId === copilot.sessionId}
            disabled={disabled}
            onClick={() => {
              void copilot.choose(session.sessionId)
              onOpen()
            }}
          >
            <MessageSquare size={14} aria-hidden />
            <span>
              <strong>{session.title || 'Game conversation'}</strong>
              <small>{new Date(session.createdAt).toLocaleString()}</small>
            </span>
            {session.sessionId === copilot.sessionId ? (
              <Check size={15} aria-hidden />
            ) : null}
          </button>
        ))
      )}
    </div>
  )
}

/**
 * Compact review controls beside the composer. Actions stay visible while
 * proposal details expand into a bounded scrolling area.
 */
export function CopilotReview({
  copilot,
  projectId,
  busy,
  dirty,
  onReviewed,
  onReviewing,
}: {
  copilot: ReturnType<typeof useProjectCopilot>
  projectId: string
  busy: boolean
  dirty: boolean
  onReviewed: (change: ReviewedChange) => Promise<void>
  onReviewing: (value: boolean) => void
}) {
  const [applying, setApplying] = useState('')
  const reviewing = useRef<AbortController | null>(null)
  const [reviewStatus, setReviewStatus] = useState('')
  const [expanded, setExpanded] = useState('')
  const [settled, setSettled] = useState<Set<string>>(() => new Set())
  const disabled = busy || copilot.loading || Boolean(applying)
  const changes = copilot.changes.filter(
    (change) =>
      change.sessionId === copilot.sessionId &&
      !settled.has(change.id) &&
      ['pending', 'applying', 'failed'].includes(change.status),
  )
  useEffect(() => {
    setReviewStatus('')
    setExpanded('')
    setSettled(new Set())
  }, [projectId, copilot.sessionId])
  useEffect(() => () => reviewing.current?.abort(), [projectId])
  async function review(
    change: Change,
    action: 'approve' | 'reject' | 'check',
  ) {
    if (reviewing.current || disabled || (action === 'approve' && dirty)) return
    const controller = new AbortController()
    const { signal } = controller
    reviewing.current = controller
    setApplying(change.id)
    setReviewStatus('')
    onReviewing(true)
    copilot.setError('')
    const path = `projects/${projectId}/copilot-changes/${change.id}`
    const readStatus = () =>
      arcade<ReviewedChange>(path, undefined, 'GET', {}, signal)
    try {
      let result = await (action === 'check'
        ? readStatus()
        : arcade<ReviewedChange>(
            `${path}/${action}${action === 'approve' ? '?includeProject=1' : ''}`,
            {},
            'POST',
            {},
            signal,
          ).catch(async (cause) => {
            // A dropped response or conflicting claim can leave approval
            // running on the server. Read its status before surfacing an error.
            if (
              signal.aborted ||
              action !== 'approve' ||
              (cause instanceof ArcadeApiError &&
                cause.status !== 409 &&
                cause.status < 500)
            )
              throw cause
            const status = await readStatus().catch(() => {
              throw cause
            })
            if (status.status === 'pending') throw cause
            return status
          }))
      if (signal.aborted) return
      if (result.status === 'applying') {
        setReviewStatus('Applying change…')
        copilot.updateChange(result)
        for (const delay of approvalCheckDelays) {
          await new Promise((resolve) => setTimeout(resolve, delay))
          if (signal.aborted) return
          result = await readStatus()
          if (result.status !== 'applying') break
        }
        if (signal.aborted) return
      }
      const { project, ...decision } = result
      if (decision.status === 'applied' || decision.status === 'rejected') {
        await onReviewed(result)
        if (signal.aborted) return
        setSettled((current) => new Set([...current, change.id]))
        setExpanded('')
      }
      copilot.updateChange(decision)
      if (result.status === 'failed')
        throw new Error(
          errorMessage(
            result.result?.error,
            'The change could not be applied.',
          ),
        )
      if (result.status === 'applied') {
        setReviewStatus('Change approved and saved.')
      } else if (result.status === 'rejected') {
        setReviewStatus('Proposal rejected. The game was not changed.')
      } else if (result.status === 'applying') {
        setReviewStatus('The change is still being applied.')
      }
    } catch (cause) {
      if (!signal.aborted)
        copilot.setError(
          cause instanceof Error ? cause.message : 'Could not review change.',
        )
    } finally {
      if (reviewing.current === controller) {
        reviewing.current = null
        if (!signal.aborted) {
          setApplying('')
          onReviewing(false)
        }
      }
    }
  }
  const showReview = Boolean(
    changes.length || copilot.jobError || copilot.activeJobId || copilot.error,
  )
  return (
    <>
      <p className="copilot-review-announcement" role="status">
        {reviewStatus}
      </p>
      {showReview && (
        <section className="copilot-review" aria-label="Copilot review">
          {copilot.jobError && (
            <p className="copilot-error" role="status">
              {copilot.jobError} You can continue this conversation.
            </p>
          )}
          {copilot.activeJobId && (
            <p className="copilot-error" role="status">
              Resuming Copilot’s work…
            </p>
          )}
          {copilot.error && (
            <p role="alert" className="error-text copilot-error">
              {copilot.error}
              <button
                onClick={() => void copilot.choose(copilot.sessionId)}
                disabled={disabled}
              >
                Reload conversation
              </button>
            </p>
          )}
          {changes.map((change) => (
            <article key={change.id} className="copilot-change">
              <div className="copilot-change-row">
                <button
                  type="button"
                  className="copilot-change-toggle"
                  aria-expanded={expanded === change.id}
                  aria-controls={`copilot-change-details-${change.id}`}
                  onClick={() =>
                    setExpanded(expanded === change.id ? '' : change.id)
                  }
                >
                  <ChevronRight size={14} aria-hidden />
                  <span>
                    {change.tool === 'arcade_publish_game'
                      ? 'Publish game'
                      : change.tool === 'arcade_generate_asset'
                        ? 'Artwork'
                        : 'Game change'}
                  </span>
                  <small title={`Revision ${change.baseRevision}`}>
                    r{change.baseRevision}
                  </small>
                </button>
                <div className="copilot-change-actions">
                  <button
                    type="button"
                    disabled={disabled || change.status === 'applying'}
                    onClick={() => void review(change, 'reject')}
                  >
                    Reject
                  </button>
                  <button
                    type="button"
                    className="copilot-change-approve"
                    disabled={disabled || dirty || change.status !== 'pending'}
                    onClick={() => void review(change, 'approve')}
                  >
                    {applying === change.id
                      ? 'Reviewing…'
                      : change.tool === 'arcade_generate_asset'
                        ? 'Create image'
                        : 'Approve'}
                  </button>
                </div>
              </div>
              {change.tool === 'arcade_generate_asset' && (
                <p className="copilot-change-note">
                  Creates one image using Commons credits.
                </p>
              )}
              {change.status === 'failed' && (
                <p role="alert" className="error-text copilot-change-note">
                  {errorMessage(
                    change.result?.error,
                    'The change could not be applied.',
                  )}{' '}
                  Ask Copilot to repair the proposal, or reject it.
                </p>
              )}
              {change.status === 'applying' && (
                <p role="status" className="copilot-change-note">
                  {applying === change.id
                    ? 'Applying change…'
                    : 'Approval is in progress.'}{' '}
                  <button
                    disabled={disabled}
                    onClick={() => void review(change, 'check')}
                  >
                    Check status
                  </button>
                </p>
              )}
              {dirty && change.status === 'pending' && (
                <p className="copilot-change-note">
                  Save your edits before approving this proposal.
                </p>
              )}
              {expanded === change.id && (
                <pre
                  id={`copilot-change-details-${change.id}`}
                  className="copilot-change-details"
                >
                  {change.tool === 'arcade_generate_asset' &&
                  typeof (change.args as { prompt?: unknown })?.prompt ===
                    'string'
                    ? (change.args as { prompt: string }).prompt
                    : JSON.stringify(change.args, null, 2)}
                </pre>
              )}
            </article>
          ))}
        </section>
      )}
    </>
  )
}

export function CopilotSettings({
  copilot,
  busy,
  onComputer,
}: {
  copilot: ReturnType<typeof useProjectCopilot>
  busy: boolean
  onComputer: () => void
}) {
  const disabled = busy || copilot.loading
  return (
    <section className="copilot-settings" aria-label="Copilot settings">
      <Field
        label="Game editing"
        hint="Applies to the files this game is built from, not to the conversation."
      >
        <div className="copilot-permissions">
          <ShieldCheck size={16} aria-hidden />
          <Select
            ariaLabel="Copilot editing permissions"
            value={copilot.approvalMode}
            disabled={disabled}
            onValueChange={(mode) =>
              copilot.setApprovalMode(mode as ApprovalMode)
            }
          >
            <SelectOption
              value="manual"
              title="Review edits"
              hint="Approve game changes before they are saved"
            />
            <SelectOption
              value="automatic"
              title="Auto-approve edits"
              hint="Copilot can save changes directly"
            />
            <SelectOption
              value="read-only"
              title="Discuss only"
              hint="Discuss the game without changing its saved files"
            />
          </Select>
        </div>
      </Field>
      <div className="copilot-settings-group">
        <h3>Agent computer</h3>
        <SwitchField
          checked={copilot.computerEnabled}
          disabled={disabled || copilot.approvalMode === 'read-only'}
          onCheckedChange={copilot.setComputerEnabled}
          label="Request a computer"
          hint="Asks Commons to prepare the agent’s computer for this run."
        />
        <p className="copilot-settings-note">
          Computer tools follow the agent’s Commons permissions; game revisions
          follow the editing mode above.
        </p>
        <button
          type="button"
          className="ui-button"
          aria-label="Open agent computer"
          onClick={onComputer}
        >
          <Monitor size={14} aria-hidden /> Open computer
        </button>
      </div>
    </section>
  )
}
