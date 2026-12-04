/**
 * Cheap pre-validation of a suggestion (`proposal_lifecycle`), run before any model-spending check. Every reason that
 * applies is reported, not just the first. No pattern matching over natural language: task-specific identifiers are
 * checked against an injected list of forbidden exact ids. What a surface is, which paths are kernel, and the facts about
 * a layer switch (pinned, in force, requirements unmet, protected) are the app's, read through `ValidatorPorts`.
 */
import type { HarnessSuggestion } from './proposal-record'
import type { SurfaceValueSchema } from './advisor-surfaces'

export type RejectionReason =
  | 'unknown_surface'
  | 'kernel_surface'
  | 'bad_value_shape'
  | 'noop'
  | 'already_in_force'
  | 'operator_pinned'
  | 'unmet_requires'
  | 'dismissed_fingerprint'
  | 'protected_layer_reduction'
  | 'capability_beyond_grant'
  | 'edit_too_large'
  | 'unresolved_evidence'
  | 'model_limited_cluster'
  | 'unknown_reference'
  | 'task_specific_identifier'

/** What the checks read of a surface. */
export interface ValidatorSurface {
  valueSchema: SurfaceValueSchema
  path?: string
}

/** The facts about the layer switch a surface carries, answered by the app for one proposed boolean value. */
export interface ValidatorLayerFacts {
  /** An operator has pinned the flag. */
  pinned: boolean
  /** The state in force now. */
  current: boolean
  /** Turning it on would leave a requirement unmet. */
  unmetWhenOn: boolean
  /** The layer may never be reduced. */
  protected: boolean
}

export interface ValidatorPorts<S extends ValidatorSurface = ValidatorSurface> {
  findSurface(id: string): S | undefined
  /** True when the path is on the kernel list (the private extension is the port's business). */
  isKernelPath(path: string): boolean
  /** Layer facts for a surface that is a layer switch; undefined for any other surface. */
  layerFacts?(surface: S): ValidatorLayerFacts | undefined
  /** Whether a layer id or flag named by a change exists. */
  referenceExists(ref: string): boolean
}

export interface ValidatorContext {
  dismissedFingerprints?: ReadonlySet<string>
  /** Capabilities the user has granted. */
  grant?: ReadonlySet<string>
  /** Largest allowed size of the serialised change, in characters. */
  editSizeCap?: number
  /** True when the ref names a real failing train run. Absent resolver means no ref resolves. */
  resolveEvidenceRef?: (ref: string) => boolean
  /** Cluster signatures marked model-limited (the unaided model fails, no harness change would help). */
  modelLimitedClusters?: ReadonlySet<string>
  /** Exact task ids and case identifiers that must not appear in authored text. */
  forbiddenIds?: readonly string[]
}

export interface ValidationResult {
  ok: boolean
  reasons: RejectionReason[]
}

export const DEFAULT_EDIT_SIZE_CAP = 2000

function shapeOk(surface: ValidatorSurface, value: unknown): boolean {
  const s = surface.valueSchema
  switch (s.kind) {
    case 'boolean':
      return typeof value === 'boolean'
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) && (s.min === undefined || value >= s.min) && (s.max === undefined || value <= s.max)
    case 'string':
      return typeof value === 'string'
    case 'enum':
      return typeof value === 'string' && (s.values ?? []).includes(value)
  }
}

export function validateSuggestionWith<S extends ValidatorSurface>(s: HarnessSuggestion, ctx: ValidatorContext, ports: ValidatorPorts<S>): ValidationResult {
  const reasons: RejectionReason[] = []
  const add = (r: RejectionReason): void => {
    if (!reasons.includes(r)) reasons.push(r)
  }
  const surface = ports.findSurface(s.surfaceId)

  if (!surface) add('unknown_surface')
  else if (surface.path !== undefined && ports.isKernelPath(surface.path)) add('kernel_surface')

  if (s.change.kind === 'noop') add('noop')
  const value = s.change.kind === 'set' ? s.change.value : undefined

  if (surface && s.change.kind === 'set' && !shapeOk(surface, value)) add('bad_value_shape')

  const layer = surface ? ports.layerFacts?.(surface) : undefined
  if (layer && s.change.kind === 'set' && typeof value === 'boolean') {
    if (layer.pinned) add('operator_pinned')
    else if (layer.current === value) add('already_in_force')
    if (value && layer.unmetWhenOn) add('unmet_requires')
    if (!value && layer.current && layer.protected) add('protected_layer_reduction')
  }

  if (ctx.dismissedFingerprints?.has(s.fingerprint)) add('dismissed_fingerprint')

  const grant = ctx.grant ?? new Set<string>()
  if (s.capabilityNeeds.some((c) => !grant.has(c))) add('capability_beyond_grant')

  if (JSON.stringify(s.change).length > (ctx.editSizeCap ?? DEFAULT_EDIT_SIZE_CAP)) add('edit_too_large')

  const resolve = ctx.resolveEvidenceRef
  if (s.evidenceRefs.length === 0 || s.evidenceRefs.some((r) => !resolve || !resolve(r))) add('unresolved_evidence')

  if (ctx.modelLimitedClusters?.has(s.clusterSignature)) add('model_limited_cluster')

  if (s.change.kind === 'set' && (s.change.references ?? []).some((r) => !ports.referenceExists(r))) add('unknown_reference')

  const forbidden = (ctx.forbiddenIds ?? []).filter((f) => f !== '')
  if (forbidden.length > 0) {
    const authored = [s.whyNotNoop, s.regressionGuard, s.expectedEffect, typeof value === 'string' ? value : '']
    if (forbidden.some((f) => authored.some((t) => t.includes(f)))) add('task_specific_identifier')
  }

  return { ok: reasons.length === 0, reasons }
}
