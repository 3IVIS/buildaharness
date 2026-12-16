// Writes project.schema.json and settings.schema.json from the zod schemas (build first: npm run build -w packages/project).
import { writeFileSync } from 'node:fs'
import { zodToJsonSchema } from 'zod-to-json-schema'
import { ProjectManifest, ProjectSettings } from '../dist/src/index.js'

const out = (name, schema, title, file) =>
  writeFileSync(
    new URL(`../${file}`, import.meta.url),
    JSON.stringify({ $schema: 'http://json-schema.org/draft-07/schema#', title, ...zodToJsonSchema(schema, { name, $refStrategy: 'none' }).definitions[name] }, null, 2) + '\n',
  )
out('ProjectManifest', ProjectManifest, 'Build A Harness project file (project.json)', 'project.schema.json')
out('ProjectSettings', ProjectSettings, 'Build A Harness project settings (settings.json)', 'settings.schema.json')
