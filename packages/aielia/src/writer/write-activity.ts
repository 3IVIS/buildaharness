// The activity log is the shared part (runtime, parts/activity-log). index.ts and email/mail-spend.ts still import its names from here.
export { MAX_ACTIVITY_RECORDS, MIN_RUNS_FOR_TYPICAL, addRecord, activityReport, createActivityLog, summarizeActivity, isJobRecord, typicalMs, usuallyText, type ActivityLog, type ActivitySummary, type JobEnd as JobOutcome, type JobRecord, type KindSummary } from '@buildaharness/runtime'

/** Where Write keeps its activity records. A record's kind is a WorkKind (edit, draft, verify, publish...). */
export const ACTIVITY_KEY = 'writer:activity'
