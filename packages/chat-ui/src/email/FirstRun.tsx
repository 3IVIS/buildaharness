import { t } from '../messages/email'
import { useEffect, useRef, useState } from 'react'
import { ConnectionSettings } from '../shared-ui/ConnectionSettings'
import { DialogProvider } from '../shared-ui/dialogs'
import { SetupScreen } from '../shared-ui/SetupScreen'
import { nextFirstRunStep, type EmailConnection, type FirstRunState } from './email-config'
import { NEW_CONNECTION } from '../shared-ui/connection'

export type MailKind = 'gmail' | 'graph'

export const DESKTOP_DOWNLOAD_URL = 'https://github.com/3IVIS/buildaharness/releases'

interface Props {
  state: FirstRunState
  /** Starts the sign-in for a mail provider. Absent while sign-in is not wired in this build: the buttons then say so instead of doing nothing. */
  onConnectAccount?: (kind: MailKind) => void
  onSaveConnection: (c: EmailConnection) => void
  /** Leave first run and look around the sample mailbox. */
  onSample: () => void
}

/**
 * First run, in order: connect a mail account, then connect an AI (OpenRouter first; the key is entered here because Email is its own origin).
 * Nobody has to finish either to look around: the sample mailbox is one click away at every step.
 */
export function FirstRun({ state, onConnectAccount, onSaveConnection, onSample }: Props): React.JSX.Element {
  const step = nextFirstRunStep(state)
  const [draft] = useState<EmailConnection>(NEW_CONNECTION)
  // Arriving (and on the next step) the keyboard and a screen reader start at the heading, not on the page.
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus({ preventScroll: true }) }, [step])
  return (
    <SetupScreen title={t('email')} className="email-firstrun">
      {step === 'account' && !onConnectAccount && (
        <section aria-label={t('connectYourMail')}>
          <h2 ref={heading} tabIndex={-1}>{t('yourOwnMailNeedsThe')}</h2>
          <p className="write__muted">{t('aWebPageCannotReach')}</p>
          <p><a className="email-firstrun__download" href={DESKTOP_DOWNLOAD_URL} target="_blank" rel="noreferrer">{t('getTheDesktopApp')}</a></p>
        </section>
      )}
      {step === 'account' && onConnectAccount && (
        <section aria-label={t('connectYourMail')}>
          <p className="write__muted" aria-label={t('step')}>{t('step1Of2')}</p>
          <h2 ref={heading} tabIndex={-1}>{t('connectYourMail')}</h2>
          <p className="write__muted">{t('aieliaReadsAndSortsYour')}</p>
          <div className="email-firstrun__providers">
            <button type="button" onClick={() => onConnectAccount('gmail')}>{t('connectGmail')}</button>
            <button type="button" onClick={() => onConnectAccount('graph')}>{t('connectOutlook')}</button>
          </div>
        </section>
      )}
      {step === 'ai' && <p className="write__muted" aria-label={t('step')}>{t('step2Of2')}</p>}
      {step === 'ai' && (
        <section aria-label={t('connectYourAi')}>
          <h2 ref={heading} tabIndex={-1}>{t('connectYourAi')}</h2>
          <p className="write__muted">{t('aieliaHasNoAccountOf')}</p>
          <DialogProvider><ConnectionSettings value={draft} onSave={onSaveConnection} showWeb={false} /></DialogProvider>
        </section>
      )}
      <button type="button" className="write__link" onClick={onSample}>{step === 'account' && !onConnectAccount ? t('backToTheSampleMailbox') : t('lookAroundASampleMailbox')}</button>
    </SetupScreen>
  )
}
