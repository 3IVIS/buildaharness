// Versioned stored formats: read a stored value that carries a format version, upgrade it step by step to the current
// version, and refuse what this app cannot read completely. Nothing is ever loaded partly, and it never throws on bad data.
// Pure: no node:* and no DOM imports.

/** The part of a schema this part needs (a zod schema fits). */
export interface FormatSchema<T> {
  safeParse(raw: unknown): { success: true; data: T } | { success: false; error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> } }
}

export interface FormatMessages {
  notObject: string
  noVersion: string
  newer: (found: number, current: number) => string
  /** `where` is the dotted path of the first problem, or `the top level`. */
  damaged: (where: string, message: string) => string
  step: (from: number, message: string) => string
  missingStep: (from: number) => string
}

export interface FormatDefinition<T> {
  name: string
  /** The version this app writes. */
  current: number
  /** The field holding the version. Default `formatVersion`. */
  versionField?: string
  /** Checks the upgraded value. When absent the upgraded value is returned as it is. */
  schema?: FormatSchema<T>
  /** `steps[n]` upgrades a value of version n to version n+1 (it may return a new object; it must not rely on mutation). The version field is set by this part. */
  steps?: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>>
  /** Repairs inside the current version, run after the check, in order. Each must be safe to run again (idempotent), and may not change the version. */
  settle?: ReadonlyArray<(value: T) => T>
  /** Keep fields the schema does not know (default true). A schema that strips them would otherwise drop them silently. */
  keepUnknown?: boolean
  /** What to do with an older version that has no step: `refuse` (default) or `accept` it as it is, keeping its stored version. `accept` exists for apps whose older files were always read unchanged. */
  olderWithoutStep?: 'refuse' | 'accept'
  messages?: Partial<FormatMessages>
}

export type FormatRead<T> = { ok: true; value: T; from: number; migrated: boolean } | { ok: false; reason: string; code: 'not_object' | 'no_version' | 'newer' | 'damaged' | 'step_failed' | 'missing_step' }

export interface Format<T> {
  readonly name: string
  readonly current: number
  read(raw: unknown): FormatRead<T>
  /** Plain JSON of the value with the version field set to `current`. */
  write(value: T): Record<string, unknown>
}

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)

export function defineFormat<T = Record<string, unknown>>(def: FormatDefinition<T>): Format<T> {
  const field = def.versionField ?? 'formatVersion'
  const keep = def.keepUnknown ?? true
  const msg: FormatMessages = {
    notObject: `The ${def.name} is not a JSON object.`,
    noVersion: `The ${def.name} has no format version.`,
    newer: (found, current) => `The ${def.name} is format version ${found}, newer than this app understands (${current}). Update the app to open it.`,
    damaged: (where, message) => `The ${def.name} is damaged at ${where}: ${message}.`,
    step: (from, message) => `The ${def.name} could not be upgraded from format version ${from}: ${message}`,
    missingStep: (from) => `The ${def.name} is format version ${from}, and this app has no way to upgrade it.`,
    ...def.messages,
  }
  return {
    name: def.name,
    current: def.current,
    read(raw) {
      if (!isRecord(raw)) return { ok: false, code: 'not_object', reason: msg.notObject }
      const version = raw[field]
      if (typeof version !== 'number' || !Number.isInteger(version)) return { ok: false, code: 'no_version', reason: msg.noVersion }
      if (version > def.current) return { ok: false, code: 'newer', reason: msg.newer(version, def.current) }
      let work: Record<string, unknown> = { ...raw }
      for (let v = version; v < def.current; v++) {
        const step = def.steps?.[v]
        if (!step) {
          if (def.olderWithoutStep === 'accept') break
          return { ok: false, code: 'missing_step', reason: msg.missingStep(v) }
        }
        try {
          work = { ...step({ ...work }), [field]: v + 1 }
        } catch (e) {
          return { ok: false, code: 'step_failed', reason: msg.step(v, e instanceof Error ? e.message : String(e)) }
        }
      }
      let value: T
      if (def.schema) {
        const parsed = def.schema.safeParse(work)
        if (!parsed.success) {
          const first = parsed.error.issues[0]
          return { ok: false, code: 'damaged', reason: msg.damaged(first?.path.join('.') || 'the top level', first?.message ?? 'unreadable') }
        }
        value = keep && isRecord(parsed.data) ? ({ ...work, ...parsed.data } as T) : parsed.data
      } else value = work as T
      for (const fix of def.settle ?? []) value = fix(value)
      return { ok: true, value, from: version, migrated: version !== def.current }
    },
    write(value) {
      return { ...(JSON.parse(JSON.stringify(value)) as Record<string, unknown>), [field]: def.current }
    },
  }
}
