/**
 * Part: checking a stored record against a field schema written as data (string, number, integer, boolean, enum, literal, optional, default,
 * a list, a map, a nested object, and what to do with a field the schema does not name). It gives the problems in the order of the schema, each
 * with the path of the field and the words zod's English messages use, so an app that moved from a zod schema to a design refuses a damaged
 * record with the same reason. Fits `defineFormat`'s `schema` (`fieldsFormatSchema`). Pure: no node:* and no DOM imports.
 */

export type FieldKind = 'string' | 'number' | 'integer' | 'boolean' | 'enum' | 'literal' | 'list' | 'map' | 'object' | 'any'

/** One field (or the element of a list or a map). */
export interface FieldType {
  type: FieldKind
  /** enum: the allowed values. literal: the one value. */
  values?: readonly string[]
  /** number and integer: inclusive limits. */
  min?: number
  max?: number
  /** list and map: the type of an element or a value. */
  of?: FieldType
  /** object: the name of the record kind that describes it. */
  ref?: string
  /** A missing field is fine. */
  optional?: boolean
  /** A missing field is filled with this. */
  default?: unknown
}

export type UnknownFields = 'strip' | 'reject' | 'keep'

export interface RecordKind {
  fields: Record<string, FieldType>
  /** What to do with a field the kind does not name: `strip` (leave it out, the default), `reject` (a problem) or `keep`. */
  unknown?: UnknownFields
}

export interface FieldSchema {
  /** The name of the record kind the value itself is. */
  root: string
  records: Record<string, RecordKind>
}

export interface FieldIssue {
  path: (string | number)[]
  message: string
}

export type FieldsResult = { ok: true; value: unknown } | { ok: false; issues: FieldIssue[] }

const isRecord = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)

function typeName(v: unknown): string {
  if (v === undefined) return 'undefined'
  if (v === null) return 'null'
  if (Array.isArray(v)) return 'array'
  if (typeof v === 'number') return Number.isFinite(v) ? 'number' : String(v)
  return typeof v
}

const options = (values: readonly string[]): string => `Invalid option: expected one of ${values.map((v) => JSON.stringify(v)).join('|')}`
const clone = <T>(v: T): T => (v === undefined ? v : (JSON.parse(JSON.stringify(v)) as T))

export function validateFields(schema: FieldSchema, value: unknown): FieldsResult {
  const issues: FieldIssue[] = []
  const wrong = (path: (string | number)[], expected: string, v: unknown): void => {
    issues.push({ path, message: `Invalid input: expected ${expected}, received ${typeName(v)}` })
  }

  function readRecord(name: string, v: unknown, path: (string | number)[]): unknown {
    const kind = schema.records[name]
    if (!kind) throw new Error(`record_fields: no record kind "${name}"`)
    if (!isRecord(v)) {
      wrong(path, 'object', v)
      return undefined
    }
    const out: Record<string, unknown> = {}
    for (const [key, type] of Object.entries(kind.fields)) {
      const read = readField(type, v[key], [...path, key])
      if (read !== undefined) out[key] = read
    }
    const policy = kind.unknown ?? 'strip'
    const extra = Object.keys(v).filter((k) => !(k in kind.fields))
    if (policy === 'reject' && extra.length > 0) issues.push({ path, message: `Unrecognized key${extra.length > 1 ? 's' : ''}: ${extra.map((k) => JSON.stringify(k)).join(', ')}` })
    if (policy === 'keep') for (const k of extra) out[k] = v[k]
    return out
  }

  function readField(type: FieldType, v: unknown, path: (string | number)[]): unknown {
    if (v === undefined) {
      if (type.default !== undefined) return clone(type.default)
      if (type.optional) return undefined
    }
    return readValue(type, v, path)
  }

  function readValue(type: FieldType, v: unknown, path: (string | number)[]): unknown {
    switch (type.type) {
      case 'any':
        return v
      case 'string':
        if (typeof v !== 'string') return void wrong(path, 'string', v)
        return v
      case 'boolean':
        if (typeof v !== 'boolean') return void wrong(path, 'boolean', v)
        return v
      case 'number':
      case 'integer': {
        if (typeof v !== 'number' || !Number.isFinite(v)) return void wrong(path, 'number', v)
        if (type.type === 'integer') {
          // zod stops at a fraction; a whole number beyond the safe integers is out of range
          if (!Number.isInteger(v)) return void wrong(path, 'int', v)
          if (!Number.isSafeInteger(v)) issues.push({ path, message: v > 0 ? `Too big: expected int to be <=${Number.MAX_SAFE_INTEGER}` : `Too small: expected int to be >=${Number.MIN_SAFE_INTEGER}` })
        }
        if (type.min !== undefined && v < type.min) issues.push({ path, message: `Too small: expected number to be >=${type.min}` })
        if (type.max !== undefined && v > type.max) issues.push({ path, message: `Too big: expected number to be <=${type.max}` })
        return v
      }
      case 'literal': {
        const want = (type.values ?? [])[0]
        if (v !== want) return void issues.push({ path, message: `Invalid input: expected ${JSON.stringify(want)}` })
        return v
      }
      case 'enum': {
        const values = type.values ?? []
        if (typeof v !== 'string' || !values.includes(v)) return void issues.push({ path, message: options(values) })
        return v
      }
      case 'list': {
        if (!Array.isArray(v)) return void wrong(path, 'array', v)
        const of = type.of ?? { type: 'any' as const }
        return v.map((item, i) => readValue(of, item, [...path, i]))
      }
      case 'map': {
        if (!isRecord(v)) return void wrong(path, 'record', v)
        const of = type.of ?? { type: 'any' as const }
        const out: Record<string, unknown> = {}
        for (const [k, item] of Object.entries(v)) out[k] = readValue(of, item, [...path, k])
        return out
      }
      case 'object':
        return readRecord(type.ref ?? '', v, path)
    }
  }

  const value_ = readRecord(schema.root, value, [])
  return issues.length > 0 ? { ok: false, issues } : { ok: true, value: value_ }
}

/** The schema as `defineFormat` takes it (`schema`): a refusal carries the first problem's path and words. */
export function fieldsFormatSchema<T = Record<string, unknown>>(schema: FieldSchema): {
  safeParse(raw: unknown): { success: true; data: T } | { success: false; error: { issues: ReadonlyArray<{ path: ReadonlyArray<PropertyKey>; message: string }> } }
} {
  return {
    safeParse(raw) {
      const r = validateFields(schema, raw)
      return r.ok ? { success: true, data: r.value as T } : { success: false, error: { issues: r.issues } }
    },
  }
}
