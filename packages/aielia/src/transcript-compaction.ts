// Folding a long transcript into one summary message is the shared part (`@buildaharness/runtime`, turn-sequencer): the thresholds
// (more than 40 messages or 20000 characters, the latest 10 stay), the free fold to 200-character previews and the model-written
// fold with its fallback. PersonalAssistant's persisted transcript only holds 'user'/'assistant' text messages, so a cut at any
// message boundary never orphans a tool result from its call.
export { SUMMARY_HEADER, messagesAboutToBeCompacted, compactTranscript, compactTranscriptSemantic } from '@buildaharness/runtime'
export type { CompactionResult } from '@buildaharness/runtime'
