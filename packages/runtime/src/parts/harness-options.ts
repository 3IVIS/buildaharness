// Assembling the options of one harness run. The harness takes one options object with dozens of hooks and switches; an app wires
// each from its own flags and functions. What is the same in every app is how the object is put together: a switch that is off
// leaves its key set to undefined (so the harness sees "not wired"), a group of keys exists only while its condition holds, a hook
// is built only when its condition holds, and the harness's reports are forwarded to the app's one event channel. The hooks, the flags
// that decide them and the events are the app's. Browser-safe, and typed over the options type the caller gives (no harness import).

/** One piece of the options object, in the order the keys are to appear. */
export type HarnessOptionEntry =
  | { kind: 'set'; name: string; value: unknown }
  | { kind: 'gated'; name: string; on: unknown; make: () => unknown }
  | { kind: 'spread'; on: unknown; make: () => Record<string, unknown> }

/** The typed helpers for one options type `T`; each entry names a key of `T` and what it is given must fit that key. */
export interface HarnessOptionsBuilder<T> {
  /** The key always has this value (which may itself be undefined). */
  set<K extends keyof T>(name: K, value: T[K]): HarnessOptionEntry
  /** The key is always present: `make()` while `on` (truthy), otherwise undefined (the harness reads that as not wired). `make` runs only while `on`. */
  gated<K extends keyof T>(name: K, on: unknown, make: () => T[K]): HarnessOptionEntry
  /** The key is always present: `true` while `on`, otherwise undefined. For the switches that only ever mean "yes". */
  flag<K extends keyof T>(name: K, on: unknown): HarnessOptionEntry
  /** A table of switches, in key order: each is `flag(name, on)`. The flag-driven part of an options list as data. */
  flags(table: ReadonlyArray<readonly [keyof T, unknown]>): HarnessOptionEntry[]
  /** Several keys that exist only while `on` (the keys are absent otherwise). `make` runs only while `on`. */
  group(on: unknown, make: () => Partial<T>): HarnessOptionEntry
  /** The options object: the entries applied in order, so a later entry for the same key wins. */
  assemble(entries: HarnessOptionEntry[]): T
}

export function harnessOptionsBuilder<T extends object>(): HarnessOptionsBuilder<T> {
  return {
    set: (name, value) => ({ kind: 'set', name: name as string, value }),
    gated: (name, on, make) => ({ kind: 'gated', name: name as string, on, make }),
    flag: (name, on) => ({ kind: 'gated', name: name as string, on, make: () => true }),
    flags: (table) => table.map(([name, on]) => ({ kind: 'gated', name: name as string, on, make: () => true }) as HarnessOptionEntry),
    group: (on, make) => ({ kind: 'spread', on, make: make as () => Record<string, unknown> }),
    assemble: (entries) => {
      const out: Record<string, unknown> = {}
      for (const entry of entries) {
        if (entry.kind === 'set') out[entry.name] = entry.value
        else if (entry.kind === 'gated') out[entry.name] = entry.on ? entry.make() : undefined
        else if (entry.on) Object.assign(out, entry.make())
      }
      return out as T
    },
  }
}

/** A layer report as the harness gives it. */
export interface LayerReport {
  layer: string
  fired: boolean
  reason: string
}

/** A report as an app's event channel takes it. */
export interface LayerEvent extends LayerReport {
  kind: 'layer_activity'
}

/** The hook that passes each layer's fired-or-skipped report on to `emit` as a `layer_activity` event; nothing happens without `emit`. */
export function forwardLayerActivity<E extends LayerEvent>(emit: ((event: E) => void) | undefined): (report: LayerReport) => void {
  return (report) => { emit?.({ kind: 'layer_activity', layer: report.layer, fired: report.fired, reason: report.reason } as E) }
}

/** The event for one line of a named layer's own report (the supervisor's directive or question), its reason cut to `max` characters. */
export function layerLine<E extends LayerEvent>(layer: string, fired: boolean, reason: string, max = 200): E {
  return { kind: 'layer_activity', layer, fired, reason: reason.slice(0, max) } as E
}
