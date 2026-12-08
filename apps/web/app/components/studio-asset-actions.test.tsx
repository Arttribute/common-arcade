// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StudioAssetGallery } from './studio-project-files'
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
function button(text: string) {
  return [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === text,
  )!
}
async function enterPrompt(value: string) {
  const input = host.querySelector('textarea')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}
describe('asset creation in the gallery', () => {
  it('shows direct actions for an empty project and uploads dropped files without a chat turn', async () => {
    const upload = vi.fn().mockResolvedValue(undefined),
      generate = vi.fn()
    await act(async () =>
      root.render(
        <StudioAssetGallery
          assets={[]}
          loading={false}
          error=""
          onOpen={vi.fn()}
          actions={{ onUpload: upload, onGenerate: generate }}
        />,
      ),
    )
    expect(button('Upload asset')).toBeTruthy()
    expect(button('Generate image')).toBeTruthy()
    const file = new File(['art'], 'Pip.png', { type: 'image/png' })
    await act(async () => {
      const drop = new Event('drop', { bubbles: true, cancelable: true })
      Object.defineProperty(drop, 'dataTransfer', { value: { files: [file] } })
      host.querySelector('.studio-asset-add')!.dispatchEvent(drop)
    })
    expect(upload).toHaveBeenCalledWith([file])
    expect(generate).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Asset saved to your project.')
  })
  it('opens the native file picker and keeps actions available with existing assets', async () => {
    await act(async () =>
      root.render(
        <StudioAssetGallery
          assets={[
            {
              id: 'pip',
              name: 'Pip.png',
              role: 'character',
              mimeType: 'image/png',
              url: '/pip',
            },
          ]}
          loading={false}
          error=""
          onOpen={vi.fn()}
          actions={{ onUpload: vi.fn(), onGenerate: vi.fn() }}
        />,
      ),
    )
    const picker = host.querySelector<HTMLInputElement>('input[type="file"]')!,
      click = vi.spyOn(picker, 'click').mockImplementation(() => {})
    await act(async () => button('Upload asset').click())
    expect(click).toHaveBeenCalledOnce()
    expect(host.querySelector('button[title="Open Pip.png"]')).not.toBeNull()
  })
  it('generates only on explicit submission, using the selected role', async () => {
    const generate = vi.fn().mockResolvedValue('created')
    await act(async () =>
      root.render(
        <StudioAssetGallery
          assets={[]}
          loading={false}
          error=""
          onOpen={vi.fn()}
          actions={{ onUpload: vi.fn(), onGenerate: generate }}
        />,
      ),
    )
    await act(async () => button('Generate image').click())
    expect(generate).not.toHaveBeenCalled()
    await enterPrompt('A moonlit forest')
    await act(async () => {
      const select = host.querySelector('select')!
      select.value = 'background'
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(),
    )
    expect(generate).toHaveBeenCalledWith('A moonlit forest', 'background')
    expect(host.textContent).toContain('Image saved to your project.')
  })
  it('preserves a failed prompt and disables generation when editing is unavailable', async () => {
    const generate = vi
      .fn()
      .mockRejectedValue(new Error('No credits available.'))
    const render = (reason?: string) => (
      <StudioAssetGallery
        assets={[]}
        loading={false}
        error=""
        onOpen={vi.fn()}
        actions={{
          onUpload: vi.fn(),
          onGenerate: generate,
          generateDisabledReason: reason,
        }}
      />
    )
    await act(async () => root.render(render()))
    await act(async () => button('Generate image').click())
    await enterPrompt('A robot')
    await act(async () =>
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.click(),
    )
    expect(host.querySelector('textarea')!.value).toBe('A robot')
    expect(host.querySelector('[role="alert"]')!.textContent).toContain(
      'No credits',
    )
    await act(async () =>
      root.render(render('Enable edits to generate images.')),
    )
    expect(
      host.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled,
    ).toBe(true)
    expect(host.textContent).toContain('Enable edits to generate images.')
  })
})
