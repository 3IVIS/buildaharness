// The logic lives in @buildaharness/runtime/mail (through ../mail-contract.ts); this file keeps the old import path.
export {
  TODO_GROUPS,
  TODO_GROUP_LABEL,
  replyItemId,
  waitingItemId,
  scoreTriage,
  groupFor,
  recordCorrection,
  buildTodoList,
  sortTodo,
  groupTodo,
  smartFolders,
  folderGroups,
  reasonFor,
  dropCorrection,
} from '../mail-contract.js'
export type {
  TodoGroup,
  TodoCorrectionKind,
  TodoCorrection,
  ScoredTodo,
  TodoThread,
  TodoInputs,
  Scores,
  SmartFolderId,
  SmartFolder,
} from '../mail-contract.js'
