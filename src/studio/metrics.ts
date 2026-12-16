// Simple counts of how the Studio is used, kept on this device only and OFF until the person turns them on (plan decision 10: opt-in
// counters). A count is a name and a template id: never a document, a key, a model answer or a path. Nothing is sent anywhere; the
// person can read the counts and clear them. Where storage is blocked the counts live for the tab.

export type MetricName = 'run_finished' | 'run_failed' | 'approval_shown' | 'cases_run' | 'cases_failed' | 'project_kept' | 'project_exported' | 'project_opened' | 'cap_reached'

export interface Metrics {
  enabled(): boolean
  setEnabled(on: boolean): void
  /** Counts one event under the template it happened in. Does nothing while counting is off. */
  record(name: MetricName, template: string): void
  /** The counts, `name` → `template` → n. */
  snapshot(): Record<string, Record<string, number>>
  clear(): void
}

const ON = 'bah.metrics.on'
const DATA = 'bah.metrics.counts'

export function createMetrics(storage?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>): Metrics {
  const memory = new Map<string, string>()
  const store = {
    get: (k: string): string | null => { try { return storage ? storage.getItem(k) : (memory.get(k) ?? null) } catch { return memory.get(k) ?? null } },
    set: (k: string, v: string): void => { try { if (storage) storage.setItem(k, v); else memory.set(k, v) } catch { memory.set(k, v) } },
    del: (k: string): void => { try { storage?.removeItem(k) } catch { /* blocked */ } memory.delete(k) },
  }
  const read = (): Record<string, Record<string, number>> => {
    try { return JSON.parse(store.get(DATA) ?? '{}') as Record<string, Record<string, number>> } catch { return {} }
  }
  return {
    enabled: () => store.get(ON) === '1',
    setEnabled(on) { if (on) store.set(ON, '1'); else store.del(ON) },
    record(name, template) {
      if (store.get(ON) !== '1') return
      const all = read()
      const row = (all[name] ??= {})
      row[template] = (row[template] ?? 0) + 1
      store.set(DATA, JSON.stringify(all))
    },
    snapshot: read,
    clear() { store.del(DATA) },
  }
}

/** The page's counter: the browser's localStorage where there is one. */
export const metrics: Metrics = createMetrics(typeof localStorage === 'undefined' ? undefined : localStorage)
