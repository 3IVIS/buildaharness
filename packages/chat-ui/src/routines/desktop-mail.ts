import { t } from '../messages/helpers'
import { createEmailAccountsApp, resultOf, type AccountSettings, type MailInvoke } from '@buildaharness/aielia'
import { createTransportProvider } from '@buildaharness/runtime/mail'
import type { RoutinesHost } from './routines-services'

export type RoutineMail = Pick<NonNullable<RoutinesHost['steps']>, 'mailRead' | 'mailSend'> & {
  canSend: boolean
  /** The connected account's own address. */
  address?: string
  /** Why mail cannot be used, to be shown. */
  problem?: string
}

const noAccount = (): string => t('noMailAccount')

/** A send that cannot happen still has a preview, so the step is there and says why it fails. */
const noSending = (reason: string): RoutineMail => ({
  canSend: false,
  mailSend: { provider: createTransportProvider(async () => { throw new Error(reason) }) },
})

/**
 * The mailbox of the routines in the desktop app: the first account signed in on the Email screen that Aielia may read, or else the
 * first one. Its privacy settings are read again on every run; what it may send is the account's own switch.
 */
export async function desktopRoutineMail(invoke: MailInvoke, settings: AccountSettings): Promise<RoutineMail> {
  const accounts = createEmailAccountsApp({ settings, invoke: () => invoke })
  const view = () => resultOf(accounts.app.start('accounts'))
  try {
    const { saved } = await view()
    const record = saved.find((r) => r.aieliaMayRead) ?? saved[0]
    if (!record) return noSending(noAccount())
    await resultOf(accounts.app.start('reopenImap', { id: record.id }))
    const provider = accounts.providerOf(record.id)
    if (!provider) return noSending(noAccount())
    return {
      canSend: true,
      address: record.address,
      mailSend: { provider },
      mailRead: {
        source: provider,
        // a removed account may not be read
        privacy: async () => (await view()).accounts.find((a) => a.id === record.id)?.privacy ?? { aieliaMayRead: false, excludedFolders: [], excludedSenders: [] },
      },
    }
  } catch (error) {
    const reason = `the mail account could not be opened: ${error instanceof Error ? error.message : String(error)}`
    return { ...noSending(reason), problem: reason }
  }
}
