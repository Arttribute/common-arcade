// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ArcadeComposer, type useArcadeIdentity } from './studio-composer'
vi.mock('../../lib/session-client', () => ({
  sessionFetch: (...args: Parameters<typeof fetch>) => fetch(...args),
  sessionRetryEvent: 'test-session-retry',
}))

vi.mock('./agent-select', () => ({ AgentSelect: () => null }))
vi.mock('./chat-composer', () => ({
  ChatComposer: (props: any) => (
    <div>
      <button
        onClick={() =>
          props.onFiles([new File(['art'], 'Pip.png', { type: 'image/png' })])
        }
      >
        Attach
      </button>
      <button onClick={props.onSubmit}>Send</button>
      <span data-role-picker={Boolean(props.onAttachmentRoleChange)} />
    </div>
  ),
}))
let root: Root
let container: HTMLDivElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async (url) =>
        new Response(
          JSON.stringify(
            url === '/api/files/upload-ticket'
              ? { data: { url: 'https://files.example/upload' } }
              : { data: [{ fileId: 'owned_pip' }] },
          ),
        ),
    ),
  )
  vi.stubGlobal('URL', {
    createObjectURL: () => 'blob:local-preview',
    revokeObjectURL: vi.fn(),
  })
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})
describe('gradual asset rollout', () => {
  it.each([false, true])(
    'preserves the upload contract when game asset support is %s',
    async (supported) => {
      const identity: ReturnType<typeof useArcadeIdentity> = {
        user: { id: 'owner', name: 'Owner' },
        agents: [],
        copilotId: 'copilot',
        models: [],
        defaultModelName: supported ? 'GPT-6.2 Sol' : 'GPT-5.5',
        gameAssetsEnabled: supported,
        error: '',
        loading: false,
      }
      const submit = vi.fn()
      await act(async () =>
        root.render(
          <ArcadeComposer
            value="Use this artwork"
            onChange={vi.fn()}
            onSubmit={submit}
            identity={identity}
            onAgentChange={vi.fn()}
          />,
        ),
      )
      await act(async () => container.querySelectorAll('button')[0]!.click())
      await act(async () => container.querySelectorAll('button')[1]!.click())
      expect(submit).toHaveBeenCalledWith(
        supported
          ? [{ fileId: 'owned_pip', useInGame: true, role: 'character' }]
          : [{ fileId: 'owned_pip' }],
        undefined,
      )
      expect(
        container
          .querySelector('[data-role-picker]')
          ?.getAttribute('data-role-picker'),
      ).toBe(String(supported))
    },
  )
})
