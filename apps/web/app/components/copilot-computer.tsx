'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  CommonsWindow,
  CodeFileBrowser,
  type SourceFile,
} from '@agent-commons/ui'
import { Check, Code2, Expand, Loader2, Monitor, X } from 'lucide-react'
import { arcade, type CopilotActivity } from '../../lib/api'
import { isBrowserGame, type StudioProject } from '@common-arcade/studio'
import './copilot-computer.css'

const codeTools = new Set([
  'arcade_read_project',
  'arcade_edit_live_game',
  'arcade_write_live_game',
  'arcade_write_preview_game',
  'arcade_test_game',
  'startAgentComputer',
  'runComputerCommand',
  'readComputerFile',
  'writeComputerFiles',
  'openComputerBrowser',
  'testComputerBrowser',
])
const writeTools = new Set([
  'arcade_edit_live_game',
  'arcade_write_live_game',
  'arcade_write_preview_game',
])
export type CopilotSource = { revision: number; files: SourceFile[] }
export function copilotSource(project: StudioProject): CopilotSource {
  return {
    revision: project.revision,
    files: isBrowserGame(project.document)
      ? project.document.files
      : [
          {
            path: 'game.json',
            content: JSON.stringify(project.document, null, 2),
          },
        ],
  }
}

/** A view of real tool activity and saved source, not a second agent/computer. */
export function CopilotComputer({
  activities,
  live = false,
  projectId,
  source,
  durationSeconds,
  onOpenCode,
  onOpenComputer,
}: {
  activities: CopilotActivity[]
  live?: boolean
  projectId?: string
  source?: CopilotSource
  durationSeconds?: number
  onOpenCode?: () => void
  onOpenComputer?: () => void
}) {
  const [saved, setSaved] = useState<CopilotSource>()
  const [sourceError, setSourceError] = useState('')
  const relevant = activities.filter((activity) =>
    codeTools.has(activity.tool ?? ''),
  )
  const newestWrite = activities
    .filter(
      (activity) =>
        writeTools.has(activity.tool ?? '') && activity.status === 'completed',
    )
    .at(-1)?.sequence
  useEffect(() => {
    if (!live || !projectId || newestWrite === undefined) return
    let canceled = false
    void arcade<StudioProject>(`projects/${encodeURIComponent(projectId)}`)
      .then((project) => {
        if (!canceled) {
          setSaved(copilotSource(project))
          setSourceError('')
        }
      })
      .catch(() => {
        if (!canceled)
          setSourceError('Saved source will appear when the build finishes.')
      })
    return () => {
      canceled = true
    }
  }, [live, projectId, newestWrite])
  useEffect(() => {
    setSaved(undefined)
    setSourceError('')
  }, [projectId])
  const latest = relevant.at(-1)
  const failed = /fail|error|reject/.test(latest?.status ?? '')
  const pending = latest?.status === 'pending-approval'
  const snapshot =
    saved && (!source || saved.revision >= source.revision) ? saved : source
  // Keep chat rendering bounded; the full source stays available in Studio.
  const files = useMemo(
    () =>
      snapshot?.files.slice(0, 12).map((file) => ({
        ...file,
        content:
          file.content.length > 16000
            ? file.content.slice(0, 16000) +
              '\n\n/* Open Studio code to view the complete file. */'
            : file.content,
      })) ?? [],
    [snapshot],
  )
  if (!activities.length) return null
  const steps = (
    <details className="studio-agent-activity copilot-build-steps">
      <summary>
        {durationSeconds
          ? `Worked for ${durationSeconds}s`
          : `${activities.length} build updates`}
      </summary>
      {activities.map((activity) => (
        <div key={activity.sequence}>
          {/fail|error|reject/.test(activity.status ?? '') ? (
            <X size={12} />
          ) : live && activity.status === 'running' ? (
            <Loader2 size={12} className="spin" />
          ) : (
            <Check size={12} />
          )}
          <span>
            {activity.label}
            {activity.status === 'pending-approval'
              ? ' · awaiting approval'
              : ''}
          </span>
        </div>
      ))}
    </details>
  )
  if (!relevant.length) return steps
  const status = pending
    ? 'Awaiting approval'
    : latest?.status === 'approved'
      ? 'Change approved'
      : failed
        ? 'Needs attention'
        : live
          ? latest?.status === 'running'
            ? latest.label
            : 'Working on your game'
          : 'Build activity'
  const computerTool = /Computer|computer/.test(latest?.tool ?? '')
  const open = computerTool && onOpenComputer ? onOpenComputer : onOpenCode
  return (
    <div className="copilot-computer" data-live={live}>
      <CommonsWindow
        title={
          <>
            <Monitor size={12} /> Game workspace
          </>
        }
        status={
          <span className={failed ? 'is-error' : ''}>
            {live && !pending && !failed ? (
              <Loader2 size={11} className="spin" />
            ) : (
              <Code2 size={11} />
            )}
            {status}
          </span>
        }
        actions={
          open && (
            <button
              onClick={open}
              title={
                computerTool ? 'Open agent computer' : 'Open current game code'
              }
              aria-label={
                computerTool ? 'Open agent computer' : 'Open current game code'
              }
            >
              <Expand size={12} />
            </button>
          )
        }
      >
        {files.length ? (
          <>
            <div className="copilot-source-label">
              Saved source · revision {snapshot?.revision}
            </div>
            <CodeFileBrowser files={files} />
          </>
        ) : (
          <div className="copilot-computer-empty">
            <Code2 size={25} />
            <span>
              {pending
                ? 'Review the proposed change to apply it.'
                : 'Code appears here when the agent saves it.'}
            </span>
          </div>
        )}
        {sourceError && (
          <p className="copilot-source-label" role="status">
            {sourceError}
          </p>
        )}
      </CommonsWindow>
      {steps}
    </div>
  )
}
