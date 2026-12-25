import { NO_PLAN_FILTER, planOwners, type PlanFilter, type Workplan } from '@buildaharness/aielia'
import { RowMenu } from '../shared-ui/RowMenu'

const TICKS: { key: 'chain' | 'overdue' | 'hideDone'; label: string }[] = [
  { key: 'chain', label: 'Only what sets the end date' },
  { key: 'overdue', label: 'Only overdue' },
  { key: 'hideDone', label: 'Hide done' },
]

/** The words box and the menu of filters above the outline and the timeline. */
export function FilterBar({ plan, filter, onFilter }: { plan: Workplan; filter: PlanFilter; onFilter: (next: PlanFilter) => void }): React.JSX.Element {
  const owners = planOwners(plan)
  const set = (fields: Partial<PlanFilter>): void => onFilter({ ...filter, ...fields })
  const picked = TICKS.filter((t) => filter[t.key]).length + (filter.owner ? 1 : 0)
  return (
    <div className="plan-filter">
      <input type="search" aria-label="Filter tasks" placeholder="Filter tasks" value={filter.text} onChange={(e) => set({ text: e.target.value })} />
      <RowMenu label="Filters" summary={picked ? `Filters (${picked})` : 'Filters'} keepOpen>
        {TICKS.map((t) => <label key={t.key}><input type="checkbox" checked={filter[t.key]} onChange={(e) => set({ [t.key]: e.target.checked })} />{t.label}</label>)}
        {owners.length > 0 && (
          <label>Owner
            <select value={filter.owner} onChange={(e) => set({ owner: e.target.value })}>
              <option value="">Anyone</option>
              {owners.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </label>
        )}
        <button type="button" disabled={!picked && !filter.text} onClick={(e) => {
          // The button goes off with the last filter. The menu's own button takes the keyboard: a text box would bring up a phone's keys.
          e.currentTarget.closest('details')?.querySelector('summary')?.focus()
          onFilter(NO_PLAN_FILTER)
        }}>Show everything</button>
      </RowMenu>
    </div>
  )
}
