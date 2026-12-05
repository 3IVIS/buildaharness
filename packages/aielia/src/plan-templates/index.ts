import { lookupOwn, pickByKeywords, pickIfConfident } from '@buildaharness/runtime'
import problemSolvingData from './data/problem_solving.json'
import projectPlanningData from './data/project_planning.json'
import researchAnalysisData from './data/research_analysis.json'
import decisionMakingData from './data/decision_making.json'
import processImprovementData from './data/process_improvement.json'
import contentCreationData from './data/content_creation.json'
import tripPlanningData from './data/trip_planning.json'
import { getTemplateKeywords } from '../lexical/patterns.js'
import { lexicalActive } from '../lexical/lexical-mode.js'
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

// Kept in sync with the planner agent's copy of template-keywords.json (the Python
// planner agent's own copy of the same data) — same 7 keys, same keyword lists, same insertion
// order (which decides ties, see scoreTemplates). See
// packages/aielia/src/lexical/patterns/template-keywords.json (this package's own
// canonical copy) and lexical/patterns.ts's getTemplateKeywords().
const TEMPLATE_KEYWORDS: Record<string, string[]> = getTemplateKeywords()

const DEFAULT_TEMPLATE = 'problem_solving'

/**
 * Heuristic: match description keywords to a template name. Always returns a
 * template — falls back to 'problem_solving' on zero keyword hits, exactly like
 * the Python planner agent's pick_template_for_task. Used by buildPlanFromTemplate
 * once a template has already been chosen some other way (e.g. matchTemplateIfConfident).
 * The scoring is the shared keyword_pick part; the first name wins a tie, in TEMPLATE_KEYWORDS's insertion order.
 */
export function pickTemplateForTask(description: string): string {
  return pickByKeywords(description, TEMPLATE_KEYWORDS, DEFAULT_TEMPLATE, lexicalActive('template-keywords')) // lexicalMode: inactive → every score 0
}

/**
 * Stricter variant for the planning gate (planning-classifier.ts): returns null on
 * zero keyword hits instead of defaulting to problem_solving. The gate needs "no
 * real match" to be distinguishable from "weakly matched problem_solving" — an
 * always-a-fallback heuristic can't express that distinction.
 */
export function matchTemplateIfConfident(description: string): string | null {
  return pickIfConfident(description, TEMPLATE_KEYWORDS, lexicalActive('template-keywords'))
}
