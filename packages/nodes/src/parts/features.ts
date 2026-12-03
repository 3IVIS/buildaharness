// Feature switches: named switches, modes and budgets with a default, who may change them, what each needs, and a caution.
import { anything, bool, code, effects, list, num, obj, oneOf, part, port, reports, RUNTIME, str, note } from './schema'

const state = obj({ id: str, value: anything, source: oneOf('pinned', 'user', 'default'), locked: bool, reason: str }, ['id', 'value', 'source', 'locked'])
const row = obj({ id: str, value: anything, source: oneOf('pinned', 'user', 'default'), locked: bool, reason: str, description: str, kind: oneOf('switch', 'mode', 'budget'), default: anything, choices: list(str), min: num, max: num, who: oneOf('user', 'operator'), requires: list(str), caution: str, env: str, changeable: bool, why: str }, ['id', 'value', 'source', 'locked', 'description', 'kind', 'default', 'who', 'requires', 'changeable'])
const idArg = obj({ id: str }, ['id'])

export const featureParts = [
  part({
    id: 'parts.features',
    description: 'Feature switches of an app: on/off switches, modes with named choices and bounded numbers, each with a default, who may change it, what it requires and a caution. The value is the operator\'s environment variable, else the user\'s saved choice, else the default; a change that is not allowed is refused with a reason.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createFeatures', 'resolveFeatures', 'parseFeatureValue', 'featureOn', 'featureMode', 'featureBudget'], types: ['FeatureDef', 'FeatureKind', 'FeatureValue', 'FeatureSource', 'FeatureState', 'FeatureRow', 'FeatureChange', 'FeatureReset', 'Features', 'FeaturesOptions'] },
    operations: [
      { export: 'createFeatures', description: 'The features of an app over its settings store.', input: obj({ key: str, env: obj() }), code: [code('defs', 'The features (FeatureDef): id, kind, default, who, requires, caution, locked, env.', 'FeatureDef'), code('store', 'Where the user\'s choices are kept (one object under the key `features`).', 'SettingsStore')], returns: 'Features' },
      { export: 'createFeatures', method: 'states', description: 'Every feature\'s state, in order.', input: obj(), code: [], output: list(state), returns: 'FeatureState' },
      { export: 'createFeatures', method: 'warnings', description: 'One line per switched-on feature of `requiresWarn` that does nothing because a switch it needs is off.', input: obj(), code: [], output: list(str) },
      { export: 'createFeatures', method: 'get', description: 'One feature\'s state.', input: idArg, code: [], output: state, returns: 'FeatureState' },
      { export: 'createFeatures', method: 'on', description: 'Whether a switch is on.', input: idArg, code: [], output: bool },
      { export: 'createFeatures', method: 'mode', description: 'The choice a mode is at.', input: idArg, code: [], output: str },
      { export: 'createFeatures', method: 'budget', description: 'The number a budget is at.', input: idArg, code: [], output: num },
      { export: 'createFeatures', method: 'settings', description: 'Rows for a settings screen: state, description, caution, who may change it, and why not now.', input: obj(), code: [], output: list(row), returns: 'FeatureRow' },
      { export: 'createFeatures', method: 'set', description: 'Save the user\'s choice, or refuse with a reason. A string is read as typed ("on", "gated", "12").', input: obj({ id: str, value: anything }, ['id', 'value']), code: [], output: obj({ ok: bool, state, notes: list(str), reason: str }, ['ok']), returns: 'FeatureChange' },
      { export: 'createFeatures', method: 'reset', description: 'Remove the user\'s choice of one feature, or of all.', input: obj({ id: str }), code: [], output: obj({ ok: bool, cleared: list(str), reason: str }, ['ok']), returns: 'FeatureReset' },
      { export: 'resolveFeatures', description: 'The same rule without a store: states from definitions, saved choices and the environment.', input: obj({ persisted: anything, env: obj() }, []), code: [code('defs', 'The features.', 'FeatureDef')], output: list(state), returns: 'FeatureState' },
      { export: 'parseFeatureValue', description: 'Read a typed-in word for a feature, or say why it does not fit.', input: obj({ raw: str }, ['raw']), code: [code('def', 'The feature.', 'FeatureDef')], output: obj({ ok: bool, value: anything, reason: str }, ['ok']) },
      { export: 'featureOn', description: 'A switch\'s value in resolved states.', input: obj({ id: str }, ['id']), code: [code('states', 'Resolved states.', 'FeatureState')], output: bool },
      { export: 'featureMode', description: 'A mode\'s value in resolved states.', input: obj({ id: str }, ['id']), code: [code('states', 'Resolved states.', 'FeatureState')], output: str },
      { export: 'featureBudget', description: 'A budget\'s value in resolved states.', input: obj({ id: str }, ['id']), code: [code('states', 'Resolved states.', 'FeatureState')], output: num },
    ],
    ports: [port('store', 'SettingsStore', 'Where the user\'s choices are kept.')],
    effects: effects('reversible', ['the user\'s feature choices under one settings key']),
    approval: 'none',
    failure: reports('set and reset return ok false with a reason for an unknown feature, a locked, pinned or operator feature, a missing requirement or a value that does not fit. A pin that is not clearly on or off holds a switch off. Definitions that repeat an id, require what does not exist or require each other in a circle throw when built. A store that fails throws.', [], ['Error']),
    codegen: [{ template: 'wiring.features', use: 'wiring', operation: 'createFeatures', provides: ['SettingsStore'] }],
    limits: 'A feature can say `requiresWarn` (an off requirement leaves its value and is reported by `warnings`, as Aielia\'s reasoning layers do) or `follows` another switch (it has no switch of its own). It decides what each feature is; what a feature does is the app\'s code, which asks featureOn, featureMode or featureBudget. Exports to a framework do not carry features.',
    docs: note('Feature switches'),
  }),
]
