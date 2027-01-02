import { Fragment, useEffect, useRef, useState } from 'react'
import { t } from '../messages/shared'
import { useEscapeCloses } from './useEscapeCloses'
import { clampSide, DEFAULT_LAYOUT_METRICS, pickSideTab, sideRoom, sideTabOn, type KeyValuePort } from '@buildaharness/runtime'
import { AppSwitcher } from '../components/AppSwitcher'
import { APP_LABEL, availableApps, type AppId } from '../app-switch'
import { BackScope, useBackCloses } from './back-layers'
import { IconButton } from './icons'
import { panelOverlays } from './panel-overlays'
import { ChatPane, type ChatPaneProps } from './ChatPane'
import { DialogProvider } from './dialogs'
import { RailNav, type RailTab } from './RailNav'
import { applyStoredTheme } from './theme'
import { Splitter } from './Splitter'
import { currentLayout, useLayout } from './useLayout'
import './styles/index.css'
import { SiteNav } from '../components/SiteNav'

/** The room always left to the main pane while a neighbour is dragged wider. */
const MAIN_MIN = 360
const RAIL_WIDTH = 76
/** The tabs with a pane of their own, which open no side panel. */
const FIXED_TABS = ['main', 'chat']
const MORE_TAB: RailTab = { id: 'more', get label() { return t('moreTab') }, icon: 'M5 12h.5M12 12h.5M19 12h.5' }

export interface AppShellProps {
  app: AppId
  /** From appSwitchHandler; without it the title is plain text. */
  appSwitch?: (target: AppId) => void
  /** The switcher also lists the built-in screens a hosted build names no address for, as Write and Chat do. */
  builtInApps?: boolean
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
  /** The rest is for a screen that keeps more of its own around the frame (Write). */
  /** Header controls placed in the header as they are, before the `actions` box. */
  headerItems?: React.ReactNode
  /** What a screen reader calls the status line. */
  statusLabel?: string
  /** The host owns which tab is shown and whether the side panel is open ('main' is the main pane); `set` gets only what changes. */
  view?: ShellView
  /** Every side panel stays on the page while another is shown, so what was opened or typed in it is kept. */
  keepPanels?: boolean
  /** A chat column of the host's own, in place of `chat`. */
  chatPane?: (at: { shown: boolean; onClose: () => void }) => React.ReactNode
  /** The side tab the chat's button goes before (by default it is the last). */
  chatBefore?: string
  /** The frame's look: the default is that of the newer screens; Write's page leaves it off. */
  frameClass?: string
  /** File drags over the whole frame. */
  drag?: Pick<React.HTMLAttributes<HTMLDivElement>, 'onDragOver' | 'onDragLeave' | 'onDrop'>
  mainRef?: React.MutableRefObject<HTMLElement | null>
  /** The host already has a DialogProvider above the frame, so it adds none of its own. */
  ownDialogs?: boolean
  /** A side panel lying over the page stays open on a press beside it (Write: the panel is read while typing in the chat). */
  keepOnPressAway?: boolean
  /** The host's own measure and limits for a dragged column edge. */
  splits?: Partial<Record<'panel' | 'chat', { measure: () => number; limits: () => { min: number; max: number } }>>
}

export interface ShellView {
  tab: string
  open: boolean
  set: (change: { tab?: string; open?: boolean }) => void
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
 * classes, so the narrow layouts are those of styles/frame.css: on a phone the rail is a bottom bar, one pane shows at a time and the chat is a sheet.
 */
export function AppShell(p: AppShellProps): React.JSX.Element {
  // A screen opened on its own has no Settings of Chat's to read the theme from.
  useEffect(() => { if (!document.documentElement.dataset.theme) applyStoredTheme() }, [])
  const [own, setOwn] = useState({ tab: 'main', open: false })
  const { tab, open: panelOpen } = p.view ?? own
  const setView = (change: { tab?: string; open?: boolean }): void => (p.view ? p.view.set(change) : setOwn((v) => ({ ...v, ...change })))
  const ownMain = useRef<HTMLElement | null>(null)
  const main = p.mainRef ?? ownMain
  const Dialogs = p.ownDialogs ? Fragment : DialogProvider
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
    setView({ tab: goTo.tab, open: true })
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
  const hasChat = Boolean(p.chat || p.chatPane)
  const chatTab = hasChat ? [{ id: 'chat', label: p.chatLabel ?? 'Chat', icon: p.chatIcon ?? '' }] : []
  const at = barTabs.findIndex((t) => t.id === p.chatBefore)
  const rail: RailTab[] = [{ id: 'text', ...p.mainTab }, ...barTabs.slice(0, at < 0 ? barTabs.length : at), ...chatTab, ...(at < 0 ? [] : barTabs.slice(at)), ...(more.length ? [MORE_TAB] : [])]
  // The rail calls the main pane 'text', as styles/frame.css does.
  const tabOf = (id: string): string => (id === 'text' ? 'main' : id)
  const on = (id: string): boolean => sideTabOn({ tab: current, open: panelOpen }, id, FIXED_TABS)
  const isOn = (id: string): boolean => on(tabOf(id)) || (id === MORE_TAB.id && more.some((t) => on(t.id)))
  const closePanel = (): void => {
    const inside = main.current?.querySelector('.write__panel')?.contains(document.activeElement)
    setView({ open: false })
    if (inside) main.current?.querySelector<HTMLElement>('.write__rail [aria-pressed="true"]')?.focus()
  }
  // Back: on a phone whatever took the main pane's place, on a wider screen the side panel.
  const overMain = phone ? current !== 'main' : open
  useBackCloses(overMain && !resting, () => (phone ? setView({ tab: 'main' }) : closePanel()))
  // A side panel closes on Escape (the one rule, shared with Write), and one lying over the page also on a press beside it.
  useEscapeCloses(open, main, () => setView({ open: false }))
  useEffect(() => {
    if (!open || !wide() || p.keepOnPressAway) return
    const close = closePanel
    const away = (e: Event): void => {
      const panel = main.current?.querySelector('.write__panel')
      if (!panel || !panelOverlays(panel)) return
      // The rail opens and closes it itself; a dialog or a menu drawn on the page belongs to what is in the panel.
      const at = e.target as Element
      if (panel.contains(at) || !main.current?.contains(at) || at.closest('nav, [role="separator"]')) return
      close()
    }
    document.addEventListener('pointerdown', away, true)
    return () => document.removeEventListener('pointerdown', away, true)
  }, [open]) // eslint-disable-line react-hooks/exhaustive-deps -- reads the frame as it is when pressed
  function pick(id: string): void {
    const next = pickSideTab({ tab: current, open: panelOpen }, tabOf(id), { wide: wide(), fixed: FIXED_TABS })
    setResting(false)
    setView(next)
    if (next.open && !FIXED_TABS.includes(next.tab)) p.onTab?.(next.tab)
  }

  return (
    <Dialogs>
      <div className={['write', p.frameClass ?? 'write--shell', p.className].filter(Boolean).join(' ')} {...p.drag}>
        <header className="write__bar">
          <h1 className="write__title">
            <a className="brand-link" href="https://myaielia.com" target="_blank" rel="noopener noreferrer" title={t('goToSite')}>Aielia</a>{' '}
            {p.appSwitch ? <AppSwitcher current={p.app} onSelect={p.appSwitch} apps={p.builtInApps ? undefined : availableApps(p.app)} disabled={p.chat?.busy ?? p.busy} /> : APP_LABEL[p.app]}
          </h1>
          {p.badge}
          {p.headerItems}
          {p.actions && <div className="write__actions">{p.actions}</div>}
          {spend && <div className="write__headerspend">{spend}</div>}
          <SiteNav />
        </header>
        {p.notice}
        {p.status && <div className="write__status" role={p.statusLabel ? 'group' : undefined} aria-label={p.statusLabel}>{p.status}</div>}
        <main
          ref={main}
          className="write__main"
          data-chat={hasChat ? undefined : 'none'}
          data-open={open ? 'true' : 'false'}
          data-tab={current === 'main' ? 'text' : current}
          style={{ ...(sizes.panel ? { '--panel-size': `${sizes.panel}px` } : {}), ...(sizes.chat ? { '--chat-size': `${sizes.chat}px` } : {}) } as React.CSSProperties}
        >
          <RailNav tabs={rail} isOn={isOn} onPick={pick} />
          {open && <Splitter label={t('panelWidth')} axis="x" grow={1} className="write__split--panel" measure={p.splits?.panel?.measure ?? (() => width('.write__panel'))} limits={p.splits?.panel?.limits ?? limits('.write__pane--chat')} onSize={(px) => resize('panel', px)} onReset={() => resize('panel', undefined)} />}
          {hasChat && <Splitter label={t('chatWidth')} axis="x" grow={-1} className="write__split--chat" measure={p.splits?.chat?.measure ?? (() => width('.write__pane--chat'))} limits={p.splits?.chat?.limits ?? limits(open ? '.write__panel' : undefined)} onSize={(px) => resize('chat', px)} onReset={() => resize('chat', undefined)} />}
          <aside className="write__panel" aria-label={t('sidePanel')}>
            {/* A panel that stays open on a press beside it needs its own way out where it lies over the page (styles/frame.css shows it there). */}
            {open && p.keepOnPressAway && <IconButton label={t('closePanel')} icon="close" className="write__panelclose" onClick={closePanel} />}
            <BackScope on={overMain}>
            {paneTabs.map((t) => (
              <section key={t.id} className={`write__pane write__panel-pane ${current === t.id ? 'is-shown' : ''}`} aria-label={t.label}>
                <BackScope on={current === t.id}>
                {current !== t.id && !p.keepPanels ? null : t.id !== MORE_TAB.id || !more.length ? p.panel(t.id) : (
                  <ul className="write__rows">
                    {more.map((m) => <li key={m.id}><button type="button" className="write__link" onClick={() => pick(m.id)}>{m.label}</button></li>)}
                  </ul>
                )}
                </BackScope>
              </section>
            ))}
            </BackScope>
          </aside>
          <section className={`write__pane write__pane--text ${current === 'main' || current === 'chat' ? 'is-shown' : ''}`} aria-label={p.mainTab.label}>{p.children}</section>
          {p.chat && <ChatPane {...p.chat} spend={undefined} shown={current === 'chat'} onClose={() => setView({ tab: 'main' })} />}
          {p.chatPane?.({ shown: current === 'chat', onClose: () => setView({ tab: 'main' }) })}
        </main>
      </div>
    </Dialogs>
  )
}
