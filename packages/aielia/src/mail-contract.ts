// The one door from aielia to the shared mail contract (like shared-parts.ts): email/ modules import this file, not the library, so the source scan in email/privacy.test.ts (no email module reaches an LLM client) stays strict.
export * from '@buildaharness/runtime/mail'
