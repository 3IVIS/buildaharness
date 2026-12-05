// Instruction-fragment slots: the shared `instruction_fragments` part (nothing of Aielia's own is in it).
export {
  FRAGMENT_PHASES, FRAGMENT_SLOT_CAP, PROTECTED_BASE_PARAGRAPH, EMPTY_FRAGMENTS,
  sanitizeFragment, parseFragments, loadInstructionFragments, renderFragmentBlock, withInstructionFragments,
} from '@buildaharness/runtime'
export type { FragmentPhase, InstructionFragments, FragmentLoader } from '@buildaharness/runtime'
