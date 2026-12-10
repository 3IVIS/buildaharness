import { lookupOwn } from '@buildaharness/runtime'
import problemSolvingData from './data/problem_solving.json'
import projectPlanningData from './data/project_planning.json'
import researchAnalysisData from './data/research_analysis.json'
import decisionMakingData from './data/decision_making.json'
import processImprovementData from './data/process_improvement.json'
import contentCreationData from './data/content_creation.json'
import tripPlanningData from './data/trip_planning.json'
import { codePlanTemplates, codePlanTemplatesEnabled } from '../code-plan-templates.js'

export interface PlanTask {
  id: string
  title: string
  description: string
  depends_on: string[]
  risk_level: 'LOW' | 'MEDIUM' | 'HIGH'
  abstraction_level: number
  parallel_write_domains: string[]
}

export interface PlanTemplate {
  name: string
  version: string
  success_criteria: string
  tags: string[]
  tasks: PlanTask[]
  metadata: Record<string, unknown>
}

/**
 * Mirrored byte-for-byte from the Python planner agent's canonical plan templates (a drift
 * check for the two lives outside this repo). Bundled
 * as static imports (not read from disk at runtime) so this loader works unchanged
 * in the browser build, not just the CLI/Node one.
 */
const TEMPLATES: Record<string, PlanTemplate> = {
  problem_solving: problemSolvingData as PlanTemplate,
  project_planning: projectPlanningData as PlanTemplate,
  research_analysis: researchAnalysisData as PlanTemplate,
  decision_making: decisionMakingData as PlanTemplate,
  process_improvement: processImprovementData as PlanTemplate,
  content_creation: contentCreationData as PlanTemplate,
  trip_planning: tripPlanningData as PlanTemplate,
}

/** The general templates, plus — only under AUDIT_CODE_PLAN_TEMPLATES — the four code-work ones (code-plan-templates.ts). */
function activeTemplates(): Record<string, PlanTemplate> {
  return codePlanTemplatesEnabled() ? { ...TEMPLATES, ...codePlanTemplates() } : TEMPLATES
}

export function loadTemplate(name: string): PlanTemplate {
  // `name` can come from model output: lookupOwn finds own properties only, so "constructor"/"toString" throw instead of resolving.
  return lookupOwn(activeTemplates(), name, (n) => `Unknown plan template: "${n}"`)
}

export function listTemplateNames(): string[] {
  return Object.keys(activeTemplates())
}
