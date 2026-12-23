// The model reads the plan with its stored ids (`t3`), which the person never sees: what it says to them names tasks as the outline does.
// Only ids of the shape the plan itself makes are replaced. Pure: no node:* and no DOM imports.
import type { Workplan } from './model.js'
import { workplanView } from './operations.js'

/** What the model is told, wherever its words reach the person. */
export const NAME_TASKS_RULE = 'In any text the person reads, name a task by its title (and its outline number if it helps), never by its id: the person cannot see ids. '

export function namePlanTasks(text: string, ...plans: (Workplan | undefined)[]): string {
  const names = new Map<string, string>()
  // a later plan wins: the newest numbering is the one on screen
  for (const plan of plans) {
    if (!plan) continue
    // the numbers do not depend on the day
    const { numbers } = workplanView(plan, '2000-01-01')
    for (const task of plan.tasks) names.set(task.id, `${numbers[task.id]} "${task.title.trim() || 'Untitled task'}"`)
  }
  if (names.size === 0) return text
  return text.replace(/\bt\d+\b( +"[^"\n]*")?/g, (found, quoted: string | undefined) => {
    const id = quoted ? found.slice(0, -quoted.length) : found
    return names.get(id) ?? found
  })
}
