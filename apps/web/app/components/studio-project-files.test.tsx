// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  StudioAssetGallery,
  StudioAssetPreview,
  StudioProjectFiles,
  StudioWorkspaceTabs,
} from './studio-project-files'
import type { GameAsset } from '../../lib/game-assets'
const assets: GameAsset[] = [
  {
    id: 'pip',
    name: 'Pip.png',
    role: 'character',
    mimeType: 'image/png',
    url: 'https://assets.example/pip',
  },
  {
    id: 'music',
    name: 'Theme.ogg',
    role: 'sound',
    mimeType: 'audio/ogg',
    url: 'https://assets.example/music',
  },
]
let root: Root, host: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('fetch', vi.fn())
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})
describe('project file workspace', () => {
  it('opens separate image, sound and source files beside a pinned playable game', async () => {
    const select = vi.fn(),
      source = vi.fn()
    await act(async () =>
      root.render(
        <StudioProjectFiles
          title="My game"
          files={[{ path: 'rules.js' }]}
          assets={assets}
          loading={false}
          error=""
          selected="game"
          onSelect={select}
          onSource={source}
        />,
      ),
    )
    expect(host.querySelector('[aria-current="page"]')?.textContent).toContain(
      'Playable game',
    )
    for (const title of ['Pip.png', 'Theme.ogg', 'rules.js'])
      await act(async () =>
        host
          .querySelector<HTMLButtonElement>(`button[title="${title}"]`)!
          .click(),
      )
    expect(select.mock.calls).toEqual([['pip'], ['music']])
    expect(source).toHaveBeenCalledWith('rules.js')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('supports keyboard navigation and closing an asset while keeping the game pinned', async () => {
    function Harness() {
      const [selected, setSelected] = useState('game'),
        [opened, setOpened] = useState(['pip', 'music'])
      return (
        <StudioWorkspaceTabs
          selected={selected}
          assets={assets}
          opened={opened}
          test={false}
          onSelect={setSelected}
          onClose={(id) => {
            setOpened((ids) => ids.filter((x) => x !== id))
            setSelected('game')
          }}
        />
      )
    }
    await act(async () => root.render(<Harness />))
    const first = host.querySelector<HTMLButtonElement>('[role="tab"]')!
    first.focus()
    await act(async () =>
      first.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'End', bubbles: true }),
      ),
    )
    expect(host.querySelector('[aria-selected="true"]')?.textContent).toBe(
      'Theme.ogg',
    )
    await act(async () =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Delete', bubbles: true }),
      ),
    )
    expect(host.querySelector('[aria-selected="true"]')?.textContent).toBe(
      'Game',
    )
    expect(host.querySelector('#studio-tab-music')).toBeNull()
    expect(host.querySelector('#studio-tab-pip')).not.toBeNull()
    expect(document.activeElement).toBe(first)
    expect(fetch).not.toHaveBeenCalled()
  })
  it('shows all project assets together and opens the selected one without generation', async () => {
    const open = vi.fn()
    await act(async () =>
      root.render(
        <StudioAssetGallery
          assets={assets}
          loading={false}
          error=""
          onOpen={open}
        />,
      ),
    )
    expect(host.querySelectorAll('.studio-assets-grid button')).toHaveLength(2)
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>('button[title="Open Theme.ogg"]')!
        .click(),
    )
    expect(open).toHaveBeenCalledWith('music')
    expect(fetch).not.toHaveBeenCalled()
  })
  it('opens sound without autoplay and only offers editing to project editors', async () => {
    const revise = vi.fn(),
      remove = vi.fn(async () => {})
    await act(async () =>
      root.render(
        <StudioAssetPreview
          asset={assets[1]!}
          canEdit={false}
          onRevise={revise}
          onRemove={remove}
        />,
      ),
    )
    expect(host.querySelector('audio')?.autoplay).toBe(false)
    expect(host.textContent).not.toContain('Edit with Copilot')
    expect(host.textContent).not.toContain('Remove from project')
    expect(fetch).not.toHaveBeenCalled()
    await act(async () =>
      root.render(
        <StudioAssetPreview
          asset={assets[0]!}
          canEdit
          onRevise={revise}
          onRemove={remove}
        />,
      ),
    )
    await act(async () =>
      host
        .querySelector<HTMLButtonElement>(
          'button[title="Draft a change with your copilot"]',
        )!
        .click(),
    )
    expect(revise).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })
})
