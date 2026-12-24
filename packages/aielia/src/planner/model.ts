// The stored plan of Aielia Plan (plans/aielia_planner_plan.html, section 3): versioned schemas, and reading a stored record. A damaged
// record is refused with the reason, never loaded partly. "Planner"/"Workplan", because "plan" already means the agent's own execution plan.
// Pure: no node:* and no DOM imports.
import { z } from 'zod'
import { AppRefSchema, defineFormat, dependencyProblem, treeProblems } from '@buildaharness/runtime'
import type { DependencyScope, FormatRead } from '@buildaharness/runtime'

export const WORKPLAN_VERSION = 1

/** Dependencies are stored in the shared link_graph shape; this is the kind of link that is one. */
export const WORKPLAN_DEPENDENCY: DependencyScope = { kind: 'depends', type: 'task' }

const isDay = (text: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text)

export const DaySchema = z.string().refine(isDay, 'not a calendar day (YYYY-MM-DD)')
export const WorkplanStatusSchema = z.enum(['todo', 'doing', 'blocked', 'done', 'dropped'])
export const DurationSchema = z.number().int().min(0).max(36_600)
export const LagSchema = z.number().int().min(-36_600).max(36_600)

const id = z.string().min(1)
const end = z.object({ type: z.literal('task'), id })

export const WorkplanTaskSchema = z.object({
  id,
  /** Absent for a top-level task. */
  parentId: id.optional(),
  order: z.number().int().min(0),
  title: z.string(),
  notes: z.string(),
  doneWhen: z.string(),
  /** On a task with children, status, duration and actual dates are not read: they come from the children. */
  status: WorkplanStatusSchema,
  blockedReason: z.string().optional(),
  /** Working days; 0 is a milestone. */
  duration: DurationSchema.optional(),
  /** The duration is a model's estimate the person has not edited or confirmed. */
  durationGuess: z.boolean().optional(),
  notBefore: DaySchema.optional(),
  due: DaySchema.optional(),
  actualStart: DaySchema.optional(),
  actualFinish: DaySchema.optional(),
  owner: z.string().optional(),
  origin: z.enum(['person', 'model']),
  /** Things in other apps that belong to the task, such as its Write article. Set by the person, never by a model. */
  refs: z.array(AppRefSchema).optional(),
})

export const WorkplanLinkSchema = z.object({
  id,
  kind: z.literal('depends'),
  from: end,
  to: end,
  /** `drawn`: by the person, or confirmed by them. A model changes one only after a preview. */
  origin: z.enum(['drawn', 'proposed']),
  lag: LagSchema,
  /** Why the later task needs the earlier one. */
  reason: z.string().optional(),
})

const recordEntry = z.object({ id, text: z.string(), at: z.string().optional() })

/** An issue of the judged review (6.4) also has its `kind`, what else it is `about`, a severity and the operations that would fix it. */
export const WorkplanIssueSchema = z.object({
  id,
  text: z.string(),
  taskIds: z.array(id),
  dismissed: z.boolean().optional(),
  kind: z.string().optional(),
  about: z.string().optional(),
  severity: z.string().optional(),
  ops: z.array(z.unknown()).optional(),
})

export const WorkplanSchema = z
  .object({
    formatVersion: z.literal(WORKPLAN_VERSION),
    id,
    title: z.string(),
    goal: z.string(),
    doneMeans: z.string(),
    projectStart: DaySchema.optional(),
    deadline: DaySchema.optional(),
    calendar: z.object({ workingDays: z.array(z.number().int().min(0).max(6)).min(1), holidays: z.array(DaySchema) }),
    tasks: z.array(WorkplanTaskSchema),
    links: z.array(WorkplanLinkSchema),
    record: z.object({ decisions: z.array(recordEntry), constraints: z.array(recordEntry), assumptions: z.array(recordEntry), questions: z.array(recordEntry) }),
    issues: z.array(WorkplanIssueSchema),
    revision: z.number().int().min(0),
  })
  .superRefine((plan, ctx) => {
    const fail = (path: string, message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path: [path], message })
    for (const p of treeProblems(plan.tasks)) fail('tasks', `task ${p.id}: ${p.problem.replace('_', ' ')}`)
    const tasks = new Set(plan.tasks.map((t) => t.id))
    const links = new Set<string>()
    for (const l of plan.links) {
      if (links.has(l.id)) fail('links', `link ${l.id}: duplicate id`)
      links.add(l.id)
      for (const at of [l.from.id, l.to.id]) if (!tasks.has(at)) fail('links', `link ${l.id}: there is no task ${at}`)
    }
    const problem = dependencyProblem(plan.tasks, plan.links, WORKPLAN_DEPENDENCY)
    if (problem?.reason === 'circle') fail('links', `the dependencies make a circle: ${problem.circle.join(' → ')}`)
    else if (problem) fail('links', 'a dependency joins a task with itself or with a task above it')
  })

export type WorkplanStatus = z.infer<typeof WorkplanStatusSchema>
export type WorkplanTask = z.infer<typeof WorkplanTaskSchema>
export type WorkplanLink = z.infer<typeof WorkplanLinkSchema>
export type WorkplanIssue = z.infer<typeof WorkplanIssueSchema>
export type Workplan = z.infer<typeof WorkplanSchema>

const format = defineFormat<Workplan>({ name: 'plan', current: WORKPLAN_VERSION, schema: WorkplanSchema })

export function readWorkplan(raw: unknown): FormatRead<Workplan> {
  return format.read(raw)
}

export function createWorkplan(planId: string, title = ''): Workplan {
  return {
    formatVersion: WORKPLAN_VERSION,
    id: planId,
    title,
    goal: '',
    doneMeans: '',
    calendar: { workingDays: [1, 2, 3, 4, 5], holidays: [] },
    tasks: [],
    links: [],
    record: { decisions: [], constraints: [], assumptions: [], questions: [] },
    issues: [],
    revision: 0,
  }
}
