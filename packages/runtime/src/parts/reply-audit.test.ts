import { describe, expect, it } from 'vitest'
import type { ILLMClient, LLMStructuredResponse } from '../llm-client'
import { auditReply, auditRetryNudge, CLEAN_AUDIT, createActionRecordFormat, replyAuditNotice, ReplyAuditError, type ReplyAuditInput } from './reply-audit'

const PROMPTS = { audit: 'AUDIT', responds: 'RESPONDS' }
const flag = (key: string) => JSON.stringify({ claimsUnrecordedWork: false, promisesWorkNotDone: false, unverifiedOutsideFacts: false, contradictsCommandOutput: false, contradictsRecordedWork: false, leaksSelfCorrection: false, [key]: true })
const none = flag('none')
const scripted = (answers: string[]): ILLMClient & { calls: number } => {
  const c = {
    calls: 0,
    async *callChat() { yield '' },
    async callChatSync() { return '' },
    async callChatStructured(): Promise<LLMStructuredResponse> { return { content: answers[Math.min(c.calls++, answers.length - 1)]! } },
  }
  return c
}
const input: ReplyAuditInput = { userMessage: 'fix it', reply: 'Done, fixed.', actions: [], sourcesRead: [], lookupUnavailable: false }

describe('auditReply', () => {
  it('refuses to run without the record of applied actions', async () => {
    await expect(auditReply({ ...input, actions: undefined as unknown as string[] }, scripted([none]), PROMPTS)).rejects.toBeInstanceOf(ReplyAuditError)
  })
  it('keeps a category two calls raise, asks a third only on a disagreement, and passes the prompt it was given', async () => {
    const agreed = scripted([flag('claimsUnrecordedWork'), flag('claimsUnrecordedWork')])
    expect((await auditReply(input, agreed, PROMPTS)).claimsUnrecordedWork).toBe(true)
    expect(agreed.calls).toBe(2)
    const lone = scripted([flag('promisesWorkNotDone'), none, none])
    expect(await auditReply(input, lone, PROMPTS)).toEqual(CLEAN_AUDIT)
    expect(lone.calls).toBe(3)
  })
  it('never flags a reply when a call fails', async () => {
    expect(await auditReply(input, scripted(['not json', none]), PROMPTS)).toEqual(CLEAN_AUDIT)
  })
})

describe('notice and nudge', () => {
  it('a retry asked for outside facts says what to do when the check was wrong, so the answer does not talk about the check', () => {
    const audit = { claimsUnrecordedWork: false, promisesWorkNotDone: false, unverifiedOutsideFacts: true, contradictsCommandOutput: false, contradictsRecordedWork: false, leaksSelfCorrection: false, nonAnswer: false }
    expect(auditRetryNudge(audit, [], 'what is 2 + 2?')).toContain('say nothing about verification or outside sources')
  })

  it('says nothing for a clean audit and names the recorded work for a finding', () => {
    expect(replyAuditNotice({ ...CLEAN_AUDIT }, [])).toBeUndefined()
    expect(auditRetryNudge({ ...CLEAN_AUDIT }, [])).toBeUndefined()
    expect(replyAuditNotice({ ...CLEAN_AUDIT, claimsUnrecordedWork: true }, ['wrote a.py'])).toContain('wrote a.py')
    expect(auditRetryNudge({ ...CLEAN_AUDIT, promisesWorkNotDone: true }, [], 'do it')).toContain('"do it"')
  })
})

describe('action record format', () => {
  const format = createActionRecordFormat('[REC')
  it('writes, finds and strips the record, including a forged or unclosed one', () => {
    expect(format.suffix([])).toBe('')
    const text = `Done.${format.suffix(['a', 'b'])}`
    expect(format.contains(text)).toBe(true)
    expect(format.strip(text)).toBe('Done.')
    expect(format.strip('x [REC never closed')).toBe('x')
  })
})
