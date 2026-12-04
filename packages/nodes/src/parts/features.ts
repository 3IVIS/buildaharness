// Feature switches: named switches, modes and budgets with a default, who may change them, what each needs, and a caution.
import { anything, bool, closed, code, effects, list, num, obj, oneOf, optional, part, port, reports, RUNTIME, str, note } from './schema'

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
  part({
    id: 'parts.settings_env_view',
    description: 'The views of an app\'s one settings table that its surfaces need: which keys are secret, which variable pins each key on the command line and in a build, the environment of one surface read into config overrides (only for variables that are set, so an absent one never shadows a saved value), the keys with a fixed set of words, the plain-words help and the check for a bad positive number. A new setting is one entry in the table.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['settingsEnvView', 'sharedSurface'], types: ['EnvSurface', 'EnvKeySpec', 'SettingsEnvView'] },
    operations: [
      { export: 'settingsEnvView', description: 'Define the settings of a table (with rules) and derive every view from it.', input: obj({}), code: [code('table', 'Per key: type, default, choices, secret, env, buildEnv, fromEnv, help (SettingDef).', 'SettingDef'), optional('rules', 'Combinations that cannot work (a function of the whole config returning the problem).')], returns: 'SettingsEnvView' },
      { export: 'settingsEnvView', method: 'envOverridesFrom', description: 'The overrides one surface\'s environment gives; warnings go to the sink.', input: obj({ env: obj(), surface: oneOf('cli', 'vite') }, ['env', 'surface']), code: [optional('warn', 'Where warnings go (default the console).')], output: obj() },
      { export: 'settingsEnvView', method: 'envVarFor', description: 'The variable that can pin each key on a surface.', input: obj({ surface: oneOf('cli', 'vite') }, ['surface']), code: [], output: obj() },
      { export: 'settingsEnvView', method: 'findInvalidNumeric', description: 'The positive-number settings that hold something else.', input: obj({ config: obj(), surface: oneOf('cli', 'vite'), keys: list(str) }, ['config']), code: [], output: list(str) },
    ],
    effects: effects('none'),
    failure: reports('Never throws on its own; a bad environment value becomes a warning and the key is left unset.', [], []),
    limits: 'The table, the wording of its help and what each setting does are the app\'s. It reads no environment itself: the caller passes it in. Exports to a framework do not carry it (support is missing).',
    docs: note('Settings environment view'),
  }),
  part({
    id: 'parts.layer_switches',
    description: 'The user-facing on/off surface for a set of reasoning layers (or checks), over rows of data with one environment flag each: the saved choices are written into the environment the layers already read, an operator\'s own value wins and shows as pinned, a layer without a flag is locked, a follower is on exactly when its leader is, and a layer whose requirement is off is reported, not changed. Also the change of one choice (refusing an unknown, locked or following id), the cleaning of a saved value and the grouped listing.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['createLayerSwitches', 'LayerSettingError'], types: ['LayerRowBase', 'LayerChoices', 'AppliedLayers', 'LayerSwitchesOptions', 'LayerSwitches'] },
    operations: [
      { export: 'createLayerSwitches', description: 'The switches of a row table.', input: obj({}), code: [code('rows', 'One row per layer: id, group, flag, defaultOn, summary, cost, evidence, caution, followsLayer, requires.', 'LayerRowBase'), code('options', '`sections` (the groups in order with their headings), `footer` (lines after the groups) and `listHint` (what an unknown id points to).', 'LayerSwitchesOptions')], returns: 'LayerSwitches' },
      { export: 'createLayerSwitches', method: 'applyLayerSettings', description: 'Make an environment reflect the choices; idempotent; returns the ids pinned by a value set elsewhere.', input: obj({ choices: obj(), env: obj() }, ['env']), code: [], output: obj({ pinned: list(str) }) },
      { export: 'createLayerSwitches', method: 'effectiveState', description: 'What a layer does now: the saved choice, else its default; a pinned layer reports its environment value.', input: obj({ id: str, choices: obj(), pinned: list(str), env: obj() }, ['id', 'env']), code: [], output: bool },
      { export: 'createLayerSwitches', method: 'withLayerChoice', description: 'The choices after setting (or, with undefined, clearing) one layer; throws LayerSettingError for an unknown, locked or following id.', input: obj({ choices: obj(), id: str, on: bool }, ['id']), code: [], output: obj() },
      { export: 'createLayerSwitches', method: 'sanitizeLayerChoices', description: 'Only the known, toggleable layers with a boolean.', input: obj({ raw: anything }, ['raw']), code: [], output: obj() },
      { export: 'createLayerSwitches', method: 'layerWarnings', description: 'One line per layer that is on but does nothing because a layer it needs is off.', input: obj({ choices: obj(), pinned: list(str), env: obj() }, ['env']), code: [], output: list(str) },
      { export: 'createLayerSwitches', method: 'formatLayerListing', description: 'The grouped listing with marks (on, off, locked, follows), notes (changed, pinned), cost, evidence, needs and caution.', input: obj({ choices: obj(), pinned: list(str), env: obj() }, ['env']), code: [], output: str },
    ],
    effects: effects('reversible', ['the environment object it is given (the layers\' own flags)']),
    failure: closed('withLayerChoice throws LayerSettingError for a change that is not allowed; nothing else throws.', ['LayerSettingError']),
    limits: 'What the rows say (flags, defaults, cost and evidence wording) and what each layer does are the app\'s. It sits on the `features` resolution for the saved-choice-else-default rule; `requires` is reported and never enforced. Exports to a framework do not carry it (support is missing).',
    docs: note('Layer switches'),
  }),
]
