// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RemixButton } from './remix-button'
import { arcade } from '../../lib/api'
import { sessionFetch } from '../../lib/session-client'
const { push } = vi.hoisted(() => ({ push: vi.fn() }))
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('../../lib/api', () => ({
  arcade: vi.fn(),
  ArcadeApiError: class extends Error {},
}))
vi.mock('../../lib/session-client', () => ({ sessionFetch: vi.fn() }))
let root: Root, host: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.mocked(sessionFetch).mockImplementation(async () =>
    Response.json({ user: { id: 'owner' } }),
  )
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})
it('requests an independent copy even for the source owner, then opens the new project', async () => {
  vi.mocked(arcade).mockResolvedValue({
    id: 'prj_copy',
    forkedFrom: { releaseId: 'rel_source' },
  })
  await act(async () => root.render(<RemixButton releaseId="rel_source" />))
  await act(async () => {
    host.querySelector('button')!.click()
    host.querySelector('button')!.click()
  })
  expect(arcade).toHaveBeenCalledExactlyOnceWith(
    'studio/releases/rel_source/fork',
    { copy: true },
  )
  expect(push).toHaveBeenCalledExactlyOnceWith('/studio/prj_copy')
})
it('shows permission errors and allows retry without navigating to a broken project', async () => {
  vi.mocked(arcade)
    .mockRejectedValueOnce(new Error('The creator has not enabled remixes.'))
    .mockResolvedValueOnce({
      id: 'prj_copy',
      forkedFrom: { releaseId: 'rel_source' },
    })
  await act(async () => root.render(<RemixButton releaseId="rel_source" />))
  await act(async () => host.querySelector('button')!.click())
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(
    'not enabled',
  )
  expect(push).not.toHaveBeenCalled()
  expect(host.querySelector('button')!.disabled).toBe(false)
  await act(async () => host.querySelector('button')!.click())
  expect(push).toHaveBeenCalledWith('/studio/prj_copy')
})
it('keeps retryable identity failures out of the copy API', async () => {
  vi.mocked(sessionFetch).mockResolvedValue(
    Response.json({ detail: 'Reconnecting to Commons' }, { status: 503 }),
  )
  await act(async () => root.render(<RemixButton releaseId="rel_source" />))
  await act(async () => host.querySelector('button')!.click())
  expect(host.querySelector('[role="alert"]')!.textContent).toContain(
    'Reconnecting',
  )
  expect(arcade).not.toHaveBeenCalled()
})
