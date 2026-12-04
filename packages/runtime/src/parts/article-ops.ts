// Operations that read a record by id, compute a change from it and (usually) save it: declared as a table of functions of the loaded record
// and turned into methods of `(id, ...args)`. The table says what each operation computes; the loading, the saving and the order (load, compute,
// save only when the operation says so, give the result) are written once. Shared part (parts.article_ops). Pure: no node:* and no DOM imports.

/** What an operation computed: the result to give, and the record to save first (absent: nothing is saved). */
export interface OpOutcome<B, R> {
  save?: B
  result: R
}

/** The record store the methods run over. */
export interface RecordOpsPort<B> {
  /** Loads the record; throws when there is none. */
  get(id: string): Promise<B>
  save(id: string, record: B): Promise<void>
}

/** One operation: the loaded record and the operation's own arguments in, the outcome out (it may be asynchronous and may throw). */
export type RecordOp<B, A extends unknown[], R> = (record: B, ...args: A) => OpOutcome<B, R> | Promise<OpOutcome<B, R>>

/** The methods of a table: each takes the record id first, then the operation's arguments, and gives the result. */
export type RecordOps<B, T> = {
  [K in keyof T]: T[K] extends (record: B, ...args: infer A) => infer O ? (id: string, ...args: A) => Promise<Awaited<O> extends { result: infer R } ? R : never> : never
}

/** An outcome that saves `record` and gives `result`. */
export function saves<B, R>(record: B, result: R): OpOutcome<B, R> {
  return { save: record, result }
}

/** An outcome that saves nothing and gives `result`. */
export function gives<R>(result: R): { result: R } {
  return { result }
}

/** Builds the methods of a table over a record store. */
export function createRecordOps<B, T extends { [name: string]: (record: B, ...args: never[]) => OpOutcome<B, unknown> | Promise<OpOutcome<B, unknown>> }>(port: RecordOpsPort<B>, table: T): RecordOps<B, T> {
  const methods: Record<string, unknown> = {}
  for (const [name, op] of Object.entries(table)) {
    methods[name] = async (id: string, ...args: unknown[]): Promise<unknown> => {
      const record = await port.get(id)
      const outcome = await (op as (record: B, ...a: unknown[]) => OpOutcome<B, unknown> | Promise<OpOutcome<B, unknown>>)(record, ...args)
      if (outcome.save !== undefined) await port.save(id, outcome.save)
      return outcome.result
    }
  }
  return methods as RecordOps<B, T>
}
