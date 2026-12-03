// Moved to @buildaharness/runtime/mail (mail_review_window); this file keeps the old import path.
export {
  REVIEW_WINDOW_DAYS,
  ReviewWindowSchema,
  REVIEW_WINDOWS,
  DEFAULT_REVIEW_WINDOW,
  TASK_DAYS,
  daysPhrase,
  reviewWindowLabel,
  windowSince,
  reviewWindowKeys,
  loadReviewWindow,
  saveReviewWindow,
  syncForWindow,
} from '../mail-contract.js'
export type {
  ReviewWindow,
  TaskDays,
  WindowSyncResult,
} from '../mail-contract.js'
