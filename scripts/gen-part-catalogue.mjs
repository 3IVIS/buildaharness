#!/usr/bin/env node
// Writes docs/app-from-parts/parts.md from packages/nodes/parts.json (the machine-readable part descriptions).
// `node scripts/gen-part-catalogue.mjs --check` fails when the file is out of date.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const manifest = JSON.parse(readFileSync(join(root, 'packages/nodes/parts.json'), 'utf8'))
const out = join(root, 'docs/app-from-parts/parts.md')

const text = (v) => (v === undefined || v === null ? '' : typeof v === 'string' ? v : JSON.stringify(v))
const cell = (v) => text(v).replace(/\|/g, '\\|').replace(/\n/g, ' ')
const shape = (schema) => {
  if (!schema || !schema.properties) return schema && schema.type ? schema.type : 'none'
  const req = new Set(schema.required ?? [])
  return Object.entries(schema.properties)
    .map(([k, v]) => `${k}${req.has(k) ? '' : '?'}: ${v.enum ? v.enum.map((e) => JSON.stringify(e)).join(' | ') : v.type ?? 'any'}${v.type === 'array' && v.items?.type ? `<${v.items.type}>` : ''}`)
    .join(', ')
}

const failureText = (f) => (f && typeof f === 'object' ? `${f.behaviour}. ${f.description}${f.statuses?.length ? ` Statuses: ${f.statuses.map((x) => `\`${x}\``).join(', ')}.` : ''}${f.throws?.length ? ` Throws: ${f.throws.map((x) => `\`${x}\``).join(', ')}.` : ''}` : text(f))

/** The section of a markdown file under a heading, up to the next heading of the same or a higher level. */
const section = (file, heading) => {
  let md
  try { md = readFileSync(join(root, file), 'utf8') } catch { return '' }
  const all = md.split('\n')
  const at = all.findIndex((l) => /^#{1,4} /.test(l) && l.replace(/^#+ /, '').trim() === heading)
  if (at < 0) return ''
  const level = all[at].match(/^#+/)[0].length
  const body = []
  for (const l of all.slice(at + 1)) {
    const m = l.match(/^(#+) /)
    if (m && m[1].length <= level) break
    body.push(l)
  }
  return body.join('\n').trim()
}

const lines = [
  '# Part catalogue',
  '',
  'Generated from `packages/nodes/parts.json` by `scripts/gen-part-catalogue.mjs`; do not edit.',
  '',
  'Every part is an ordinary function in a published library. `import` says which. **Support** is the state of the part in the four framework exports (LangGraph, CrewAI, Mastra, Microsoft Agent Framework): `supported` only where a test runs it there.',
  '',
  '| Part | Role | What it does |',
  '|---|---|---|',
  ...manifest.parts.map((p) => `| [\`${p.id}\`](#${p.id.replace(/[^a-z0-9_]/gi, '').toLowerCase()}) | ${p.kind} / ${p.role} | ${cell(p.description)} |`),
  '',
]

for (const p of manifest.parts) {
  lines.push(`## ${p.id}`, '', p.description, '')
  lines.push(`- **Import:** \`${p.implementation?.import ?? ''}\`: ${(p.implementation?.exports ?? []).map((e) => `\`${e}\``).join(', ')}`)
  if (p.implementation?.types?.length) lines.push(`- **Types:** ${p.implementation.types.map((e) => `\`${e}\``).join(', ')}`)
  lines.push(`- **Model calls:** ${text(p.modelCalls)}. **Approval:** ${text(p.approval)}. **Effects:** ${text(p.effects?.level)}${p.effects?.storage?.length ? `; stores: ${p.effects.storage.join('; ')}` : ''}${p.effects?.network?.length ? `; network: ${p.effects.network.join('; ')}` : ''}`)
  if (p.ports?.length) lines.push(`- **Ports it needs:** ${p.ports.map((x) => `\`${x.name}\` (${x.type}${x.required ? ', required' : ', optional'}): ${x.description}`).join('; ')}`)
  if (p.failure) lines.push(`- **Failure:** ${failureText(p.failure)}`)
  if (p.outsideText) lines.push(`- **Outside text:** ${text(p.outsideText)}`)
  if (p.limits) lines.push(`- **Limits:** ${text(p.limits)}`)
  lines.push(`- **Support:** ${Object.entries(p.support ?? {}).map(([k, v]) => `${k}: ${v}`).join(', ')}`)
    if (p.operations?.length) {
    lines.push('', '| Operation | What it does | Input | Output |', '|---|---|---|---|')
    for (const o of p.operations) lines.push(`| \`${o.export}\` | ${cell(o.description)} | ${cell(shape(o.input))} | ${cell(o.output ? shape(o.output) : o.returns)} |`)
  }
  const note = p.docs?.heading ? section(p.docs.file, p.docs.heading) : ''
  if (note) lines.push('', '### Usage note', '', note.replace(/^#/gm, '####'))
  lines.push('')
}

const content = lines.join('\n')
if (process.argv.includes('--check')) {
  let current = ''
  try { current = readFileSync(out, 'utf8') } catch { /* missing */ }
  if (current !== content) { console.error('docs/app-from-parts/parts.md is out of date: run node scripts/gen-part-catalogue.mjs'); process.exit(1) }
  console.log('part catalogue: ok')
} else {
  mkdirSync(dirname(out), { recursive: true })
  writeFileSync(out, content)
  console.log(`wrote ${out}`)
}
