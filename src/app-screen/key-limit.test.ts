import { describe, expect, it, vi } from 'vitest'
import { checkKeyLimit } from './key-limit'

const answering = (body: unknown, status = 200) => vi.fn(async () => new Response(JSON.stringify(body), { status }))
const router = (data: Record<string, unknown>) => answering({ data: { limit: 5, limit_remaining: 4, limit_reset: null, ...data } })
const balance = (currency: string, total_balance: string) => answering({ is_available: true, balance_infos: [{ currency, total_balance }] })

describe('the key a shared app may use', () => {
  it('takes an OpenRouter key with a low limit, asking only OpenRouter', async () => {
    const fetchImpl = router({})
    expect(await checkKeyLimit('openrouter', 'sk-x', fetchImpl)).toEqual({ ok: true, left: 4, currency: 'USD' })
    expect(fetchImpl).toHaveBeenCalledWith('https://openrouter.ai/api/v1/key', expect.objectContaining({ redirect: 'error', credentials: 'omit' }))
  })

  it.each<[string, Record<string, unknown>, RegExp]>([
    ['no limit', { limit: null, limit_remaining: null }, /no spending limit/],
    ['a high limit', { limit: 100 }, /may spend 100/],
    ['a limit that renews', { limit_reset: 'monthly' }, /renews/],
    ['nothing left', { limit_remaining: 0 }, /nothing left/],
  ])('refuses an OpenRouter key with %s', async (_n, data, message) => {
    expect(await checkKeyLimit('openrouter', 'k', router(data))).toMatchObject({ ok: false, message: expect.stringMatching(message) })
  })

  it('takes a DeepSeek account with a low balance and refuses a full one', async () => {
    expect(await checkKeyLimit('deepseek', 'k', balance('USD', '3.50'))).toEqual({ ok: true, left: 3.5, currency: 'USD' })
    expect(await checkKeyLimit('deepseek', 'k', balance('CNY', '30.00'))).toMatchObject({ ok: true })
    expect(await checkKeyLimit('deepseek', 'k', balance('CNY', '110.00'))).toMatchObject({ ok: false })
    expect(await checkKeyLimit('deepseek', 'k', balance('USD', '0.00'))).toMatchObject({ ok: false })
  })

  it('refuses whatever it cannot read or reach', async () => {
    for (const fetchImpl of [answering({}), answering('x'), answering({}, 401), answering({}, 500), vi.fn(async () => { throw new Error('offline') })]) {
      expect(await checkKeyLimit('openrouter', 'k', fetchImpl)).toMatchObject({ ok: false })
      expect(await checkKeyLimit('deepseek', 'k', fetchImpl)).toMatchObject({ ok: false })
    }
    expect(await checkKeyLimit('deepseek', 'k', balance('EUR', '1'))).toMatchObject({ ok: false })
  })
})
