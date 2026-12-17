import { runInNewContext } from 'node:vm'
import { describe, expect, it, vi } from 'vitest'
import { gameDocumentSchema } from '@common-arcade/protocol'
import { compilePresentation } from './index.js'

const source = `globalThis.arcadeGame={
  initialize:c=>({roster:c.roster,ball:0,ticks:0}),
  observe:(s,id)=>({visibleState:s,legalActions:s.roster.some(p=>p.seatId===id)?[{type:'shoot'}]:[]}),
  validateAction:(s,a,c)=>a.type==='shoot'&&s.roster.some(p=>p.seatId===c.seatId)?null:'Illegal',
  applyAction:(s,a,c)=>({state:{...s,ball:s.ball+(c.seatId==='seat-1'?1:-1)},events:[]}),
  tick:s=>({state:{...s,ticks:s.ticks+1},events:[]}),result:()=>null
};`
const document = gameDocumentSchema.parse({
  kind: 'browser',
  title: 'Football preview',
  description: 'Shoot the ball from either seat.',
  entryFile: 'index.html',
  play: {
    mode: 'realtime',
    seats: { min: 2, max: 2, default: 2 },
    maxDecisionsPerSecond: 10,
  },
  runtime: {
    kind: 'sandboxed-script',
    entryFile: 'server.js',
    tickRate: 20,
    memoryMiB: 8,
    timeoutMs: 20,
  },
  files: [
    { path: 'index.html', content: '<script src="main.js"></script>' },
    {
      path: 'main.js',
      content: 'window.arcade={render:(s)=>{window.lastRender=s}};',
    },
    { path: 'server.js', content: source },
  ],
})

describe('managed Studio preview', () => {
  async function start(
    preview = true,
    project = document,
    browser?: {
      Image: new () => unknown
      append: (element: unknown) => void
      createElement: () => unknown
    },
  ) {
    const window: any = {
      fetch: vi.fn(),
      parent: {},
      addEventListener: vi.fn(),
      Image: browser?.Image,
    }
    let tick: () => void = () => {}
    const html = compilePresentation(project, undefined, true, {
      managedPreview: preview,
    })
    const script = html.match(/<script>([\s\S]*?)<\/script>/)![1]!
    await runInNewContext(script, {
      window,
      location: { origin: 'null' },
      document: {
        body: { innerText: '', append: browser?.append },
        createElement: browser?.createElement,
        addEventListener: vi.fn(),
      },
      setInterval: (fn: () => void) => {
        tick = fn
        return 1
      },
      clearInterval: vi.fn(),
      requestAnimationFrame: (fn: () => void) => {
        fn()
        return 1
      },
      console,
      Response,
      URL,
      setTimeout,
      clearTimeout,
    })
    return { window, tick: () => tick() }
  }
  it('redraws the first scene with its decoded external sprite', async () => {
    if (document.kind !== 'browser') throw new Error('Expected browser fixture')
    const project = {
      ...document,
      files: document.files.map((file) =>
        file.path === 'main.js'
          ? {
              ...file,
              content: `const sprite = new window.Image();
                sprite.src = 'https://art.example.test/player.png';
                window.sprite = sprite;
                let spriteReady = false;
                sprite.addEventListener('load', () => { spriteReady = true; });
                window.arcade = { render: state => {
                  window.lastRender = { ...state, spriteReady };
                } };`,
            }
          : file,
      ),
    }
    let sprite!: Sprite
    class Sprite extends EventTarget {
      complete = false
      fetchPriority = 'auto'

      constructor() {
        super()
        sprite = this
      }

      decode = vi.fn(async () => {})
    }
    const status = { setAttribute: vi.fn(), style: {}, remove: vi.fn() }
    let showStatus!: () => void
    const loading = new Promise<void>((resolve) => (showStatus = resolve))
    const append = vi.fn(showStatus)
    const startup = start(true, project, {
      Image: Sprite,
      append,
      createElement: () => status,
    })
    await loading
    expect(append).toHaveBeenCalledWith(status)
    expect(status.remove).not.toHaveBeenCalled()
    expect(sprite.decode).not.toHaveBeenCalled()
    sprite.complete = true
    sprite.dispatchEvent(new Event('load'))
    const { window } = await startup
    expect(window.sprite.fetchPriority).toBe('high')
    expect(window.Image).toBe(Sprite)
    expect(window.lastRender).toMatchObject({ ticks: 0, spriteReady: true })
    expect(window.__arcadeRuntime.status).toBe('ready')
    expect(status.remove).toHaveBeenCalledOnce()
  })
  it('renders initialized state and exposes validated actions for humans and agents', async () => {
    const { window, tick } = await start()
    expect(window.__arcadeRuntime).toEqual({ status: 'ready' })
    expect(window.lastRender).toMatchObject({ ball: 0, ticks: 0 })
    const actions = window.arcade.actions()
    expect(actions).toHaveLength(2)
    expect(window.arcade.submit({ type: 'shoot' })).toBe(true)
    expect(window.lastRender.ball).toBe(1)
    expect(window.arcade.step(actions[1].id)).toBe(true)
    expect(window.lastRender.ball).toBe(0)
    expect(window.arcade.submit({ type: 'invalid' })).toBe(false)
    tick()
    expect(window.lastRender.ticks).toBe(1)
    expect(
      window.arcade.observe().arcade.observations['seat-2-2'].visibleState.ball,
    ).toBe(0)
  })
  it('reuses results and legal actions only until the next transition, with isolated rule inputs', async () => {
    if (document.kind !== 'browser') throw new Error('Expected browser fixture')
    const project = gameDocumentSchema.parse({
      ...document,
      files: document.files.map((file) =>
        file.path === 'server.js'
          ? {
              ...file,
              content: `globalThis.arcadeGame={
          initialize:()=>({count:0}),
          observe:s=>{
            window.observed=(window.observed||0)+1;
            return {visibleState:s,legalActions:[{id:'add',label:'Add to '+s.count}]}
          },
          validateAction:s=>{s.count=100;return null},
          applyAction:s=>({state:{count:s.count+1}}),
          tick:s=>({state:{count:s.count+1}}),
          result:s=>{window.checked=(window.checked||0)+1;return s.count>=2?{score:s.count}:null}
        };`,
            }
          : file,
      ),
    })
    const { window, tick } = await start(true, project)
    expect(window.checked).toBe(1)
    const snapshot = window.arcade.observe()
    snapshot.game.visibleState.count = 99
    expect(window.arcade.actions()[0].label).toContain('Add to 0')
    expect(window.observed).toBe(3) // One draw and two seats, no extra action query.
    expect(window.checked).toBe(1)
    expect(window.arcade.submit({ id: 'add' })).toBe(true)
    expect(window.lastRender.count).toBe(1)
    expect(window.arcade.actions()[0].label).toContain('Add to 1')
    expect(window.checked).toBe(2)
    tick()
    const final = window.arcade.observe()
    final.game.result.score = 99
    expect(window.arcade.observe().game.result.score).toBe(2)
    expect(window.arcade.actions()).toEqual([])
    expect(window.arcade.submit({ id: 'add' })).toBe(false)
    expect(window.checked).toBe(3)
  })
  it('preserves prepared data, roles, and input availability from the current live contract', async () => {
    if (document.kind !== 'browser') throw new Error('Expected browser fixture')
    const project = gameDocumentSchema.parse({
      ...document,
      play: {
        ...document.play,
        roles: [
          { id: 'home', title: 'Home', count: 1, team: 'home' },
          { id: 'away', title: 'Away', count: 1, team: 'away' },
        ],
      },
      files: document.files.map((file) =>
        file.path === 'server.js'
          ? {
              ...file,
              content: source.replace(
                'initialize:c=>({roster:c.roster,ball:0,ticks:0})',
                'prepare:c=>({start:7}),initialize:c=>({roster:c.roster,ball:globalThis.arcadePrepared.start,ticks:0})',
              ),
            }
          : file.path === 'main.js'
            ? {
                ...file,
                content:
                  'window.arcade={render:(s,c)=>{window.lastRender=s;window.inputEnabled=c.inputEnabled}};',
              }
            : file,
      ),
    })
    const { window } = await start(true, project)
    expect(window.lastRender.ball).toBe(7)
    expect(window.lastRender.roster.map((s: any) => s.role)).toEqual([
      'home',
      'away',
    ])
    expect(window.inputEnabled).toBe(true)
  })
  it('maps hold-release controls to the same stable actions used by the frame policy', async () => {
    if (document.kind !== 'browser') throw new Error('Expected browser fixture')
    const project = gameDocumentSchema.parse({
      ...document,
      files: document.files.map((file) =>
        file.path === 'server.js'
          ? {
              ...file,
              content: source
                .replace(
                  "[{type:'shoot'}]",
                  "[{type:'shoot',control:{mode:'hold',releaseActionId:'stop'}},{type:'stop'}]",
                )
                .replace(
                  "a.type==='shoot'&&",
                  "['shoot','stop'].includes(a.type)&&",
                )
                .replace(
                  "ball:s.ball+(c.seatId==='seat-1'?1:-1)",
                  "ball:a.type==='stop'?0:1",
                ),
            }
          : file,
      ),
    })
    const { window } = await start(true, project)
    const actions = window.arcade.actions()
    expect(actions[0].control.releaseActionId).toBe(actions[1].id)
    window.arcade.step(actions[0].id)
    expect(window.lastRender.ball).toBe(1)
    window.arcade.release('seat-1-1')
    expect(window.lastRender.ball).toBe(0)
  })
  it('never starts local rules in a hosted presentation', async () => {
    const { window } = await start(false)
    expect(window.lastRender).toBeUndefined()
    expect(window.arcade.actions()).toEqual([])
  })
})
