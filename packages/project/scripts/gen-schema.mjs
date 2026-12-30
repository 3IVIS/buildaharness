// Writes project.schema.json and settings.schema.json from the zod schemas (build first: npm run build -w packages/project).
import { writeFileSync } from 'node:fs'
import { toJsonSchema } from '@buildaharness/flow-spec/json-schema'
import { ProjectManifest, ProjectSettings } from '../dist/src/index.js'

const out = (schema, title, file) =>
  writeFileSync(
    new URL(`../${file}`, import.meta.url),
    JSON.stringify({ $schema: 'http://json-schema.org/draft-07/schema#', title, ...toJsonSchema(schema) }, null, 2) + '\n',
  )
out(ProjectManifest, 'Build A Harness project file (project.json)', 'project.schema.json')
out(ProjectSettings, 'Build A Harness project settings (settings.json)', 'settings.schema.json')
