// The shared part's test kit (@buildaharness/runtime/plan-viewer/testkit); only the plan template data below is the app's.
import { templatePlansFrom } from '@buildaharness/runtime/plan-viewer/testkit'
import type { VizNode } from '@buildaharness/runtime'
import contentCreation from '../../plan-templates/data/content_creation.json'
import decisionMaking from '../../plan-templates/data/decision_making.json'
import problemSolving from '../../plan-templates/data/problem_solving.json'
import processImprovement from '../../plan-templates/data/process_improvement.json'
import projectPlanning from '../../plan-templates/data/project_planning.json'
import researchAnalysis from '../../plan-templates/data/research_analysis.json'
import tripPlanning from '../../plan-templates/data/trip_planning.json'

export * from '@buildaharness/runtime/plan-viewer/testkit'

const TEMPLATES = { contentCreation, decisionMaking, problemSolving, processImprovement, projectPlanning, researchAnalysis, tripPlanning } as const

/**
 * The seven real plan templates shipped with aielia, converted to nodes with a goal node added
 * (what a user of the product actually gets). Statuses are assigned by progress so each one exercises
 * done / running / pending.
 */
export function templatePlans(): Record<string, VizNode[]> {
  return templatePlansFrom(TEMPLATES)
}
