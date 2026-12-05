import { TaskGraph } from '@buildaharness/harness'

/*
 * A process concept (an ordered, dependency-linked list of steps with success criteria, as the harness bundles them) turned into the plan
 * template a plan drafting call is seeded from. The concept is read by its fields only (`ProcessConceptLike`), so the harness's own
 * concept type fits without being named here, and so does any app's.
 */

/** A step of a concept: only its success criteria are read here (the step's order and text come from the seeded task graph). */
export interface ProcessStepLike {
  successCriteria: readonly string[]
}

/** What the conversion needs of a process concept. The harness's `ProcessConcept` has all of it. */
export interface ProcessConceptLike {
  id: string
  schemaVersion: string
  description: string
  successCriteria: readonly string[]
  steps: readonly ProcessStepLike[]
  /** Fills a task graph with the concept's steps (ids prefixed `<concept id>:`). */
  seedTaskGraph(graph: TaskGraph): void
}

/** One step of a plan template. */
export interface ProcessPlanTask {
  id: string
  title: string
  description: string
  depends_on: string[]
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH'
  abstraction_level: number
  parallel_write_domains: string[]
}

/** A plan template made from a concept. */
export interface ProcessPlanTemplate {
  name: string
  version: string
  success_criteria: string
  tags: string[]
  tasks: ProcessPlanTask[]
  metadata: Record<string, unknown>
}

/** Where concepts are looked up (the harness's registry fits). */
export interface ProcessConceptSource<C extends ProcessConceptLike = ProcessConceptLike> {
  listAvailable(): string[]
  load(id: string): C
}

/**
 * A process concept as a plan template. Step order, dependencies, risk and abstraction level come from the concept's own task graph (the
 * level mapping is not copied here); a step's success criteria are appended to its text as "Done when ..." because a plan task has no
 * criteria field of its own. Dropped on purpose: the concept's expected tools (their names are not the app's tools and would mislead the
 * model) and its strategy hint (a plan task has nowhere to carry it). A plan drafting call seeds from `title` only, so the step's sentence
 * and its criteria ride in the title.
 */
export function conceptToPlanTemplate(concept: ProcessConceptLike): ProcessPlanTemplate {
  const graph = new TaskGraph()
  concept.seedTaskGraph(graph)
  const prefix = `${concept.id}:`
  const strip = (id: string): string => (id.startsWith(prefix) ? id.slice(prefix.length) : id)
  const tasks: ProcessPlanTask[] = graph.tasks.map((t, i) => {
    const step = concept.steps[i]
    const criteria = step.successCriteria.length > 0 ? ` Done when: ${step.successCriteria.join('; ')}.` : ''
    const text = `${t.description}${criteria}`
    return {
      id: strip(t.id),
      title: text,
      description: text,
      depends_on: t.depends_on.map(strip),
      risk_level: t.risk_level,
      abstraction_level: t.abstraction_level,
      parallel_write_domains: [],
    }
  })
  return {
    name: concept.id,
    version: concept.schemaVersion,
    success_criteria: concept.successCriteria.join(' '),
    tags: ['code', concept.id],
    tasks,
    metadata: { source: 'process_concept', description: concept.description },
  }
}

/** Every concept of a source as a plan template, keyed by concept id. Not cached: the caller keeps the result. */
export function conceptPlanTemplates(source: ProcessConceptSource): Record<string, ProcessPlanTemplate> {
  return Object.fromEntries(source.listAvailable().map((id) => [id, conceptToPlanTemplate(source.load(id))]))
}
