// What a Plan model call is for, and what the Plan chat may use (plans/aielia_planner_plan.html, H6). The cap, the per-model prices, the
// models, the permissions, the activity log and Stop are the shared parts Write uses; only the names below are Plan's. Pure.
import { callTypeByOpening, type CallType, type ChatMessage, type WorkPlan } from '@buildaharness/runtime'

/** The only tools the Plan chat's model is offered: search and page reading. It changes a plan by returning operations. */
export const PLAN_TOOL_NAMES: readonly string[] = ['web_search', 'fetch_url']

/** Each structured step names its own type when it calls (`withCallType`); a call with no name is the chat answering. */
export const PLAN_CALL_TYPES: readonly CallType[] = [
  { id: 'intent', label: 'Reading what a message asks for', marker: '' },
  { id: 'capture', label: 'Remembering decisions and constraints', marker: '' },
  { id: 'operations', label: 'Changing the plan', marker: '' },
  { id: 'draft', label: 'Drafting tasks', marker: '' },
  { id: 'check', label: 'Reviewing the plan', marker: '' },
  { id: 'chat', label: 'Chat', marker: '' },
]

export const classifyPlanCall = (messages: readonly ChatMessage[]): string => callTypeByOpening(messages, PLAN_CALL_TYPES.filter((t) => t.marker))?.id ?? 'chat'

export const planCallTypeLabel = (id: string): string => PLAN_CALL_TYPES.find((t) => t.id === id)?.label ?? id

/** Where Plan keeps its activity records (the shared activity log). */
export const PLAN_ACTIVITY_KEY = 'planner:activity'

export type PlanWorkKind = 'answer' | 'change' | 'draft' | 'check'

const STEPS: Record<PlanWorkKind, readonly string[]> = {
  answer: ['Reading your plan', 'Writing the answer'],
  change: ['Noting what you said', 'Working out the change', 'Checking it against the plan'],
  draft: ['Noting what you said', 'Drafting the tasks', 'Checking them against the plan'],
  check: ['Reading your plan', 'Reviewing it', 'Listing what I found'],
}

/** The progress checklist for a kind of job (shared work-progress part). */
export const planWorkPlan = (kind: PlanWorkKind): WorkPlan => ({ steps: [...STEPS[kind]] })
