/**
 * The mode-valued settings of Aielia as data for the shared `features` part: id, words, default, and the variable that pins them.
 * The `*-flag.ts` readers resolve through these rows (see `mode-from-env.ts`). Each is changed by `/config set` (config key =
 * `id`), so `who` is `user` and the config store, not the part's store, keeps the choice.
 */
import { DEFAULT_LAYER_POLICY_MODE, LAYER_POLICY_MODES } from '@buildaharness/harness'
import type { FeatureDef } from '@buildaharness/runtime'

const ENABLED_DISABLED = ['enabled', 'disabled'] as const

const mode = (id: string, env: string, description: string, def: string, choices: readonly string[] = ENABLED_DISABLED): FeatureDef => ({ id, kind: 'mode', description, default: def, choices, who: 'user', env })

export const MODE_FEATURES = {
  ambiguityGuardMode: mode('ambiguityGuardMode', 'ASSISTANT_AMBIGUITY_GUARD', 'Ask before acting on an ambiguous request', 'disabled'),
  askMode: mode('askMode', 'ASSISTANT_ASK_MODE', 'The harness may ask the user a question', 'disabled'),
  goalGraphMode: mode('goalGraphMode', 'ASSISTANT_GOAL_GRAPH', 'Goal tree and steering', 'enabled'),
  goalGraphSuggestMode: mode('goalGraphSuggestMode', 'ASSISTANT_GOAL_GRAPH_SUGGEST', 'Next-step options from the goal tree', 'enabled'),
  layerPolicyMode: mode('layerPolicyMode', 'ASSISTANT_LAYER_POLICY', 'How layer policy is decided: fixed rules, shadow recording, or adaptive', DEFAULT_LAYER_POLICY_MODE, LAYER_POLICY_MODES),
  oneLoopMode: mode('oneLoopMode', 'ASSISTANT_ONE_LOOP', 'The harness drives tool calls one iteration at a time', 'enabled'),
  planGraphMode: mode('planGraphMode', 'ASSISTANT_PLAN_GRAPH', 'Read-only plan graph view', 'disabled'),
  planMode: mode('planMode', 'ASSISTANT_PLAN_MODE', 'New durable plans: gated (drafted and approved first) or legacy (handled directly)', 'legacy', ['gated', 'legacy']),
  tuiMode: mode('tuiMode', 'ASSISTANT_TUI', 'Full-screen terminal interface when attached to a terminal', 'enabled'),
  updateCheckMode: mode('updateCheckMode', 'ASSISTANT_UPDATE_CHECK', 'Check for a newer version at start', 'enabled'),
} as const satisfies Record<string, FeatureDef>
