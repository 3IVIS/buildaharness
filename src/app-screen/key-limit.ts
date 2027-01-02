// A shared app is written by a stranger, so the page takes only a key whose loss is bounded outside our code (plan
// plans/app_web_export_plan.md, layer 12): an OpenRouter key with its own low limit that does not renew, or a DeepSeek account
// whose prepaid balance is low. The provider is asked; nothing the design says is used.
export type LimitedProvider = 'openrouter' | 'deepseek'

/** The most a key or balance may hold. DeepSeek accounts may be in yuan. */
export const CEILING = { USD: 5, CNY: 35 } as const

export type KeyVerdict =
  | { ok: true; /** What can still be spent with it. */ left: number; currency: 'USD' | 'CNY' }
  | { ok: false; message: string }

const URLS: Record<LimitedProvider, string> = { openrouter: 'https://openrouter.ai/api/v1/key', deepseek: 'https://api.deepseek.com/user/balance' }

const no = (message: string): KeyVerdict => ({ ok: false, message })
const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined
}

function openRouter(body: unknown): KeyVerdict {
  const data = (body as { data?: Record<string, unknown> })?.data
  if (!data) return no('OpenRouter’s answer could not be read, so the key was not used.')
  const limit = num(data.limit)
  const left = num(data.limit_remaining)
  if (limit === undefined || left === undefined) return no(`This key has no spending limit. Make a new key at OpenRouter with a limit of ${CEILING.USD} dollars or less.`)
  if (limit > CEILING.USD) return no(`This key may spend ${limit} dollars. Make a key with a limit of ${CEILING.USD} dollars or less.`)
  if (data.limit_reset) return no('This key’s limit renews by itself. Make a key whose limit does not reset.')
  if (left <= 0) return no('This key has nothing left to spend.')
  return { ok: true, left, currency: 'USD' }
}

function deepSeek(body: unknown): KeyVerdict {
  const infos = (body as { balance_infos?: { currency?: string; total_balance?: unknown }[] })?.balance_infos
  if (!Array.isArray(infos) || infos.length === 0) return no('DeepSeek’s answer could not be read, so the key was not used.')
  let usable: KeyVerdict = no('This DeepSeek account has nothing left to spend.')
  for (const info of infos) {
    const total = num(info.total_balance)
    if (total === undefined || (info.currency !== 'USD' && info.currency !== 'CNY')) return no('DeepSeek’s balance could not be read, so the key was not used.')
    if (total > CEILING[info.currency]) return no(`This DeepSeek account holds ${total} ${info.currency}. Shared apps run only with an account holding ${CEILING[info.currency]} ${info.currency} or less.`)
    if (total > 0) usable = { ok: true, left: total, currency: info.currency }
  }
  return usable
}

/** Asks the provider how much this key can spend. Anything unclear is a refusal. */
export async function checkKeyLimit(provider: LimitedProvider, key: string, fetchImpl: typeof fetch = fetch): Promise<KeyVerdict> {
  try {
    const response = await fetchImpl(URLS[provider], { headers: { Authorization: `Bearer ${key}` }, redirect: 'error', credentials: 'omit' })
    if (response.status === 401 || response.status === 403) return no('The provider did not accept this key.')
    if (!response.ok) return no(`The provider could not be asked about this key (${response.status}). Try again.`)
    const body: unknown = await response.json()
    return provider === 'openrouter' ? openRouter(body) : deepSeek(body)
  } catch {
    return no('The provider could not be reached to check this key, so it was not used.')
  }
}
