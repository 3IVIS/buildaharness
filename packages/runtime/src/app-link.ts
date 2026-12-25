// A link from a thing in one app to a thing in another, and the message one app hands to another to make or open it. Pure: no node:* and no
// DOM imports. A handoff can arrive in a page address that anyone could have written, so reading one checks its shape and limits its text.
import { z } from 'zod'

/** Ids become storage keys, so only letters, digits, "-" and "_" are accepted. */
export const AppRefSchema = z.object({
  app: z.string().regex(/^[a-z]{1,32}$/),
  kind: z.string().regex(/^[a-z_]{1,32}$/),
  id: z.string().regex(/^[\w-]{1,64}$/),
})
export type AppRef = z.infer<typeof AppRefSchema>

export const HANDOFF_TITLE_CHARS = 200
export const HANDOFF_NOTES_CHARS = 1000

const clean = (max: number) => z.string().transform((s) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, max))
const title = clean(HANDOFF_TITLE_CHARS)

export const HandoffSchema = z.discriminatedUnion('action', [
  /** Another app asks for a new task. The receiver asks the person before adding it. */
  z.object({ action: z.literal('new_task'), title: title.pipe(z.string().min(1)), notes: clean(HANDOFF_NOTES_CHARS).optional() }),
  /** Open the thing `ref` names, making it with `title` if it is not there yet. */
  z.object({ action: z.literal('open'), ref: AppRefSchema, title }),
])
export type Handoff = z.infer<typeof HandoffSchema>

const PREFIX = '#handoff='

/** The handoff as the fragment of a page address. A fragment is not sent to the server. */
export function handoffFragment(handoff: Handoff): string {
  return PREFIX + encodeURIComponent(JSON.stringify(HandoffSchema.parse(handoff)))
}

export const isHandoffFragment = (hash: string): boolean => hash.startsWith(PREFIX)

export function readHandoffFragment(hash: string): Handoff | undefined {
  if (!isHandoffFragment(hash) || hash.length > 20_000) return undefined
  try {
    const read = HandoffSchema.safeParse(JSON.parse(decodeURIComponent(hash.slice(PREFIX.length))))
    return read.success ? read.data : undefined
  } catch {
    return undefined
  }
}
