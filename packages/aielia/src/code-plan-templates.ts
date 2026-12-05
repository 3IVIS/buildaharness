import { DEFAULT_REGISTRY, type ProcessConcept } from '@buildaharness/harness'
import { conceptToPlanTemplate as sharedConceptToPlanTemplate, conceptPlanTemplates } from '@buildaharness/runtime'
import type { PlanTemplate } from './plan-templates/index.js'

/**
 * `AUDIT_CODE_PLAN_TEMPLATES` gate. Default **OFF**: the plan templates are the seven general-purpose ones, exactly as
 * before. On, the harness's four bundled process concepts (debug a failing test, implement a feature, review code,
 * refactor a module — `packages/harness/src/concepts/`) are offered as plan templates too, so the turn-intent
 * classifier can match a code-shaped request to one and the request goes through the ordinary plan path (approval,
 * persistence, per-step prompts, criteria). Until now nothing in aielia could reach those concepts. A truthy value
 * (`1` / `true` / `on` / `yes` / `enabled`) enables it. Read where `plan-templates` builds its list.
 */
export function codePlanTemplatesEnabled(env?: Record<string, string | undefined>): boolean {
  const source = env ?? (typeof process !== 'undefined' ? process.env : {})
  const raw = String(source.AUDIT_CODE_PLAN_TEMPLATES ?? '').trim().toLowerCase()
  return ['1', 'true', 'on', 'yes', 'enabled'].includes(raw)
}

/**
 * A process concept as a plan template (shared part `process_plan_templates`: step order, dependencies, risk and level from the concept's own
 * task graph, success criteria appended as "Done when ...", expected tools and strategy hint dropped).
 */
export function conceptToPlanTemplate(concept: ProcessConcept): PlanTemplate {
  return sharedConceptToPlanTemplate(concept) as PlanTemplate
}

let cached: Record<string, PlanTemplate> | undefined

/** The bundled process concepts as plan templates, keyed by concept id. Built once. */
export function codePlanTemplates(): Record<string, PlanTemplate> {
  if (!cached) {
    cached = conceptPlanTemplates(DEFAULT_REGISTRY) as Record<string, PlanTemplate>
  }
  return cached
}
