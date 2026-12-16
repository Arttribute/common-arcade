// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { beforeEach, afterEach, expect, it, vi } from 'vitest'
import { CopilotComputer } from './copilot-computer'
import type { CopilotActivity } from '../../lib/api'

const mocks = vi.hoisted(() => ({ arcade: vi.fn() }))
vi.mock('../../lib/api', () => ({ arcade: mocks.arcade }))
let root: Root, host: HTMLDivElement
const saved = {
  revision: 3,
  files: [{ path: 'index.html', content: 'previous saved game' }],
}
function activity(
  tool: string,
  status = 'running',
  sequence = 1,
): CopilotActivity {
  return {
    sequence,
    tool,
    type: 'tool',
    status,
    label: `Work: ${tool}`,
    timestamp: '2026-12-09T00:00:00Z',
  }
}
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  mocks.arcade.mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

it.each(['arcade_write_live_game', 'arcade_edit_live_game'])(
  'uses the shared computer window and updates from a real saved revision after %s',
  async (tool) => {
    await act(async () =>
      root.render(
        <CopilotComputer
          activities={[activity('arcade_read_project')]}
          live
          projectId="prj_solo"
          source={saved}
        />,
      ),
    )
    expect(host.querySelector('.ac-window-lights')).not.toBeNull()
    expect(host.querySelector('textarea')!.value).toBe('previous saved game')
    expect(host.textContent).toContain('Saved source · revision 3')
    expect(mocks.arcade).not.toHaveBeenCalled()
    mocks.arcade.mockResolvedValue({
      revision: 4,
      document: {
        kind: 'browser',
        files: [{ path: 'index.html', content: 'const player = "Pip";' }],
      },
    })
    const activities = [activity(tool, 'completed', 2)]
    await act(async () =>
      root.render(
        <CopilotComputer
          activities={activities}
          live
          projectId="prj_solo"
          source={saved}
        />,
      ),
    )
    expect(mocks.arcade).toHaveBeenCalledExactlyOnceWith('projects/prj_solo')
    expect(host.textContent).toContain('Saved source · revision 4')
    expect(host.querySelector('textarea')!.value).toContain(
      'const player = "Pip";',
    )
    expect(host.querySelector('textarea')!.readOnly).toBe(true)
    await act(async () =>
      root.render(
        <CopilotComputer
          activities={[...activities]}
          live
          projectId="prj_solo"
          source={saved}
        />,
      ),
    )
    expect(mocks.arcade).toHaveBeenCalledOnce()
  },
)

it('keeps unapplied proposals separate from saved code and opens the real workspace', async () => {
  const open = vi.fn()
  await act(async () =>
    root.render(
      <CopilotComputer
        activities={[activity('arcade_write_live_game', 'pending-approval')]}
        live
        projectId="prj_solo"
        source={saved}
        onOpenCode={open}
      />,
    ),
  )
  expect(host.textContent).toContain('Awaiting approval')
  expect(host.querySelector('textarea')!.value).toBe('previous saved game')
  expect(mocks.arcade).not.toHaveBeenCalled()
  await act(async () =>
    host
      .querySelector<HTMLButtonElement>(
        '[aria-label="Open current game code"]',
      )!
      .click(),
  )
  expect(open).toHaveBeenCalledOnce()
})

it('does not manufacture code or a computer for text-only and image-only activity', async () => {
  await act(async () => root.render(<CopilotComputer activities={[]} live />))
  expect(host.textContent).toBe('')
  await act(async () =>
    root.render(
      <CopilotComputer
        activities={[activity('arcade_generate_image', 'completed')]}
      />,
    ),
  )
  expect(host.querySelector('.ac-window')).toBeNull()
  expect(mocks.arcade).not.toHaveBeenCalled()
})

it('shows failed work honestly and preserves the completed source in chat without fetching again', async () => {
  await act(async () =>
    root.render(
      <CopilotComputer
        activities={[activity('arcade_test_game', 'failed')]}
        source={saved}
        durationSeconds={23}
      />,
    ),
  )
  expect(host.textContent).toContain('Needs attention')
  expect(host.textContent).toContain('Worked for 23s')
  expect(host.querySelector('textarea')!.value).toBe('previous saved game')
  expect(mocks.arcade).not.toHaveBeenCalled()
})
