/**
 * Cheap pre-validation of a `HarnessSuggestion` (plan section 5), run before any model-spending check. The checks are the shared
 * `proposal_lifecycle` part (`validateSuggestionWith`); this file is the typed adapter that answers its ports from the registry and the
 * layer settings, and keeps `validateSuggestion` and its context.
 */
import type { HarnessSuggestion } from './harness-suggestion.js'
import { validateSuggestionWith, DEFAULT_EDIT_SIZE_CAP, type RejectionReason, type ValidationResult, type ValidatorContext } from '@buildaharness/runtime'
import { findSurface, isKernelPath, protectedLayers, SURFACE_REGISTRY, type SurfaceSpec } from './harness-surfaces.js'
import { findLayer, effectiveState, unmetRequirements, LAYER_SETTINGS, type LayerChoices } from './layer-settings.js'

export type { RejectionReason, ValidationResult }
export { DEFAULT_EDIT_SIZE_CAP }

export interface ValidationContext extends ValidatorContext {
  registry?: readonly SurfaceSpec[]
  /** Extra kernel patterns (the private list), passed in by the private tree. */
  kernelExtra?: readonly string[]
  choices?: LayerChoices
  /** Layer ids whose flag an operator has pinned in the environment. */
  pinned?: ReadonlySet<string>
  env?: Record<string, string | undefined>
  protectedLayers?: ReadonlySet<string>
}

function referenceExists(ref: string): boolean {
  return LAYER_SETTINGS.some((l) => l.id === ref || l.flag === ref)
}

export function validateSuggestion(s: HarnessSuggestion, ctx: ValidationContext = {}): ValidationResult {
  const env = ctx.env ?? {}
  const pinned = ctx.pinned ?? new Set<string>()
  return validateSuggestionWith<SurfaceSpec>(s, ctx, {
    findSurface: (id) => findSurface(id, ctx.registry ?? SURFACE_REGISTRY),
    isKernelPath: (path) => isKernelPath(path, ctx.kernelExtra),
    layerFacts: (surface) => {
      const layer = surface.layerId ? findLayer(surface.layerId) : undefined
      if (!layer) return undefined
      const current = effectiveState(layer, ctx.choices, pinned, env)
      return {
        pinned: pinned.has(layer.id),
        current,
        unmetWhenOn: unmetRequirements(layer, { ...ctx.choices, [layer.id]: true }, pinned, env).length > 0,
        protected: (ctx.protectedLayers ?? protectedLayers).has(layer.id),
      }
    },
    referenceExists,
  })
}
