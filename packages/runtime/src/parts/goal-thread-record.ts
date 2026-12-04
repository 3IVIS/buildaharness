// The record of a goal thread an app makes when the goal tree part asks for a new one (`NewGoalThread`): the thread of a goal with no plan yet,
// its goal text as success criteria and rationale, no tasks, not executing. The key order is the stored file's. Shared part (parts.goal_tree).
import type { GoalMode, GoalSiblingRelation, GoalStatus, NewGoalThreadInit } from './goal-tree'

export interface NewGoalThreadRecord {
  id: string
  status: GoalStatus
  relationToSiblings: GoalSiblingRelation | undefined
  siblingIds: string[] | undefined
  templateName: null
  successCriteria: string
  rationale: string
  tasks: never[]
  mode: GoalMode
  executingOnPlan: false
  createdAt: string
  updatedAt: string
}

/** The thread record for `init`; an app whose thread record has more required fields spreads this and adds them. */
export function newGoalThreadRecord(init: NewGoalThreadInit): NewGoalThreadRecord {
  return {
    id: init.id,
    status: init.status,
    relationToSiblings: init.relationToSiblings,
    siblingIds: init.siblingIds,
    templateName: null,
    successCriteria: init.description,
    rationale: init.description,
    tasks: [],
    mode: init.mode,
    executingOnPlan: false,
    createdAt: init.now,
    updatedAt: init.now,
  }
}
