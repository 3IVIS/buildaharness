// The mail testkit (`@buildaharness/runtime/mail/testkit`, `mail_testkit`): a synthetic mailbox, an in-memory fake provider, a local-mail
// fixture source, the Gmail / Graph / IMAP fixture servers (over a `NetworkPort` / `ImapTransport`), the provider and cache conformance
// suites, and the labelled / hostile / question corpora with their baselines. For tests and offline demos; not for the shipped bundle.
export * from './synthetic-mailbox'
export * from './fake-provider'
export * from './local-fixture-source'
export * from './gmail-fixture-server'
export * from './graph-fixture-server'
export * from './imap-fixture-server'
export * from './provider-conformance'
export * from './cache-conformance'
export * from './labelled-corpus'
export * from './eval-baselines'
export * from './hostile-set'
export * from './mail-question-set'
export * from './offline-session'
