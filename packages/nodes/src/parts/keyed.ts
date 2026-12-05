// Records kept as JSON files by key.
import { anything, code, effects, list, obj, oneOf, optional, part, port, reports, RUNTIME, str, note, num } from './schema'

const read = obj({ status: oneOf('ok', 'missing', 'corrupt'), value: anything, reason: oneOf('invalid', 'unreadable') }, ['status'])
const keyArg = obj({ key: str }, ['key'])

export const keyedParts = [
  part({
    id: 'parts.keyed_record',
    description: 'Records of one kind kept as JSON files in a folder, by key: each written through a temporary file and a rename, read back through a check and an upgrade of older formats, listed, deleted. A record that does not read is reported and left as it is.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createKeyedRecordStore', 'atomicWriteText', 'safeFileStem'], types: ['KeyedRecordStore', 'KeyedRecordStoreOptions', 'KeyedRecordRead'] },
    operations: [
      { export: 'createKeyedRecordStore', description: 'The store of one folder.', input: obj({ dir: str, suffix: str, versionField: str, indent: num }, ['dir', 'suffix']), code: [code('backend', 'The files (FsBackend).', 'FsBackend'), optional('validate', 'Whether a read record fits; false or a throw makes it corrupt.'), optional('upgrade', 'Maps an older format to the current one: (value, version) => value.')], returns: 'KeyedRecordStore' },
      { export: 'createKeyedRecordStore', method: 'get', description: 'One record: ok, missing, or corrupt (invalid, or unreadable). A corrupt file is not touched.', input: keyArg, code: [], output: read, returns: 'KeyedRecordRead' },
      { export: 'createKeyedRecordStore', method: 'put', description: 'Write a record atomically, making the folder first.', input: obj({ key: str, value: anything }, ['key', 'value']), code: [] },
      { export: 'createKeyedRecordStore', method: 'remove', description: 'Delete a record; quiet when there is none.', input: keyArg, code: [] },
      { export: 'createKeyedRecordStore', method: 'list', description: 'Every record of the folder with its key and how it read.', input: obj(), code: [], output: list(obj({ key: str, read }, ['key', 'read'])) },
      { export: 'createKeyedRecordStore', method: 'pathOf', description: 'The path of a key\'s file.', input: keyArg, code: [], output: str },
      { export: 'atomicWriteText', description: 'Write a text file through a temporary file and a rename (a plain write when the backend cannot rename).', input: obj({ path: str, contents: str }, ['path', 'contents']), code: [code('backend', 'The files (FsBackend).', 'FsBackend')] },
      { export: 'safeFileStem', description: 'A file name stem for an id: unsafe characters become _, and an id that needed that gets a hash of the original appended, so two ids never share a file.', input: obj({ id: str }, ['id']), code: [], output: str },
    ],
    ports: [port('backend', 'FsBackend', 'The files.', { nodePort: 'files' })],
    effects: effects('reversible', ['one JSON file per record in the folder']),
    approval: 'none',
    failure: reports('get reports a corrupt record instead of throwing; put and remove throw when the files cannot be written. A failed write leaves the old file whole.', ['corrupt'], ['Error']),
    limits: 'One writer at a time per key: there is no lock, so two writers racing on one key keep the later rename. The key is the file name, so a list returns the name stems, not the original ids.',
    docs: note('Keyed record store'),
  }),
]
