import { listBlock } from './turn-sequencer'

export interface StandingRulesPorts<Cl, Pl, O> {
  classification: Cl
  /** The plan the session works on, or null. */
  plan: Pl | null
  /** Which opt-in layers this message runs under (the layer policy). */
  resolveOptIn(classification: Cl): O
  /** Receives the opt-in resolution before anything else is read (the tool loop uses it). */
  setOptIn(optIn: O): void
  /** True when standing constraints are handled at all. */
  constraintsOn: boolean
  /** Records what the message lifts and states and returns the rules in force. */
  applyConstraints(classification: Cl): Promise<string[]>
  constraintsLead: string
  constraintsTail: string
  /** True when the message only asks about the plan, so it is answered from the plan's recorded state. */
  isPlanQuestionRouted(plan: Pl | null, classification: Cl): boolean
  planStateBlock(plan: Pl): string
  /** True when a stuck plan is to be kept out of the run (the message does not carry it on). */
  shouldSetAside(plan: Pl | null, classification: Cl): boolean
  stuckPlanNudge(plan: Pl): string
}

export interface StandingRulesResult<Pl, O> {
  /** Text to append to the system prompt (empty when nothing applies). */
  promptAddition: string
  optInPlan: O
  planQuestionPlan: Pl | null
  setAsidePlan: Pl | null
}

/**
 * The standing-rules stage: the opt-in layers for this message, the rules the user stated or lifted (told to the model, this message's included),
 * a message that only asks about the plan (answered from its state, the plan kept out of the run) and a stuck plan set aside (kept out, the
 * reply asks whether to retry). A question about the plan takes precedence over setting it aside.
 */
export async function runStandingRulesStage<Cl, Pl, O>(ports: StandingRulesPorts<Cl, Pl, O>): Promise<StandingRulesResult<Pl, O>> {
  const optInPlan = ports.resolveOptIn(ports.classification)
  ports.setOptIn(optInPlan)
  let promptAddition = ''
  if (ports.constraintsOn) {
    const inForce = await ports.applyConstraints(ports.classification)
    promptAddition += listBlock({ lead: ports.constraintsLead, items: inForce, tail: ports.constraintsTail })
  }
  const planQuestionPlan = ports.isPlanQuestionRouted(ports.plan, ports.classification) ? ports.plan : null
  if (planQuestionPlan) promptAddition += ports.planStateBlock(planQuestionPlan)
  const setAsidePlan = !planQuestionPlan && ports.shouldSetAside(ports.plan, ports.classification) ? ports.plan : null
  if (setAsidePlan) promptAddition += ports.stuckPlanNudge(setAsidePlan)
  return { promptAddition, optInPlan, planQuestionPlan, setAsidePlan }
}
