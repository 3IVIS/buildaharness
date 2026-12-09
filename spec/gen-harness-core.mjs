#!/usr/bin/env node
/**
 * Phase C1 (harness consolidation plan; ADR-004, shared semantic core).
 *
 * Generates the harness's pure-data decision constants into the TypeScript harness from
 * one canonical source, spec/harness-core.json:
 *
 *   spec/harness-core.json  ──►  packages/harness/src/_core-generated.ts
 *
 * (Until 2026-12-10 it also wrote adapter/harness/_core_generated.py for the Python harness, which is deleted.)
 *
 * The constants (CRITICAL/CAUTION thresholds, RECOVERY_ACTION_DEPENDENCIES,
 * DIMENSION_RECOVERY, the risk/confidence dimension pools, the sub-dimension
 * order, LAYER_TIER, the dep_class_gap note prefix) were hand-mirrored in
 * control_state.py / resolve-control-state.ts / verification.py / verify.ts and
 * guarded by scripts/check-harness-constants-sync.mjs (now retired). Generation
 * makes that drift structurally impossible.
 *
 * The generated files are committed (like the four schema copies) — harness
 * source is not volume-mounted, and `docker cp adapter/harness/.` only syncs
 * that tree, so nothing may be read cross-tree at runtime.
 *
 * Usage:
 *   node spec/gen-harness-core.mjs            # regenerate the file
 *   node spec/gen-harness-core.mjs --check    # CI mode: exit 1 if it is stale
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHECK = process.argv.includes('--check')
const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..')

const SOURCE = join(repoRoot, 'spec/harness-core.json')
const TS_OUT = join(repoRoot, 'packages/harness/src/_core-generated.ts')

const core = JSON.parse(readFileSync(SOURCE, 'utf8'))

// Strip the human-facing "_README" keys before emitting code.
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

const {
  thresholds,
  execution_ratio_min_attempts: executionRatioMinAttempts,
  recovery_action_dependencies: recoveryDeps,
  dimension_recovery: dimensionRecovery,
  sub_dimension_order: subDimensionOrder,
  confidence_dimensions: confidenceDimensions,
  risk_dimensions: riskDimensions,
  layer_tier: layerTier,
  dep_class_gap_note_prefix: depClassGapNotePrefix,
  model_provenance_note_prefix: modelProvenanceNotePrefix,
  recovery_classification_table: recoveryClassificationTable,
} = stripReadme(core)

const GEN_HEADER_LINES = [
  'DO NOT EDIT — generated from spec/harness-core.json by spec/gen-harness-core.mjs.',
  'Run `node spec/gen-harness-core.mjs` after editing the source. CI fails if this file is stale.',
  'See ADR-004 (shared semantic core, Phase C1).',
]

// ── TypeScript ───────────────────────────────────────────────────────────────

function tsStr(s) {
  return JSON.stringify(s)
}

function renderTs() {
  const lines = []
  lines.push('/*')
  for (const l of GEN_HEADER_LINES) lines.push(` * ${l}`)
  lines.push(' */')
  lines.push('')
  lines.push(`export const CRITICAL_THRESHOLD = ${thresholds.critical}`)
  lines.push(`export const CAUTION_THRESHOLD = ${thresholds.caution}`)
  lines.push(`export const EXECUTION_RATIO_MIN_ATTEMPTS = ${executionRatioMinAttempts.value}`)
  lines.push('')
  lines.push('export const RECOVERY_ACTION_DEPENDENCIES: Record<string, string[]> = {')
  for (const [k, v] of Object.entries(recoveryDeps)) {
    lines.push(`  ${tsStr(k)}: [${v.map(tsStr).join(', ')}],`)
  }
  lines.push('}')
  lines.push('')
  lines.push('export const DIMENSION_RECOVERY: Record<string, string> = {')
  for (const [k, v] of Object.entries(dimensionRecovery)) {
    lines.push(`  ${tsStr(k)}: ${tsStr(v)},`)
  }
  lines.push('}')
  lines.push('')
  lines.push(`export const SUB_DIMENSION_ORDER: readonly string[] = [${subDimensionOrder.map(tsStr).join(', ')}]`)
  lines.push('')
  lines.push(`export const CONFIDENCE_DIMENSIONS: ReadonlySet<string> = new Set([${confidenceDimensions.map(tsStr).join(', ')}])`)
  lines.push(`export const RISK_DIMENSIONS: ReadonlySet<string> = new Set([${riskDimensions.map(tsStr).join(', ')}])`)
  lines.push('')
  lines.push("export type LayerTier = 'mechanical' | 'environmental' | 'model'")
  lines.push('export const LAYER_TIER: Record<string, LayerTier> = {')
  for (const [k, v] of Object.entries(layerTier)) {
    lines.push(`  ${tsStr(k)}: ${tsStr(v)},`)
  }
  lines.push('}')
  lines.push('')
  lines.push(`export const DEP_CLASS_GAP_NOTE_PREFIX = ${tsStr(depClassGapNotePrefix)}`)
  lines.push('')
  lines.push(`export const MODEL_PROVENANCE_NOTE_PREFIX = ${tsStr(modelProvenanceNotePrefix)}`)
  lines.push('')
  lines.push('export interface RecoveryClassification {')
  lines.push('  policy: string')
  lines.push('  action: string')
  lines.push('}')
  lines.push('export const RECOVERY_CLASSIFICATION_TABLE: Record<string, RecoveryClassification> = {')
  for (const [k, v] of Object.entries(recoveryClassificationTable)) {
    lines.push(`  ${tsStr(k)}: { policy: ${tsStr(v.policy)}, action: ${tsStr(v.action)} },`)
  }
  lines.push('}')
  lines.push('')
  return lines.join('\n')
}

// ── Emit / check ─────────────────────────────────────────────────────────────

const targets = [
  { path: TS_OUT, content: renderTs(), label: 'packages/harness/src/_core-generated.ts' },
]

let stale = false
for (const { path, content, label } of targets) {
  if (CHECK) {
    let existing = ''
    try {
      existing = readFileSync(path, 'utf8')
    } catch {
      existing = ''
    }
    if (existing !== content) {
      console.error(`❌  ${label} is out of date. Run: node spec/gen-harness-core.mjs`)
      stale = true
    } else {
      console.log(`✅  ${label} is up to date.`)
    }
  } else {
    writeFileSync(path, content, 'utf8')
    console.log(`wrote ${label}`)
  }
}

if (CHECK && stale) process.exit(1)
