import { messages } from '@buildaharness/runtime/i18n'

/** The words of the approval card. What is approved is worded by the shared code. */
export const english = {
  approvedTitle: 'Approved',
  deniedTitle: 'Denied',
  closedTitle: 'Closed',
  needsApproval: 'Needs approval',
  plannedActions: 'Planned actions',
  exactChange: 'Exact change',
  showAll: 'Show all of it',
  sample: 'This is a sample. Send your own message (if you have not yet, add a model in Settings ⚙ first) — a real high-risk request waits here until you approve it.',
  approved: 'Approved.',
  denied: 'Denied.',
  notCarriedOut: 'Not carried out here.',
  approve: 'Approve',
  deny: 'Deny',
}

export const t = messages('chat.approval', english)
