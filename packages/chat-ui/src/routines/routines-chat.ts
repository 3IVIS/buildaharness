import { buildRoutineAssistantOptions, PersonalAssistant, suggestedModels, type AssistantConfig, type AssistantFeatures } from '@buildaharness/aielia'
import { safeStorage } from '../shared-ui/safe-storage'
import { defaultModelForBackend, type ILLMClient } from '@buildaharness/runtime'
import type { RoutinesChat } from './routines-services'

const CHAT_MODEL_KEY = 'aielia-routines.chat-model'

/** The chat over a connected model, in a browser tab or the desktop app. The chosen chat model is kept in this app's storage. */
export function routinesChat(config: AssistantConfig, llm: ILLMClient, features: AssistantFeatures): RoutinesChat {
  // named even when none was chosen, so that the box and each reply say which model it is (the CLI picks its own: empty)
  const chosen = safeStorage.getItem(CHAT_MODEL_KEY) || config.model || defaultModelForBackend(config.llmBackend ?? '') || ''
  return {
    llm,
    model: chosen,
    backend: config.llmBackend,
    suggestions: suggestedModels(config.llmBackend),
    setModel: (next) => safeStorage.setItem(CHAT_MODEL_KEY, next),
    assistant: (port, memory) => PersonalAssistant.create(buildRoutineAssistantOptions({ ...config, model: chosen || config.model }, { llmClient: llm, memory, features }, port)),
  }
}

export const forgetChatModel = (): void => safeStorage.removeItem(CHAT_MODEL_KEY)
