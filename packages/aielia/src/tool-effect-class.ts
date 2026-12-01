import type { ToolEffectClass } from '@buildaharness/harness'
import { CHAT_TOOL_MANIFEST } from './tool-policy.js'

/**
 * AL5a: each chat tool's effect class, read from the one tool table (`CHAT_TOOL_MANIFEST`, tool-policy.ts). Feeds
 * `deriveConsequentialTools` (write / execute are consequential; `network` here is outbound read-only egress and is
 * not). Mail tools are not listed; a tool missing here is treated as consequential by `deriveConsequentialTools`.
 */
export const TOOL_EFFECT_CLASS: Record<string, ToolEffectClass> = Object.fromEntries(
  Object.entries(CHAT_TOOL_MANIFEST).map(([name, { effectClass }]) => [name, effectClass]),
)
