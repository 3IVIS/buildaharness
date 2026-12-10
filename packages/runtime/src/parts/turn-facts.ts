// The facts of one turn: what the classifier stated when the model-inferred path is on. A caller
// that seeds a harness run's current-turn facts and the memory writer that records them use this one function, so both see the identical list.
export interface TurnFactsPorts<F extends { text: string }, S> {
  /** One fact from a classifier-stated fact (source `model_inferred`). */
  fromStated: (stated: S, at: string, origin: string) => F
  /** The single read of the model-inferred switch: the layer policy's verdict (default on) unless a flag was set explicitly, and the flag itself. */
  modelInferredOn: (policyEnabled: boolean) => boolean
  now: () => string
}

/** The facts of a turn: the classifier's stated facts when the model-inferred path is on, else none; the origin of each is `turn:<sessionId>`. */
export function buildTurnFactsWith<F extends { text: string }, S>(ports: TurnFactsPorts<F, S>, sessionId: string, statedFacts: readonly S[], policyEnabled = true): F[] {
  const origin = `turn:${sessionId}`
  return ports.modelInferredOn(policyEnabled) ? statedFacts.map((fact) => ports.fromStated(fact, ports.now(), origin)) : []
}
