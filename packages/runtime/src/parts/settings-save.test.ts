import { describe, it, expect } from 'vitest'
import { applyHostAnswer, saveChatSettings, type SaveSettingsPorts } from './settings-save'

type Cfg = { theme?: string; n?: number }
function setup(over: Partial<SaveSettingsPorts<Cfg, Cfg, { config: Cfg }, string>> = {}) {
  const log: string[] = []
  let queued: Partial<Cfg> | null = null
  const store = { save: async (p: Partial<Cfg>) => void log.push(`save ${JSON.stringify(p)}`), load: async () => ({ theme: 'dark' }) }
  const p: SaveSettingsPorts<Cfg, Cfg, { config: Cfg }, string> = {
    store: () => store, turnRunning: () => false, busy: () => false, queued: () => queued, setQueued: (x) => { queued = x; log.push(`queued ${JSON.stringify(x)}`) },
    resolve: (persisted) => ({ config: { ...persisted, n: 1 } }), apply: (r) => log.push(`apply ${JSON.stringify(r.config)}`),
    configProblem: () => undefined, showProblem: (m) => log.push(`problem ${m}`), buildAssistant: async (c) => `assistant ${JSON.stringify(c)}`,
    setAssistant: (a) => log.push(`assistant ${a}`), setNeedsSetup: (on) => log.push(`setup ${on}`), showChat: () => log.push('chat'),
    ...over,
  }
  return { p, log }
}

describe('saveChatSettings', () => {
  it('does nothing before the store is there', async () => {
    const { p, log } = setup({ store: () => null })
    await saveChatSettings(p, { n: 2 })
    expect(log).toEqual([])
  })
  it('queues the patch, merged with an earlier one, while a turn runs', async () => {
    const { p, log } = setup({ turnRunning: () => true, queued: () => ({ theme: 'light' }) })
    await saveChatSettings(p, { n: 2 })
    expect(log).toEqual(['queued {"theme":"light","n":2}', 'chat'])
  })
  it('stores, shows, rebuilds and goes back to the chat', async () => {
    const { p, log } = setup()
    await saveChatSettings(p, { n: 2 })
    expect(log).toEqual(['save {"n":2}', 'apply {"theme":"dark","n":1}', 'assistant assistant {"theme":"dark","n":1}', 'setup false', 'chat'])
  })
  it('shows an unusable limit and leaves no assistant', async () => {
    const { p, log } = setup({ configProblem: () => 'bad limit' })
    await saveChatSettings(p, { n: 2 })
    expect(log).toEqual(['save {"n":2}', 'apply {"theme":"dark","n":1}', 'problem bad limit', 'assistant null', 'setup false', 'chat'])
  })
  it('switches the shell setting off only when the host declined it', () => {
    const log: string[] = []
    const ports = { setWorkspace: (w: string) => log.push(`ws ${w}`), switchShellOff: () => log.push('off') }
    applyHostAnswer(ports, { workspace: 'a', shellDeclined: false })
    applyHostAnswer(ports, { workspace: 'b', shellDeclined: true })
    expect(log).toEqual(['ws a', 'ws b', 'off'])
  })
})
