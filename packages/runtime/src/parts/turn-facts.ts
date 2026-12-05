// The facts of one turn: what the lexical pass found, plus what the classifier stated when the model-inferred path is on, merged and de-duplicated. A caller
// that seeds a harness run's current-turn facts and the memory writer that records them use this one function, so both see the identical list.
import { mergeTurnFacts } from './fact-memory-core'

export interface TurnFactsPorts<F extends { text: string }, S> {
  /** The lexical pass over the user's message (source `user_asserted`). */
  lexical: (message: string, origin: string) => F[]
  /** One fact from a classifier-stated fact (source `model_inferred`). */
  fromStated: (stated: S, at: string, origin: string) => F
  /** The single read of the model-inferred switch: the layer policy's verdict (default on) unless a flag was set explicitly, and the flag itself. */
  modelInferredOn: (policyEnabled: boolean) => boolean
  now: () => string
}

/** The merged, de-duplicated facts of a turn; the origin of each is `turn:<sessionId>`. */
export function buildTurnFactsWith<F extends { text: string }, S>(ports: TurnFactsPorts<F, S>, sessionId: string, userMessage: string, statedFacts: readonly S[], policyEnabled = true): F[] {
  const origin = `turn:${sessionId}`
  const llmFacts = ports.modelInferredOn(policyEnabled) ? statedFacts.map((fact) => ports.fromStated(fact, ports.now(), origin)) : []
  return mergeTurnFacts(ports.lexical(userMessage, origin), llmFacts)
}
