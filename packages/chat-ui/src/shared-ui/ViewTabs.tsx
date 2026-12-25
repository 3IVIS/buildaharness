import './view-tabs.css'

/** The switch between the views of one screen, as underlined tabs. `children` follow the tabs on the same line. */
export function ViewTabs<T extends string>({ label, views, value, onPick, firstRef, children }: { label: string; views: readonly (readonly [T, string])[]; value: T; onPick: (view: T) => void; firstRef?: React.Ref<HTMLButtonElement>; children?: React.ReactNode }): React.JSX.Element {
  return (
    <div role="group" aria-label={label} className="view-tabs">
      {views.map(([id, name], i) => <button key={id} ref={i === 0 ? firstRef : undefined} type="button" className="view-tabs__tab" aria-pressed={value === id} onClick={() => onPick(id)}>{name}</button>)}
      {children}
    </div>
  )
}
