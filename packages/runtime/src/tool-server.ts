/**
 * Parts of a stdio tool server that runs in its own process (`@buildaharness/runtime/tool-server`). Light: no Node import, no
 * other part of the runtime beyond the approval record shape. The host supplies the socket, the file system and the tool table.
 */
export { createToolGateClient } from './parts/tool-gate-client'
export type { GateSocket, ToolGatePorts, GateDecision, ToolGateClient } from './parts/tool-gate-client'
export { createToolServerStager } from './parts/tool-server-staging'
export type { ToolServerStagerPorts, StageablePayload, ToolServerStager } from './parts/tool-server-staging'
export { createReminderFile, REMINDERS_FILE_KEY } from './parts/tool-server-reminders'
export type { ReminderFilePorts, ReminderFileRecord, ReminderFile } from './parts/tool-server-reminders'
export { runGatedTool, toolText, toolError, errorMessage, createToolFailureInjector, DEFAULT_INJECTED_FAILURE_SYMPTOM } from './parts/tool-server-skeleton'
export type { ToolServerResult, GatedToolPorts, GatedOutcome, ToolFailureInjector } from './parts/tool-server-skeleton'
export { createToolHandlers } from './parts/tool-server-handlers'
export type { ToolHandlerPorts, ToolHandlers } from './parts/tool-server-handlers'
export { isLikelyEmailAddress, switchFromEnv, offFamiliesFromEnv } from './parts/tool-server-support'
export { compileField, compileSourceLists, compileJoinedSource, testAny } from './parts/pattern-tables'
export type { PatternSource, CompiledPattern, LanguageTable } from './parts/pattern-tables'
