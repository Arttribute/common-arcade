// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, vi } from 'vitest'

it('shares overview and game requests across navigation and refreshes private data on account change', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('navigator', {
    locks: { request: (_name: string, work: () => Promise<unknown>) => work() },
  })
  let owner = 'Creator'
  const fetcher = vi.fn(async (input: string) => {
    if (input.includes('/api/auth/session'))
      return Response.json({
        user: { id: owner, name: owner },
        expiresAt: Date.now() + 3_600_000,
      })
    if (input.endsWith('studio/overview'))
      return Response.json({
        projects: [{ id: 'prj_one', document: { title: `${owner} game` } }],
        recents: [{ title: `${owner} conversation` }],
      })
    if (input.endsWith('projects/prj_one'))
      return Response.json({
        id: 'prj_one',
        document: { title: `${owner} game` },
      })
    throw new Error(`Unexpected fetch ${input}`)
  })
  vi.stubGlobal('fetch', fetcher)
  const element = document.createElement('div')
  const root = createRoot(element)
  const {
    useStudioAccount,
    useStudioOverview,
    warmStudioProject,
    loadStudioProject,
    invalidateStudioOverview,
  } = await import('./studio-data')
  const calls = (path: string) =>
    fetcher.mock.calls.filter(([url]) => url.endsWith(path)).length

  function StudioList({ list }: { list: 'projects' | 'recents' }) {
    const { user } = useStudioAccount()
    const { data } = useStudioOverview(user?.id)
    return list === 'projects'
      ? data?.projects[0]?.document.title
      : data?.recents[0]?.title
  }
  const render = () =>
    root.render(
      <>
        <StudioList list="recents" />
        <StudioList list="projects" />
      </>,
    )
  try {
    await act(async () => render())
    expect(calls('studio/overview')).toBe(1)
    expect(element.textContent).toBe('Creator conversationCreator game')
    await act(async () => root.render(null))
    await act(async () => render())
    expect(element.textContent).toBe('Creator conversationCreator game')
    expect(calls('studio/overview')).toBe(1)

    warmStudioProject('prj_one')
    expect(await loadStudioProject('Creator', 'prj_one')).toMatchObject({
      id: 'prj_one',
    })
    expect(calls('projects/prj_one')).toBe(1)
    expect(calls('studio/overview')).toBe(1)

    await act(async () => root.render(null))
    invalidateStudioOverview('Creator')
    await act(async () => render())
    expect(calls('studio/overview')).toBe(2)

    owner = 'Another'
    await act(async () => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: 'arcade-session-ended' }),
      )
    })
    expect(calls('studio/overview')).toBe(3)
    expect(element.textContent).toBe('Another conversationAnother game')
  } finally {
    await act(async () => root.unmount())
    vi.unstubAllGlobals()
  }
})
