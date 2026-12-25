import { createSampleMode, type ILLMClient } from '@buildaharness/runtime'
import { PersonalAssistant, WEB_FEATURES, buildAssistantOptions, createMemoryArticleStore } from '@buildaharness/aielia'
import { toAssistantConfig } from '../shared-ui/connection'
import { assembleWriteServices, type WriteServices } from './write-services'
import { buildSampleBundle, buildSampleChat, SAMPLE_ARTICLE_ID } from './sample-article'
import { CHAT_LINES_KEY } from './WriteApp'
import recording from './sample-recording.json'

/** The backend name of the sample: what a failed step reads to say "this is a sample" rather than "check your key". */
export const SAMPLE_BACKEND = 'sample'

/** What the page says wherever a model would have answered. */
export const SAMPLE_MESSAGE = 'This is only a sample, so Aielia is not answering here. Add your AI key to try this on your own article'

/** The shared sample mode (the switch, the refusing client and the instant answer) with Write's backend name and wording. */
const sample = createSampleMode({ backend: SAMPLE_BACKEND, message: SAMPLE_MESSAGE })

/** A model client that never reaches a model: every call refuses with the sample message. Nothing leaves the browser. */
export const sampleLlm = (): ILLMClient => sample.llm()

/**
 * Write with no key: the real editor on a recorded sample article held in memory only (nothing is written to this browser), where hand edits work and
 * everything that would call a model says it is a sample. Choosing to add a key leaves this and opens the visitor's own, empty workspace.
 */
export async function createSampleServices(): Promise<WriteServices> {
  const store = createMemoryArticleStore()
  await store.save(SAMPLE_ARTICLE_ID, buildSampleBundle())
  // The recorded chat is what the page loads as the earlier conversation.
  await store.setSetting(CHAT_LINES_KEY, buildSampleChat())
  const config = toAssistantConfig(undefined, {})
  const base = await assembleWriteServices({
    store,
    llm: sampleLlm(),
    backend: SAMPLE_BACKEND,
    buildAssistant: (port, capped, model) => PersonalAssistant.create({ ...buildAssistantOptions({ ...config, model }, { llmClient: capped, features: WEB_FEATURES }), writerChat: port }),
  })
  // The sample shows the models its recording was made with, so the model box agrees with the labels on the replies.
  await base.models.setChat(recording.models.chat)
  await base.models.setAuto(recording.models.auto)
  return {
    ...base,
    // A chat message is answered at once with the sample message, and nothing the writer says is recorded.
    chat: async () => sample.answer(),
    record: async () => ({ model: SAMPLE_BACKEND, recorded: false }),
  }
}
