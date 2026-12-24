import { useEffect, useRef, useState } from 'react'

/** The settings, over the mailbox and just under its header, so the button that opened them stays where it can be pressed again. */
export function SettingsSheet({ children }: { children: React.ReactNode }): React.JSX.Element {
  const anchor = useRef<HTMLDivElement>(null)
  const [top, setTop] = useState(0)
  useEffect(() => {
    const place = (): void => {
      const header = anchor.current?.parentElement?.querySelector('header')
      if (header && anchor.current) setTop(Math.max(0, header.getBoundingClientRect().bottom - anchor.current.getBoundingClientRect().top))
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [])
  return <div className="email-settings-anchor" ref={anchor}><div className="email-settings-panel" style={{ top }}>{children}</div></div>
}
