// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  StudioAssetGallery,
  StudioAssetPreview,
  StudioProjectFiles,
} from './studio-project-files'
import {
  StudioArtifactPicker,
  StudioFloatingShell,
} from './studio-floating-shell'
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
  it('switches files through a collapsible picker and closes it with Escape', async () => {
    function Harness() {
      const [selected, setSelected] = useState('game')
      return (
        <StudioArtifactPicker
          title="My game"
          assets={assets}
          selected={selected}
          onSelect={setSelected}
          projectPicker={<span>Projects</span>}
          canEdit={false}
          onRemove={vi.fn()}
          onDownload={vi.fn()}
        />
      )
    }
    await act(async () => root.render(<Harness />))
    const details = host.querySelector('details')!,
      summary = host.querySelector('summary')!
    await act(async () => summary.click())
    expect(details.open).toBe(true)
    await act(async () =>
      [...host.querySelectorAll('button')]
        .find((b) => b.textContent === 'Pip.png')!
        .click(),
    )
    expect(details.open).toBe(false)
    expect(summary.textContent).toContain('Pip.png')
    await act(async () => summary.click())
    await act(async () =>
      summary.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      ),
    )
    expect(details.open).toBe(false)
    expect(document.activeElement).toBe(summary)
    expect(host.textContent).not.toContain('Remove from project')
    expect(host.querySelector('[role="tablist"]')).toBeNull()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('opens the minimized chat from the selected agent photo and falls back to an initial', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    vi.stubGlobal('requestAnimationFrame', vi.fn())
    const open = vi.fn()
    await act(async () =>
      root.render(
        <StudioFloatingShell
          toolbar={null}
          dock={null}
          chatOpen={false}
          chatDocked={false}
          agent={{
            agentId: 'a1',
            name: 'Jasper',
            avatar: 'https://example.org/jasper.png',
          }}
          onChat={open}
          noteCount={2}
        >
          <div>Game</div>
        </StudioFloatingShell>,
      ),
    )
    const launcher = host.querySelector<HTMLButtonElement>(
      'button[aria-label="Chat with Jasper"]',
    )!
    const image = launcher.querySelector('img')!
    expect(image.src).toBe('https://example.org/jasper.png')
    expect(launcher.querySelector('.studio-chat-notes')?.textContent).toBe('2')
    await act(async () => {
      image.dispatchEvent(new Event('error'))
    })
    expect(launcher.querySelector('.agent-select-avatar')?.textContent).toBe(
      'J',
    )
    await act(async () => launcher.click())
    expect(open).toHaveBeenCalledOnce()
    expect(fetch).not.toHaveBeenCalled()
  })
  it('keeps the composer draft mounted when chat expands and collapses', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      },
    )
    function Harness() {
      const [open, setOpen] = useState(false)
      return (
        <StudioFloatingShell
          toolbar={<button onClick={() => setOpen(!open)}>Toggle chat</button>}
          right={open ? <div>Conversation</div> : null}
          dock={<input aria-label="Draft" defaultValue="" />}
          chatOpen={open}
          chatDocked
          onChat={vi.fn()}
        >
          <div>Game</div>
        </StudioFloatingShell>
      )
    }
    await act(async () => root.render(<Harness />))
    const input = host.querySelector('input')!
    input.value = 'Keep this draft'
    const toggle = [...host.querySelectorAll('button')].find(
      (b) => b.textContent === 'Toggle chat',
    )!
    await act(async () => toggle.click())
    const handle = host.querySelector('[aria-label="Resize chat"]')!
    expect(handle.getAttribute('aria-valuenow')).toBe('400')
    await act(async () => {
      handle.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
      )
    })
    expect(handle.getAttribute('aria-valuenow')).toBe('420')
    expect(localStorage.getItem('commons.canvas.chatWidth')).toBe('420')
    localStorage.removeItem('commons.canvas.chatWidth')
    expect(host.querySelector('input')).toBe(input)
    expect(input.value).toBe('Keep this draft')
    await act(async () => toggle.click())
    expect(host.querySelector('input')).toBe(input)
    expect(host.querySelector('[data-chat-open="false"]')).not.toBeNull()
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
  it('opens sound without autoplay or an AI call', async () => {
    await act(async () =>
      root.render(<StudioAssetPreview asset={assets[1]!} />),
    )
    expect(host.querySelector('audio')?.autoplay).toBe(false)
    expect(fetch).not.toHaveBeenCalled()
  })
})
