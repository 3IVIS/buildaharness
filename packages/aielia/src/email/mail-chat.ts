// Moved to @buildaharness/runtime/mail (mail_conversation, mail_filing, mail_chat, mail_context, mail_search); this file keeps the old import path.
export {
  EMPTY_MAIL_CHAT_STATE,
  createMemoryMailChatPort,
  recordMailNote,
  removeMailNote,
  notesFor,
  buildMailSystemPrompt,
} from '../mail-contract.js'
export type {
  MailNoteTarget,
  MailNote,
  MailChatState,
  MailChatPort,
  MailKeyValueStore,
  RecordNoteResult,
} from '../mail-contract.js'
