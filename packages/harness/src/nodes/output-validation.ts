import type { OutputContract } from '../state/output-contract.js'

export class OutputContractError extends Error {
  violatedDimension: string
  violations: string[]

  constructor(violatedDimension: string, violations: string[]) {
    super(`Output contract violation in "${violatedDimension}": ${violations.join('; ')}`)
    this.name = 'OutputContractError'
    this.violatedDimension = violatedDimension
    this.violations = violations
  }
}

export interface OutputValidationResult {
  passed: boolean
  violations: string[]
}

export function outputValidation(
  finalResult: unknown,
  outputContract: OutputContract,
  /** Ignored: kept so existing callers compile (caller constraints are judged by the host, not here). */
  _callerState?: unknown,
): OutputValidationResult {
  const violations: string[] = []

  const result = (typeof finalResult === 'object' && finalResult !== null)
    ? finalResult as Record<string, unknown>
    : {}

  // Check format requirements
  if (outputContract.format && outputContract.format !== 'any') {
    if (typeof finalResult === 'string' && outputContract.format === 'json') {
      try {
        JSON.parse(finalResult)
      } catch {
        violations.push(`format: expected JSON, got non-parseable string`)
      }
    }
  }

  // Check required_sections — authoritative pass supersedes contract_shadow_check()
  for (const section of outputContract.required_sections) {
    if (!(section in result)) {
      violations.push(`required_sections: missing field "${section}"`)
    }
  }

  // Check interface_constraints
  for (const [key, expected] of Object.entries(outputContract.interface_constraints)) {
    if (key in result && result[key] !== expected) {
      violations.push(`interface_constraints: field "${key}" expected ${String(expected)}, got ${String(result[key])}`)
    }
  }

  // Check validation_rules (string predicates — check field presence by convention)
  for (const rule of outputContract.validation_rules) {
    // Rules expressed as "field:condition" or plain field names
    const colonIdx = rule.indexOf(':')
    if (colonIdx > 0) {
      const field = rule.slice(0, colonIdx).trim()
      if (!(field in result)) {
        violations.push(`validation_rules: rule "${rule}" references missing field "${field}"`)
      }
    }
  }

  // caller_specific_constraints are not checked here: a word match over the reply cannot tell a violation
  // from a reply that merely mentions the constraint's subject. The host's semantic judge
  // (semanticConstraintJudge in harness-runtime.ts) is the only check of them.

  if (violations.length > 0) {
    // Identify the first violated dimension for the error
    const violatedDimension = violations[0].split(':')[0]
    throw new OutputContractError(violatedDimension, violations)
  }

  return { passed: true, violations: [] }
}
