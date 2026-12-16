// The generator as a page uses it: no Node built-ins. Pass `options.catalogue` (the contents of parts.json); nothing is read from disk.
export { generateProject, GENERATE_TARGETS } from './generate.js'
export type { CaseFile, GenerateOptions, GenerateTarget, GeneratedFile } from './generate.js'
export { GeneratorError } from './model.js'
export type { Issue } from './model.js'
