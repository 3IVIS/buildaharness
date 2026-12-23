import { lazy, type ComponentType, type LazyExoticComponent } from 'react'
import type { AssistantConfig } from '@buildaharness/aielia'
import type { AppId } from './app-switch'

export type NewAppId = 'plan' | 'routines'

/** What the desktop app hands a screen it hosts: its own model connection, and the ways out. */
export interface NewAppScreenProps {
  config: AssistantConfig
  onClose: () => void
  onSwitch: (target: AppId) => void
}

/**
 * The desktop screens of Plan and Routines. An app is offered on the desktop only once it has an entry here
 * (`lazy(() => import('./plan/PlanHost'))`), so an unbuilt one never shows.
 */
export const NEW_APP_SCREENS: Partial<Record<NewAppId, LazyExoticComponent<ComponentType<NewAppScreenProps>>>> = {
  plan: lazy(() => import('./planner/PlanHost')),
  routines: lazy(() => import('./routines/RoutinesHost')),
}
