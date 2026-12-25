// "Email me when something waits": off until the person switches it on. The note goes only to the person's own address, which
// the host takes from their mail setup (never typed, never from a model or a page), and its words are fixed, so it holds no
// routine, page or mail text. The yes is a standing allowance for that one address: it does not carry over to another.
// No node:* and no DOM imports.
import { allAllowed, grantAllowance } from '@buildaharness/runtime'
import type { Allowance, MemoryAdapter } from '@buildaharness/runtime'
import { parseAddressList, SendCoordinator } from '@buildaharness/runtime/mail'
import type { SendingProvider } from '@buildaharness/runtime/mail'

export const EMAIL_ME_SUBJECT = 'Aielia: a routine is waiting for you'
export const EMAIL_ME_BODY =
  'A routine is waiting for your yes. Open Aielia on your computer to look at it.\n\n' +
  'To stop these notes, switch off "Email me when something waits" in Routines settings, or run "aielia routines email-me off".'

const KEY = 'runner:email-me'

export interface EmailMeStatus {
  /** The person's own address. Absent where mail cannot be sent from here or the address is not known. */
  address?: string
  on: boolean
}

export interface EmailMe {
  status(): Promise<EmailMeStatus>
  /** False, and nothing changes, where it cannot be switched on. */
  set(on: boolean): Promise<boolean>
  /** Sends the note if it is switched on; throws when it could not be sent. */
  tell(): Promise<void>
}

/** The one address of a mail setting, also written as `Name <a@b>`. Undefined, never a throw, when it is not one. */
function oneAddress(value: string | undefined): string | undefined {
  try {
    const parsed = parseAddressList(value && (/<([^<>]*)>\s*$/.exec(value)?.[1] ?? value))
    return parsed.length === 1 ? parsed[0]!.address : undefined
  } catch {
    return undefined
  }
}

export function createEmailMe(ports: { state: Pick<MemoryAdapter, 'get' | 'set' | 'delete'>; provider?: SendingProvider; ownAddress?: string }): EmailMe {
  const { state, provider, ownAddress } = ports
  const own = provider ? oneAddress(ownAddress) : undefined
  const status: EmailMe['status'] = async () => {
    const allowed = (await state.get(KEY)) as Allowance | null | undefined
    return { ...(own && { address: own }), on: !!own && allAllowed(allowed ?? undefined, 0, [own.toLowerCase()]) }
  }
  return {
    status,
    async set(on) {
      if (!on) await state.delete(KEY)
      else if (own) await state.set(KEY, grantAllowance([own.toLowerCase()], 0))
      else return false
      return true
    },
    async tell() {
      if (!(await status()).on) return
      const sender = new SendCoordinator(provider!)
      const staged = await sender.stage({ to: [{ address: own! }], cc: [], bcc: [], subject: EMAIL_ME_SUBJECT, textBody: EMAIL_ME_BODY })
      await sender.approve(staged.id, staged.fingerprint)
    },
  }
}
