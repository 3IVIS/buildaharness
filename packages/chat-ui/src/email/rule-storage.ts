/** The filing rules the owner approved, kept on this computer, one list per account. They hold sender addresses and words of subjects. */
const keyOf = (accountId: string): string => `aielia-email.filing-rules.${accountId}`

export const filingRuleStorage = (accountId: string): { load(): unknown[]; save(rules: unknown[]): void } => ({
  load: () => { try { const v: unknown = JSON.parse(localStorage.getItem(keyOf(accountId)) ?? '[]'); return Array.isArray(v) ? v : [] } catch { return [] } },
  // a rule that could not be stored must not look saved
  save: (rules) => { try { localStorage.setItem(keyOf(accountId), JSON.stringify(rules)) } catch { throw new Error('The rule could not be saved: the storage on this computer is full or blocked.') } },
})

export const removeFilingRules = (accountId: string): void => { try { localStorage.removeItem(keyOf(accountId)) } catch { /* nothing was stored */ } }
