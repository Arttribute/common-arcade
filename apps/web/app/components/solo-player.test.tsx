// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { SoloPlayer } from './solo-player'

vi.mock('next/link', () => ({
  default: (props: React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a {...props} />
  ),
}))
let root: Root, host: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it('plays and restarts in an opaque browser sandbox without auth, lobby or payment requests', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  await act(async () =>
    root.render(
      <SoloPlayer
        title="Sky Hop"
        gameId="gam_sky"
        html="<button>Start</button>"
      />,
    ),
  )
  const first = host.querySelector('iframe')!
  expect(first.getAttribute('sandbox')).toBe('allow-scripts allow-pointer-lock')
  expect(first.srcdoc).toContain('Start')
  expect(host.querySelector('a')!.getAttribute('href')).toBe('/games/gam_sky')
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('button[aria-label="Restart game"]')!
      .click(),
  )
  expect(host.querySelector('iframe')).not.toBe(first)
  expect(host.querySelector('iframe')!.srcdoc).toBe(first.srcdoc)
  expect(fetcher).not.toHaveBeenCalled()
})

it('keeps the game playable if fullscreen is unavailable', async () => {
  await act(async () =>
    root.render(
      <SoloPlayer
        title="Sky Hop"
        gameId="gam_sky"
        html="<button>Start</button>"
      />,
    ),
  )
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>('button[aria-label="Fullscreen"]')!
      .click(),
  )
  expect(host.querySelector('[role="status"]')!.textContent).toContain(
    'Fullscreen is unavailable',
  )
  expect(host.querySelector('iframe')).not.toBeNull()
})
