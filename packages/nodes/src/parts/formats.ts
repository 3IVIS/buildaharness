// Versioned stored formats: read a stored value that carries a format version, upgrade it in order, refuse a newer one.
import { anything, bool, code, effects, num, obj, oneOf, part, reports, RUNTIME, str, note } from './schema'

const result = obj({ ok: bool, value: anything, from: num, migrated: bool, reason: str, code: oneOf('not_object', 'no_version', 'newer', 'damaged', 'step_failed', 'missing_step') }, ['ok'])

export const formatParts = [
  part({
    id: 'parts.versioned_format',
    description: 'A stored format with a version number: reads a stored value, runs the app\'s upgrade steps in order up to the current version, refuses a version newer than the app knows with a reason that says to update, keeps fields it does not know, and never loads partly. Repairs that belong to one version run after the check and are safe to run again.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['defineFormat'], types: ['Format', 'FormatDefinition', 'FormatRead', 'FormatSchema', 'FormatMessages'] },
    operations: [
      { export: 'defineFormat', description: 'Define a format: its name, the current version, the check, the upgrade steps and the repairs.', input: obj({ name: str, current: num, versionField: str }, ['name', 'current']), code: [code('steps', 'Upgrade steps, one per older version (step n turns version n into n+1).', 'FormatDefinition'), code('schema', 'The check of the upgraded value (a zod schema fits).', 'FormatSchema')], returns: 'Format' },
      { export: 'defineFormat', method: 'read', description: 'Read a stored value: the value, the version it had and whether it was upgraded, or a reason it was refused.', input: obj({ raw: anything }, ['raw']), code: [], output: result, returns: 'FormatRead' },
      { export: 'defineFormat', method: 'write', description: 'Plain JSON of a value, stamped with the current version.', input: obj({ value: anything }, ['value']), code: [], output: anything },
    ],
    ports: [],
    effects: effects('none', []),
    approval: 'none',
    failure: reports('read returns ok false with a code and a reason for something that is not an object, has no version, is newer than the app, fails the check, or whose step throws or is missing; it never throws on bad data and never returns part of a value.', ['not_object', 'no_version', 'newer', 'damaged', 'step_failed', 'missing_step']),
    codegen: [],
    limits: 'It reads one value; where the value is kept and how its folder or key is laid out is the app\'s. Exports to a framework do not carry stored formats.',
    docs: note('Versioned formats'),
  }),
]
