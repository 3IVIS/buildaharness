// Moved to @buildaharness/runtime/mail (style_profile); this file keeps the old import path.
import { VOICE_SYSTEM_PROMPT as shared_VOICE_SYSTEM_PROMPT } from '../mail-contract.js'

export const VOICE_SYSTEM_PROMPT = shared_VOICE_SYSTEM_PROMPT
export {
  RECIPIENT_KINDS,
  RecipientKindSchema,
  VOICE_SAMPLE_MAX_MESSAGES,
  VOICE_SAMPLE_MAX_CHARS_PER_MESSAGE,
  VOICE_SAMPLE_MAX_CHARS,
  VOICE_FIELDS,
  VoiceProfileSchema,
  emptyVoiceProfile,
  loadVoiceProfile,
  saveVoiceProfile,
  editVoice,
  renderVoiceForPrompt,
  buildVoiceSample,
  deriveVoice,
} from '../mail-contract.js'
export type {
  RecipientKind,
  VoiceField,
  VoiceEntry,
  VoiceProfile,
  VoiceModel,
  VoiceSampleOptions,
  VoiceSample,
  DerivedVoice,
} from '../mail-contract.js'
