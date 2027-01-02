import { messages } from '@buildaharness/runtime/i18n'

/** The words of the plan approval card. */
export const english = {
  declined: 'Declined.',
  approvedWithEdits: 'Approved with edits.',
  approvedTrusted: 'Approved — file changes, commands and emails during this plan will not be asked about.',
  approved: 'Approved.',
  custom: '(custom)',
  planNamed: 'Plan {name}',
  awaiting: 'Plan awaiting approval — {name}',
  success: 'Success criteria: {criteria}',
  dropTask: 'Drop task {id}',
  drop: 'Drop',
  task: 'Task {id}',
  viewGraph: 'View as graph',
  confirmEdits: 'Confirm edits & approve',
  cancelEdits: 'Cancel edits',
  approve: 'Approve',
  approveWithEdits: 'Approve with edits',
  approveTrusted: 'Approve & stop asking: any file change, command or email during this plan goes ahead',
  decline: 'Decline',
}

export const t = messages('chat.plan-approval', english)
