import { useRef, useState } from 'react'
import { clampSide, DEFAULT_LAYOUT_METRICS, layoutFromMedia, pickSideTab, sideRoom, sideTabOn, type KeyValuePort } from '@buildaharness/runtime'
import { AppSwitcher } from '../components/AppSwitcher'
import { APP_LABEL, availableApps, type AppId } from '../app-switch'
import { ChatPane, type ChatPaneProps } from './ChatPane'
import { DialogProvider } from './dialogs'
import { RailNav, type RailTab } from './RailNav'
import { Splitter } from './Splitter'
import '../write/write.css'

/** The room always left to the main pane while a neighbour is dragged wider. */
const MAIN_MIN = 320
const RAIL_WIDTH = 76
/** The tabs with a pane of their own, which open no side panel. */
const FIXED_TABS = ['main', 'chat']

export interface AppShellProps {
  app: AppId
  /** From appSwitchHandler; without it the title is plain text. */
  appSwitch?: (target: AppId) => void
  /** The header's own controls, on the right. */
  actions?: React.ReactNode
  /** A standing note above the header, such as "this is a sample". */
  notice?: React.ReactNode
  /** The line under the header: what the screen is doing, spend badge. */
  status?: React.ReactNode
  /** The side panel's tabs. The main and chat tabs of the phone layout are added by the shell. */
  tabs: readonly RailTab[]
  panel: (tabId: string) => React.ReactNode
  mainTab: { label: string; icon: string }
  chatIcon: string
  children: React.ReactNode
  /** The chat column; what the shell owns (shown, onClose) is left out. */
  chat: Omit<ChatPaneProps, 'shown' | 'onClose' | 'className'>
  /** Where dragged column widths are remembered; left out, they last for the visit. */
  store?: KeyValuePort
}

const wide = (): boolean => layoutFromMedia((q) => !!window.matchMedia?.(q).matches) !== 'phone'

function readSize(store: KeyValuePort | undefined, key: string): number | undefined {
  try {
    const n = Number(store?.getItem(key))
    return n > 0 ? n : undefined
  } catch {
    return undefined
  }
}

/**
 * The frame of an Aielia screen: header, rail, side panel, main pane and chat column, with draggable column edges. It uses Write's layout
 * classes, so the narrow layouts are those of write.css: on a phone the rail is a bottom bar, one pane shows at a time and the chat is a sheet.
 */
export function AppShell(p: AppShellProps): React.JSX.Element {
  const [tab, setTab] = useState('main')
  const [panelOpen, setPanelOpen] = useState(false)
  const main = useRef<HTMLElement>(null)
  const key = (side: 'panel' | 'chat'): string => `aielia.${p.app}.${side}Width`
  const [sizes, setSizes] = useState(() => ({ panel: readSize(p.store, key('panel')), chat: readSize(p.store, key('chat')) }))

  function resize(side: 'panel' | 'chat', px: number | undefined): void {
    setSizes((s) => ({ ...s, [side]: px }))
    try {
      p.store?.setItem(key(side), px === undefined ? '' : String(px))
    } catch {
      // the width simply is not remembered
    }
  }
  const width = (selector: string): number => main.current?.querySelector(selector)?.getBoundingClientRect().width || DEFAULT_LAYOUT_METRICS.sideDefault
  const limits = (other: string | undefined) => (): { min: number; max: number } => {
    const room = sideRoom({ area: main.current?.clientWidth || window.innerWidth, taken: [RAIL_WIDTH, other ? width(other) : 0], keep: MAIN_MIN })
    return { min: DEFAULT_LAYOUT_METRICS.sideMin, max: clampSide(DEFAULT_LAYOUT_METRICS.sideMax, room) }
  }

  const open = panelOpen && tab !== 'main' && tab !== 'chat'
  const rail: RailTab[] = [{ id: 'text', ...p.mainTab }, ...p.tabs, { id: 'chat', label: 'Chat', icon: p.chatIcon }]
  // The rail calls the main pane 'text', as write.css does.
  const tabOf = (id: string): string => (id === 'text' ? 'main' : id)
  const isOn = (id: string): boolean => sideTabOn({ tab, open: panelOpen }, tabOf(id), FIXED_TABS)
  function pick(id: string): void {
    const next = pickSideTab({ tab, open: panelOpen }, tabOf(id), { wide: wide(), fixed: FIXED_TABS })
    setTab(next.tab)
    setPanelOpen(next.open)
  }

  return (
    <DialogProvider>
      <div className="write">
        {p.notice}
        <header className="write__bar">
          <h1 className="write__title">
            <a className="brand-link" href="https://myaielia.com" target="_blank" rel="noopener noreferrer" title="Go to myaielia.com">Aielia</a>{' '}
            {p.appSwitch ? <AppSwitcher current={p.app} onSelect={p.appSwitch} apps={availableApps(p.app)} disabled={p.chat.busy} /> : APP_LABEL[p.app]}
          </h1>
          {p.actions && <div className="write__actions">{p.actions}</div>}
        </header>
        {p.status && <div className="write__status">{p.status}</div>}
        <main
          ref={main}
          className="write__main"
          data-open={open ? 'true' : 'false'}
          data-tab={tab === 'main' ? 'text' : tab}
          style={{ ...(sizes.panel ? { '--panel-size': `${sizes.panel}px` } : {}), ...(sizes.chat ? { '--chat-size': `${sizes.chat}px` } : {}) } as React.CSSProperties}
        >
          <RailNav tabs={rail} isOn={isOn} onPick={pick} />
          {open && <Splitter label="Side panel width" axis="x" grow={1} className="write__split--panel" measure={() => width('.write__panel')} limits={limits('.write__pane--chat')} onSize={(px) => resize('panel', px)} onReset={() => resize('panel', undefined)} />}
          <Splitter label="Chat width" axis="x" grow={-1} className="write__split--chat" measure={() => width('.write__pane--chat')} limits={limits(open ? '.write__panel' : undefined)} onSize={(px) => resize('chat', px)} onReset={() => resize('chat', undefined)} />
          <aside className="write__panel" aria-label="Side panel">
            {p.tabs.map((t) => (
              <section key={t.id} className={`write__pane write__panel-pane ${tab === t.id ? 'is-shown' : ''}`} aria-label={t.label}>
                {tab === t.id && p.panel(t.id)}
              </section>
            ))}
          </aside>
          <section className={`write__pane write__pane--text ${tab === 'main' || tab === 'chat' ? 'is-shown' : ''}`} aria-label={p.mainTab.label}>{p.children}</section>
          <ChatPane {...p.chat} shown={tab === 'chat'} onClose={() => setTab('main')} />
        </main>
      </div>
    </DialogProvider>
  )
}
