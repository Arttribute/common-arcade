'use client'

import type {
  StudioOverview,
  StudioProject,
  StudioProjectSummary,
} from '@common-arcade/protocol'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { arcade, ArcadeApiError } from './api'
import {
  getSessionAccount,
  sessionFetch,
  sessionRetryEvent,
  subscribeSessionAccount,
} from './session-client'

type OverviewState = { data?: StudioOverview; error?: string }
const empty: OverviewState = {}
const listeners = new Set<() => void>()
const overviewLifetime = 60_000
const openingLifetime = 15_000
let overview = empty
let accountId: string | undefined
let expiresAt = 0
let overviewVersion = 0
let readers = 0
let pending: Promise<StudioOverview> | undefined
let opening:
  { id: string; request: Promise<StudioProject>; expiresAt: number } | undefined

function publish(next: OverviewState) {
  overview = next
  for (const listener of listeners) listener()
}
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Keep private data within the active login and the current document.
if (typeof window !== 'undefined') {
  accountId = getSessionAccount()?.id
  subscribeSessionAccount(() => {
    const next = getSessionAccount()?.id
    if (next === accountId) return
    accountId = next
    opening = undefined
    pending = undefined
    expiresAt = 0
    publish(empty)
  })
}

export function useStudioAccount() {
  const user = useSyncExternalStore(
    subscribeSessionAccount,
    getSessionAccount,
    () => undefined,
  )
  const [error, setError] = useState('')
  const refresh = useCallback(async (signal?: AbortSignal) => {
    try {
      const response = await sessionFetch('/api/auth/session', { signal })
      if (signal?.aborted) return
      setError(response.ok ? '' : 'Could not connect to Commons.')
    } catch {
      if (!signal?.aborted) setError('Could not connect to Commons.')
    }
  }, [])
  useEffect(() => {
    const controller = new AbortController()
    const read = () => void refresh(controller.signal)
    read()
    window.addEventListener(sessionRetryEvent, read)
    return () => {
      controller.abort()
      window.removeEventListener(sessionRetryEvent, read)
    }
  }, [refresh])
  return { user, error, refresh }
}

function refreshOverview(owner: string | undefined, force = false) {
  if (
    !owner ||
    owner !== accountId ||
    pending ||
    (!force && Date.now() < expiresAt)
  )
    return
  if (overview.error) publish({ data: overview.data })
  const version = overviewVersion
  const request = arcade<StudioOverview>('studio/overview')
  pending = request
  void request.then(
    (data) => {
      if (pending !== request) return
      pending = undefined
      if (version !== overviewVersion) {
        if (readers) refreshOverview(owner)
        return
      }
      expiresAt = Date.now() + overviewLifetime
      publish({ data })
    },
    (error: unknown) => {
      if (pending !== request) return
      pending = undefined
      if (version !== overviewVersion && readers) {
        refreshOverview(owner)
        return
      }
      const denied =
        error instanceof ArcadeApiError &&
        (error.status === 401 || error.status === 403)
      publish({
        data: denied ? undefined : overview.data,
        error: 'Could not load Studio.',
      })
    },
  )
}

export function useStudioOverview(owner: string | undefined) {
  const state = useSyncExternalStore(
    subscribe,
    () => (owner && owner === accountId ? overview : empty),
    () => empty,
  )
  useEffect(() => {
    if (!owner) return
    readers++
    const refresh = () => refreshOverview(owner)
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener(sessionRetryEvent, refresh)
    return () => {
      readers--
      window.removeEventListener('focus', refresh)
      window.removeEventListener(sessionRetryEvent, refresh)
    }
  }, [owner])
  return { ...state, retry: () => refreshOverview(owner, true) }
}

export function invalidateStudioOverview(owner: string) {
  if (owner !== accountId) return
  expiresAt = 0
  overviewVersion++
}

export function rememberStudioSummary(owner: string, project: StudioProject) {
  const data = overview.data
  if (owner !== accountId || !data) return
  const { id, revision, updatedAt } = project
  const { title, description, thumbnail } = project.document
  const previous = data.projects.find((item) => item.id === id)
  if (
    previous &&
    (previous.updatedAt > updatedAt ||
      (previous.updatedAt === updatedAt &&
        previous.revision === revision &&
        previous.document.title === title &&
        previous.document.description === description &&
        previous.document.thumbnail === thumbnail))
  )
    return
  const summary: StudioProjectSummary = {
    id,
    revision,
    updatedAt,
    document: { title, description, thumbnail },
  }
  if (pending) invalidateStudioOverview(owner)
  publish({
    data: {
      ...data,
      projects: [
        summary,
        ...data.projects.filter((item) => item.id !== id),
      ].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    },
  })
}

function requestStudioProject(owner: string, id: string) {
  if (accountId !== owner)
    return Promise.reject(new Error('Sign in to open your game.'))
  if (opening?.id === id && opening.expiresAt > Date.now())
    return opening.request
  const request = arcade<StudioProject>(`projects/${id}`)
  const entry = { id, request, expiresAt: Infinity }
  opening = entry
  void request.then(
    () => {
      entry.expiresAt = Date.now() + openingLifetime
    },
    () => {
      if (opening === entry) opening = undefined
    },
  )
  return request
}

export function warmStudioProject(id: string) {
  if (accountId) void requestStudioProject(accountId, id)
}

export async function loadStudioProject(owner: string, id: string) {
  const request = requestStudioProject(owner, id)
  const project = await request
  if (opening?.request === request) opening = undefined
  return project
}

export function rememberNewStudioProject(
  owner: string,
  project: StudioProject,
) {
  if (owner !== accountId) return
  rememberStudioSummary(owner, project)
  if (!overview.data) invalidateStudioOverview(owner)
  opening = {
    id: project.id,
    request: Promise.resolve(project),
    expiresAt: Date.now() + openingLifetime,
  }
}
