#!/usr/bin/env node
/**
 * Agent memory framework, phase M8 (shared contract).
 *
 * Generates the memory component's pure-data decision constants from one canonical source,
 * spec/memory-core.json (same pattern as spec/gen-harness-core.mjs):
 *
 *   spec/memory-core.json  ──►  packages/aielia/src/_memory-core-generated.ts
 *
 * Algorithms are written in TypeScript and pinned by conformance fixtures; only constants and
 * decision tables are generated. (The Python output, adapter/harness/agent_memory/_core_generated.py,
 * was deleted with the Python memory twin on 2026-12-09.)
 *
 * Usage:
 *   node spec/gen-memory-core.mjs            # regenerate the file
 *   node spec/gen-memory-core.mjs --check    # CI mode: exit 1 if it is stale
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHECK = process.argv.includes('--check')
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const SOURCE = join(repoRoot, 'spec/memory-core.json')
const TS_OUT = join(repoRoot, 'packages/aielia/src/_memory-core-generated.ts')

function stripReadme(value) {
  if (Array.isArray(value)) return value.map(stripReadme)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([k]) => k !== '_README')
        .map(([k, v]) => [k, stripReadme(v)]),
    )
  }
  return value
}

const core = stripReadme(JSON.parse(readFileSync(SOURCE, 'utf8')))
const { enums, store_keys: sk, budget, tier_rules: tr, audit, gate, inv16, events } = core

const storeKeys = Object.fromEntries(Object.entries(sk).map(([k, v]) => [k, v.key]))
const undoMessages = Object.fromEntries(audit.undo_rules.map((r) => [r.id, r.message]))

// [name, value]
const EXPORTS = [
  ['MEMORY_CORE_VERSION', core.version],
  ['DEFAULT_MEMORY_BUDGET_CHARS', budget.default_chars],
  ['BUDGET_HEADER', budget.header],
  ['BUDGET_LINE_FORMAT', budget.line_format],
  ['UNCONFIRMED_SUFFIX', budget.unconfirmed_suffix],
  ['BUDGET_SEPARATOR_COST', budget.separator_cost],
  ['TIER_PRIORITY', budget.priority],
  ['SESSION_PRIORITY', budget.session_priority],
  ['LEGACY_FACT_CAP', budget.legacy_fact_cap],
  ['FACT_ID_FORMAT', core.fact_identity.fact_id_format],
  ['AUDIT_LOG_KEEP', audit.keep],
  ['STORE_KEYS', storeKeys],
  ['FACT_FIELDS', core.fact_fields.fields],
  ['FACT_TRANSIENT_FIELDS', core.fact_fields.transient_fields],
  ['PENDING_FACT_EXTRA_FIELDS', core.fact_fields.pending_fact_extra_fields],
  ['PENDING_FACT_DEFAULT_CATEGORY', core.fact_fields.pending_fact_category_default],
  ['FACT_SOURCES', enums.fact_source],
  ['FACT_ORIGINS', enums.fact_origin],
  ['DEFAULT_FACT_ORIGIN', enums.fact_origin_default],
  ['FACT_CONFIDENCES', enums.fact_confidence],
  ['FACT_CATEGORIES', enums.fact_category],
  ['MEMORY_TIERS', enums.memory_tier],
  ['TIER_RULES', tr.rules],
  ['TIER_RULE_ORDER', tr.rule_order],
  ['WRITE_MODES', enums.write_mode],
  ['DEFAULT_WRITE_MODE', enums.write_mode_default],
  ['WRITERS', enums.writer],
  ['WRITE_ROUTES', enums.write_route],
  ['WRITE_ROUTE_TABLE', core.write_route.rows],
  ['ADMIT_ACTIONS', enums.admit_action],
  ['GATE_RULES', gate.rules],
  ['AUDIT_OPS', enums.audit_op],
  ['AUDIT_OPS_DEFERRED', enums.audit_op_deferred],
  ['AUDIT_STORES', enums.audit_store],
  ['AUDIT_ENTRY_FIELDS', audit.entry_fields],
  ['UNDO_MESSAGES', undoMessages],
  ['INV16', inv16],
  ['MEMORY_EVENT_STORE_KEY', events.store_key.key],
  ['MEMORY_EVENT_KEEP', events.keep],
  ['MEMORY_EVENT_KINDS', events.kinds],
  ['MEMORY_REASON_CODES', events.reason_codes],
  ['MEMORY_SOURCE_TYPES', events.source_types],
  ['MEMORY_DECIDED_BY', events.decided_by],
]

const HEADER = [
  'DO NOT EDIT — generated from spec/memory-core.json by spec/gen-memory-core.mjs.',
  'Run `node spec/gen-memory-core.mjs` after editing the source. CI fails if this file is stale.',
  'Agent memory framework plan, phase M8 (shared contract).',
]

const camel = (k) => (/^[A-Z0-9_]+$/.test(k) ? k : k.replace(/_([a-z0-9])/g, (_, c) => c.toUpperCase()))
const camelKeys = (v) => {
  if (Array.isArray(v)) return v.map(camelKeys)
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [camel(k), camelKeys(x)]))
  return v
}

function renderTs() {
  const out = ['/*', ...HEADER.map((l) => ` * ${l}`), ' */', '']
  for (const [name, value] of EXPORTS) out.push(`export const ${name} = ${JSON.stringify(camelKeys(value), null, 2)} as const`, '')
  return out.join('\n')
}

const targets = [
  { path: TS_OUT, content: renderTs(), label: 'packages/aielia/src/_memory-core-generated.ts' },
]

let stale = false
for (const { path, content, label } of targets) {
  if (CHECK) {
    let existing = ''
    try { existing = readFileSync(path, 'utf8') } catch { existing = '' }
    if (existing !== content) {
      console.error(`❌  ${label} is out of date. Run: node spec/gen-memory-core.mjs`)
      stale = true
    } else console.log(`✅  ${label} is up to date.`)
  } else {
    writeFileSync(path, content, 'utf8')
    console.log(`wrote ${label}`)
  }
}
if (CHECK && stale) process.exit(1)
