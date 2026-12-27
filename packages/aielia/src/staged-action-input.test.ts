// What the claude-cli backend hands the approval prompt for an action its tool server already staged.
import { describe, it, expect } from 'vitest'
import { adoptStagedCall } from '@buildaharness/runtime'
import { stagedActionInput } from './claude-cli-prompt.js'
import { formatEmailApprovalReason } from './email.js'

describe('stagedActionInput', () => {
  it('keeps every recipient of a staged email, so the approval prompt names them all', async () => {
    const input = stagedActionInput({ id: 'e1', stagedAt: '2026-01-01T00:00:00.000Z', kind: 'email', to: 'a@example.com', cc: 'c@example.com', bcc: 'hidden@example.com', subject: 's', body: 'b' })
    const reasons = { email: (p: Record<string, unknown>) => formatEmailApprovalReason(p as Parameters<typeof formatEmailApprovalReason>[0]) }
    const paused = await adoptStagedCall({ id: 't', name: '__staged_action', input }, reasons as never, 'shell')
    expect(paused.reason).toContain('Cc: c@example.com')
    expect(paused.reason).toContain('Bcc: hidden@example.com')
  })
})
