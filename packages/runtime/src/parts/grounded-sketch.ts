/**
 * Part: one lightweight plan sketch for a request, as advice in the reply and never a commitment: optionally look around first (a bounded,
 * read-only investigation through a port; findings become one grounding text), make one model call for the sketch (a port), tell the listener
 * that a sketch was made, and turn the result, or the lack of one, into the app's reply. It never stores a plan and stages nothing for approval.
 * Without an investigation port the sketch comes from the conversation alone. The investigation, the call, the trace and both replies are the app's.
 */

export interface GroundedSketchPorts<Finding, Sketch, Reply> {
  /** The bounded investigation; absent means no grounding. */
  investigate?: (request: string) => Promise<Finding[]>
  /** One finding as a line of the grounding text. */
  describeFinding: (finding: Finding) => string
  /** The one model call; null when no sketch could be made. */
  sketch: (request: string, grounding: string | undefined) => Promise<Sketch | null>
  /** Called once a sketch call returned (even an empty one). */
  onSketched: (request: string) => void
  /** The reply for a sketch. */
  replyFor: (sketch: Sketch) => Reply
  /** The reply when no sketch could be made. */
  replyWhenNone: Reply
}

export async function runGroundedSketch<Finding, Sketch, Reply>(request: string, ports: GroundedSketchPorts<Finding, Sketch, Reply>): Promise<Reply> {
  let grounding: string | undefined
  if (ports.investigate) {
    const findings = await ports.investigate(request)
    if (findings.length > 0) grounding = findings.map(ports.describeFinding).join('\n\n')
  }
  const result = await ports.sketch(request, grounding)
  ports.onSketched(request)
  return result ? ports.replyFor(result) : ports.replyWhenNone
}
