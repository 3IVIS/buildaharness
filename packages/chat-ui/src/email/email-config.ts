import { nextMailFirstRunStep, type MailFirstRunState, type MailFirstRunStep } from '@buildaharness/aielia'
import { pageConnection } from '../shared-ui/page-connection'
import type { Connection } from '../shared-ui/connection'

/**
 * Email's own model connection. Email runs on its own origin (decision 2), so it never reads the Chat or Write key: the key is entered here on first
 * run and kept in this browser only. The shape is the shared one (OpenRouter first), stored under Email's own key.
 */
export type EmailConnection = Connection

const EMAIL_KEY = 'aielia-email.connection'

export const { load: loadEmailConnection, save: saveEmailConnection, saveOrThrow: saveEmailConnectionOrThrow, forget: clearEmailConnection } = pageConnection(EMAIL_KEY)

/** The steps of first run, in order: the shared step logic (`nextMailFirstRunStep`, @buildaharness/runtime/mail) under this app's old names. */
export type FirstRunStep = MailFirstRunStep
export type FirstRunState = MailFirstRunState
/** Which step is next: the mail account first, then the AI, then the app. */
export const nextFirstRunStep = nextMailFirstRunStep
