// Input tables for the memory core's conformance tests (memory-core-conformance.test.ts). The tables are data in spec/memory-core.json
// (`conformance`), shared with the Python twin; the shared testkit part expands them (expandMemoryConformance).
import { expandMemoryConformance, type MemoryConformanceSpec } from '@buildaharness/runtime/testkit'
import core from '../../../spec/memory-core.json'
import type { UserFact } from './fact-extraction.js'

const cases = expandMemoryConformance<UserFact>(core.conformance as unknown as MemoryConformanceSpec)

export const { mk, auditLog, auditDrafts } = cases
/** Write gate: candidate (with transient judgement), gate on/off. */
export const ADMIT_CASES = cases.admit
/** Route table: every mode x writer x source x durable x confidence. */
export const ROUTE_CASES = cases.route
/** Budgeted render: fact list and budget. */
export const RENDER_CASES = cases.render
/** Audit append + rotation: existing log length, drafts, keep, watermark. */
export const AUDIT_CASES = cases.audit
