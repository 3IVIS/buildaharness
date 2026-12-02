// The mail contract (`@buildaharness/runtime/mail`): the shared mail records, the provider interface every backend implements, the
// read side (`MailSource`) and write side (`MailWriter`) of it, the guarded provider that refuses switched-off actions before
// they reach a server, and the privacy gate that decides what a model may read. Browser-safe, no node:* imports.
export * from './model'
export * from './provider'
export * from './guarded-provider'
export * from './privacy'
export * from './item-source'
export * from './mail-source'
export * from './mail-judge'
export * from './memory-mail'
export * from './outgoing-text'
export * from './mail-change'
export * from './mail-send'
export * from './mail-decisions'
export * from './network-port'
export * from './token-source'
export * from './providers/index'
