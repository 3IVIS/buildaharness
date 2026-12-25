import { useEffect, useRef, useState } from 'react'
import { clampSide, DEFAULT_LAYOUT_METRICS, pickSideTab, sideRoom, sideTabOn, type KeyValuePort } from '@buildaharness/runtime'
import { AppSwitcher } from '../components/AppSwitcher'
import { APP_LABEL, availableApps, type AppId } from '../app-switch'
import { BackScope, useBackCloses } from './back-layers'
import { ChatPane, type ChatPaneProps } from './ChatPane'
import { DialogProvider } from './dialogs'
import { RailNav, type RailTab } from './RailNav'
import { applyStoredTheme } from './theme'
import { Splitter } from './Splitter'
import { currentLayout, useLayout } from './useLayout'
import '../write/write.css'

/** The room always left to the main pane while a neighbour is dragged wider. */
const MAIN_MIN = 320
const RAIL_WIDTH = 76
/** The tabs with a pane of their own, which open no side panel. */
const FIXED_TABS = ['main', 'chat']
const MORE_TAB: RailTab = { id: 'more', label: 'More', icon: 'M5 12h.5M12 12h.5M19 12h.5' }

export interface AppShellProps {
  app: AppId
  /** From appSwitchHandler; without it the title is plain text. */
  appSwitch?: (target: AppId) => void
  /** The header's own controls, on the right. */
  actions?: React.ReactNode
  /** A standing note under the header, such as "this is a sample". */
  notice?: React.ReactNode
  /** The line under the header, only when there is something to say. */
  status?: React.ReactNode
  /** The spend badge, at the right end of the header. The chat column's own (`chat.spend`) is shown there too. */
  spend?: React.ReactNode
  /** A short mark beside the name, such as "Alpha". */
  badge?: React.ReactNode
  /** The side panel's tabs. The main and chat tabs of the phone layout are added by the shell. */
  tabs: readonly RailTab[]
  panel: (tabId: string) => React.ReactNode
  mainTab: { label: string; icon: string }
  chatIcon?: string
  /** The chat's name in the rail and the phone's bar. */
  chatLabel?: string
  /** The side tabs that keep a button in the phone's bar; the others are then listed under "More". Left out, all have a button. */
  phoneBar?: readonly string[]
  /** A side tab's panel was just opened from the rail, so the host can load what it shows. */
  onTab?: (tabId: string) => void
  /** A job is running: the app switcher waits. For a host without the chat column, which otherwise says so. */
  busy?: boolean
  /**
   * A tab to go to, such as from a list to the thing it points at; a new object asks again. `focus` selects what then takes the keyboard;
   * `back` says a panel was closed from inside it (Cancel, Back), so the rail button that opened it takes it.
   */
  goTo?: { tab: string; focus?: string; back?: boolean; /** Shown so from the start, by nobody's asking: Back does not close it. */ rest?: boolean }
  children: React.ReactNode
  /** The chat column; what the shell owns (shown, onClose) is left out. A screen with no chat leaves it all out. */
  chat?: Omit<ChatPaneProps, 'shown' | 'onClose'>
  /** A class of the host's own on the frame. */
  className?: string
  /** Where dragged column widths are remembered; left out, they last for the visit. */
  store?: KeyValuePort
}

const wide = (): boolean => currentLayout() !== 'phone'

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
  // A screen opened on its own has no Settings of Chat's to read the theme from.
  useEffect(() => { if (!document.documentElement.dataset.theme) applyStoredTheme() }, [])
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

  const phone = useLayout() === 'phone'
  const spend = p.spend ?? p.chat?.spend
  const goTo = p.goTo
  const [resting, setResting] = useState(false)
  const toFocus = useRef<AppShellProps['goTo']>()
  useEffect(() => {
    if (!goTo) return
    toFocus.current = goTo.back && !FIXED_TABS.includes(tab) ? { tab: goTo.tab, focus: `.write__rail [data-tab="${tab}"]` } : goTo
    setTab(goTo.tab)
    setPanelOpen(true)
    setResting(!!goTo.rest)
  }, [goTo]) // eslint-disable-line react-hooks/exhaustive-deps -- only a new request moves; the tab is read as it then is
  // Only once the tab is shown: before that the field is not on the page.
  useEffect(() => {
    const wanted = toFocus.current
    if (!wanted?.focus || tab !== wanted.tab || !panelOpen) return
    const field = main.current?.querySelector<HTMLElement>(wanted.focus)
    if (!field) return
    toFocus.current = undefined
    field.focus()
  })

  const bar = phone ? p.phoneBar : undefined
  const more = bar ? p.tabs.filter((t) => !bar.includes(t.id)) : []
  const barTabs = bar ? p.tabs.filter((t) => bar.includes(t.id)) : p.tabs
  const paneTabs = more.length ? [...p.tabs, MORE_TAB] : p.tabs
  // A tab that this width does not have (the window was resized) falls back to the main pane.
  const current = FIXED_TABS.includes(tab) || paneTabs.some((t) => t.id === tab) ? tab : 'main'
  const open = panelOpen && !FIXED_TABS.includes(current)
  const rail: RailTab[] = [{ id: 'text', ...p.mainTab }, ...barTabs, ...(p.chat ? [{ id: 'chat', label: p.chatLabel ?? 'Chat', icon: p.chatIcon ?? '' }] : []), ...(more.length ? [MORE_TAB] : [])]
  // The rail calls the main pane 'text', as write.css does.
  const tabOf = (id: string): string => (id === 'text' ? 'main' : id)
  const on = (id: string): boolean => sideTabOn({ tab: current, open: panelOpen }, id, FIXED_TABS)
  const isOn = (id: string): boolean => on(tabOf(id)) || (id === MORE_TAB.id && more.some((t) => on(t.id)))
  const closePanel = (): void => {
    const inside = main.current?.querySelector('.write__panel')?.contains(document.activeElement)
    setPanelOpen(false)
    if (inside) main.current?.querySelector<HTMLElement>('.write__rail [aria-pressed="true"]')?.focus()
  }
  // Back: on a phone whatever took the main pane's place, on a wider screen the side panel.
  const overMain = phone ? current !== 'main' : open
  useBackCloses(overMain && !resting, () => (phone ? setTab('main') : closePanel()))
  // A side panel closes on Escape, and one lying over the page also on a press beside it.
  useEffect(() => {
    if (!open || !wide()) return
    const close = closePanel
    const escape = (e: KeyboardEvent): void => {
      // A field, a menu or a dialog that has a use for Escape keeps it.
      if (e.key !== 'Escape' || e.defaultPrevented) return
      const at = document.activeElement
      if (at instanceof HTMLElement && at.matches('input, textarea, select') && (at as HTMLInputElement).value !== '') return
      if (document.querySelector('[role="dialog"], [aria-expanded="true"][aria-haspopup], details[open] > [class*="pop"], [role="tooltip"]')) return
      close()
    }
    const away = (e: Event): void => {
      const panel = main.current?.querySelector('.write__panel')
      if (!panel || getComputedStyle(panel).position !== 'absolute' && getComputedStyle(panel).position !== 'fixed') return
      // The rail opens and closes it itself; a dialog or a menu drawn on the page belongs to what is in the panel.
      const at = e.target as Element
      if (panel.contains(at) || !main.current?.contains(at) || at.closest('nav, [role="separator"]')) return
      close()
    }
    window.addEventListener('keydown', escape)
    document.addEventListener('pointerdown', away, true)
    return () => { window.removeEventListener('keydown', escape); document.removeEventListener('pointerdown', away, true) }
  }, [open])
  function pick(id: string): void {
    const next = pickSideTab({ tab: current, open: panelOpen }, tabOf(id), { wide: wide(), fixed: FIXED_TABS })
    setResting(false)
    setTab(next.tab)
    setPanelOpen(next.open)
    if (next.open && !FIXED_TABS.includes(next.tab)) p.onTab?.(next.tab)
  }

  return (
    <DialogProvider>
      <div className={`write write--shell${p.className ? ` ${p.className}` : ''}`}>
        <header className="write__bar">
          <h1 className="write__title">
            <a className="brand-link" href="https://myaielia.com" target="_blank" rel="noopener noreferrer" title="Go to myaielia.com">Aielia</a>{' '}
            {p.appSwitch ? <AppSwitcher current={p.app} onSelect={p.appSwitch} apps={availableApps(p.app)} disabled={p.chat?.busy ?? p.busy} /> : APP_LABEL[p.app]}
          </h1>
          {p.badge}
          {p.actions && <div className="write__actions">{p.actions}</div>}
          {spend && <div className="write__headerspend">{spend}</div>}
        </header>
        {p.notice}
        {p.status && <div className="write__status">{p.status}</div>}
        <main
          ref={main}
          className="write__main"
          data-chat={p.chat ? undefined : 'none'}
          data-open={open ? 'true' : 'false'}
          data-tab={current === 'main' ? 'text' : current}
          style={{ ...(sizes.panel ? { '--panel-size': `${sizes.panel}px` } : {}), ...(sizes.chat ? { '--chat-size': `${sizes.chat}px` } : {}) } as React.CSSProperties}
        >
          <RailNav tabs={rail} isOn={isOn} onPick={pick} />
          {open && <Splitter label="Side panel width" axis="x" grow={1} className="write__split--panel" measure={() => width('.write__panel')} limits={limits('.write__pane--chat')} onSize={(px) => resize('panel', px)} onReset={() => resize('panel', undefined)} />}
          {p.chat && <Splitter label="Chat width" axis="x" grow={-1} className="write__split--chat" measure={() => width('.write__pane--chat')} limits={limits(open ? '.write__panel' : undefined)} onSize={(px) => resize('chat', px)} onReset={() => resize('chat', undefined)} />}
          <aside className="write__panel" aria-label="Side panel">
            <BackScope on={overMain}>
            {paneTabs.map((t) => (
              <section key={t.id} className={`write__pane write__panel-pane ${current === t.id ? 'is-shown' : ''}`} aria-label={t.label}>
                {current !== t.id ? null : t.id !== MORE_TAB.id || !more.length ? p.panel(t.id) : (
                  <ul className="write__rows">
                    {more.map((m) => <li key={m.id}><button type="button" className="write__link" onClick={() => pick(m.id)}>{m.label}</button></li>)}
                  </ul>
                )}
              </section>
            ))}
            </BackScope>
          </aside>
          <section className={`write__pane write__pane--text ${current === 'main' || current === 'chat' ? 'is-shown' : ''}`} aria-label={p.mainTab.label}>{p.children}</section>
          {p.chat && <ChatPane {...p.chat} spend={undefined} shown={current === 'chat'} onClose={() => setTab('main')} />}
        </main>
      </div>
    </DialogProvider>
  )
}
