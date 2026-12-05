// What to show while a job runs: a checklist, the running time and the newest finished pieces. The app supplies the words.

export interface WorkPlan {
  /** The stages of one kind of job, in order. */
  steps: readonly string[]
}

export type StepState = 'done' | 'current' | 'waiting'
export interface ChecklistItem { text: string; state: StepState }

/** The checklist with `current` in progress: earlier ones done, later ones waiting. An index past the end marks all done. */
export function checklistAt(plan: WorkPlan, current: number): ChecklistItem[] {
  return plan.steps.map((text, i) => ({ text, state: i < current ? 'done' : i === current ? 'current' : 'waiting' }))
}

/** The sentence under the checklist for the current stage. */
export function stageSentence(plan: WorkPlan, current: number): string | undefined {
  const text = plan.steps[Math.min(Math.max(current, 0), plan.steps.length - 1)]
  return text ? `${text}…` : undefined
}

/** A running time; nothing for the first few seconds, when it would only be noise. */
export function elapsedText(ms: number, after = 4000): string | undefined {
  if (ms < after) return undefined
  const s = Math.floor(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, '0')}s`
}

export type ResultTone = 'good' | 'warn' | 'bad'
export interface ResultLine { text: string; tone: ResultTone }

/** The newest few, so a long run does not push the rest away. */
export function recentResults(lines: readonly ResultLine[], line: ResultLine, keep = 4): ResultLine[] {
  return [...lines, line].slice(-keep)
}
