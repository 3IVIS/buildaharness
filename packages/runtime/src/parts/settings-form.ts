// The state of a settings form, as a reducer and a few selectors: the edited copy of the configuration, the message shown above Save, whether a save
// is running, the folder just picked, how a number field reads its text, how each layer row and group is drawn. The screen holds the reducer's state
// and draws the fields; the validation rule is the app's (it goes into `submitSettingsForm`). Generic over the configuration type.
import { messages } from '../i18n'
import { layerGroupState, layerIsOn, prepareSettingsSave, withLayerChoice } from './settings-view'

const english = {
  needsOff: 'Needs {layers}, which is off, so this has no effect.',
  alsoControls: 'Also controls: {layers}.',
  costEvidence: 'Cost: {cost}. Evidence: {evidence}.',
  sessionMessages: { one: '{count} message this session', other: '{count} messages this session' },
}
const t = messages('runtime.session', english)

export interface SettingsFormState<C> {
  form: C
  error: string | null
  saving: boolean
  pickedWorkspace: string | null
}

export type SettingsFormAction<C> =
  | { type: 'set'; key: keyof C; value: C[keyof C] }
  | { type: 'layer'; id: string; on: boolean; defaultOn: boolean }
  | { type: 'error'; error: string | null }
  | { type: 'saving'; saving: boolean }
  | { type: 'picked'; path: string }

export function initialSettingsForm<C>(config: C): SettingsFormState<C> {
  return { form: config, error: null, saving: false, pickedWorkspace: null }
}

export function settingsFormReducer<C extends { layers?: Record<string, boolean> }>(state: SettingsFormState<C>, action: SettingsFormAction<C>): SettingsFormState<C> {
  switch (action.type) {
    case 'set':
      return { ...state, form: { ...state.form, [action.key]: action.value } }
    case 'layer':
      return { ...state, form: { ...state.form, layers: withLayerChoice(state.form.layers, action.id, action.on, action.defaultOn) } }
    case 'error':
      return { ...state, error: action.error }
    case 'saving':
      return { ...state, saving: action.saving }
    case 'picked':
      return { ...state, form: { ...state.form, workspaceRoot: action.path }, pickedWorkspace: action.path }
  }
}

/** A number field's text as a setting: a positive number, or undefined (no limit) for empty, zero, negative or not a number. */
export function positiveNumberOrUndefined(text: string): number | undefined {
  const n = Number(text)
  return text && Number.isFinite(n) && n > 0 ? n : undefined
}

/** A whole-number field's text as a setting: a positive whole number, or undefined. */
export function positiveIntegerOrUndefined(text: string): number | undefined {
  const n = Number(text)
  return text && Number.isInteger(n) && n > 0 ? n : undefined
}

/** The Save button's label: saving, waiting for a reply to finish, or plain. */
export const saveButtonLabel = (s: { saving: boolean; busy: boolean }): string => (s.saving ? 'Saving…' : s.busy ? 'Save after reply' : 'Save')

/** The line under the diagnostics heading. */
export const sessionMessagesLine = (count: number): string => t('sessionMessages', { count })

/** The timeout shown next to its field: seconds, and whether it is the default. */
export function timeoutView(ms: number | undefined, defaultMs: number): { seconds: number; isDefault: boolean } {
  return { seconds: (ms ?? defaultMs) / 1000, isDefault: ms === undefined }
}

/** What a Save click does: clears the message, prepares the patch, shows a message or sends the patch while `saving` is on. Resolves once it is over. */
export async function submitSettingsForm<C extends object>(args: {
  form: C
  config: C
  keys: readonly (keyof C)[]
  touchesFields: readonly (keyof C)[]
  validate: (patch: Partial<C>, touched: boolean) => string | null
  fallbackMessage: string
  save: (patch: Partial<C>) => Promise<void>
  dispatch: (a: { type: 'error'; error: string | null } | { type: 'saving'; saving: boolean }) => void
  /** Called when the message is shown, so the screen can bring it into view. */
  onInvalid?: () => void
}): Promise<void> {
  args.dispatch({ type: 'error', error: null })
  const prepared = prepareSettingsSave(args.form, args.config, args.keys, args.touchesFields, args.validate, args.fallbackMessage)
  if (!prepared.ok) {
    args.dispatch({ type: 'error', error: prepared.error })
    args.onInvalid?.()
    return
  }
  args.dispatch({ type: 'saving', saving: true })
  try {
    await args.save(prepared.patch)
  } finally {
    args.dispatch({ type: 'saving', saving: false })
  }
}

// ---- the layer rows

export interface LayerLike { id: string; defaultOn: boolean; group: string; summary: string; cost: string; evidence: string; caution?: string; flag?: string }

export interface LayerRowView {
  id: string
  checked: boolean
  /** Set by an operator outside Settings: shown disabled with the flag that pins it. */
  pinned: boolean
  pinnedBy: string | undefined
  summary: string
  caution: string | undefined
  needs: string | null
  cost: string
  controls: string | null
}

export interface LayerGroupView {
  group: string
  title: string
  on: number
  total: number
  needsAttention: boolean
  rows: LayerRowView[]
}

/**
 * The layer groups as the screen draws them. The app says which layers exist (`layers`), what each needs that is off (`unmet`) and what each also
 * switches (`followers`); this decides what is on, pinned and open.
 */
export function layerGroupViews<L extends LayerLike>(args: {
  groups: readonly (readonly [string, string])[]
  layers: readonly L[]
  isToggleable: (layer: L) => boolean
  choices: Readonly<Record<string, boolean>> | undefined
  pins: ReadonlySet<string>
  unmet: (layer: L) => readonly { id: string }[]
  followers: (layer: L) => readonly { id: string }[]
}): LayerGroupView[] {
  return args.groups.map(([group, title]) => {
    const inGroup = args.layers.filter((l) => l.group === group && args.isToggleable(l))
    const state = layerGroupState(inGroup, args.choices, args.pins, (l) => args.unmet(l).length)
    const rows = inGroup.map((layer): LayerRowView => {
      const unmet = args.unmet(layer)
      const followers = args.followers(layer)
      return {
        id: layer.id,
        checked: layerIsOn(args.choices, layer),
        pinned: args.pins.has(layer.id),
        pinnedBy: layer.flag,
        summary: layer.summary,
        caution: layer.caution,
        needs: unmet.length > 0 ? t('needsOff', { layers: unmet.map((u) => u.id).join(', ') }) : null,
        cost: t('costEvidence', { cost: layer.cost, evidence: layer.evidence }),
        controls: followers.length > 0 ? t('alsoControls', { layers: followers.map((f) => f.id).join(', ') }) : null,
      }
    })
    return { group, title, on: state.on, total: state.total, needsAttention: state.needsAttention, rows }
  })
}
