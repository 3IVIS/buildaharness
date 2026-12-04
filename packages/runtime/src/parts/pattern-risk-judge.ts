// The keyword risk judgment over a compiled pattern table: HIGH on a high-risk pattern in a clause of its own, MEDIUM on a reminder or a medium pattern, LOW
// otherwise; past-tense questions, reported speech and first-person narrative clauses are exempt. The patterns are the app's data; the switch and the
// "is this a list of items" test are ports.
import { splitOnAny, testAny, type CompiledPattern } from './pattern-tables'

export type PatternRiskLevel = 'LOW' | 'MEDIUM' | 'HIGH'
export interface PatternRiskJudgment { riskLevel: PatternRiskLevel; requiresApproval: boolean; reason: string }

export interface RiskPatternTables {
  highRiskPatterns: CompiledPattern[]
  mediumRiskPatterns: CompiledPattern[]
  reminderPattern: CompiledPattern
  reminderRecallQuestion: RegExp[]
  bulkReminderReason: string
  pastTenseQuestion: RegExp[]
  firstPersonPastNarrative: RegExp[]
  reportedThirdPartySpeech: RegExp[]
  riskClauseBoundary: RegExp[]
}

export interface RiskJudgePorts {
  /** Whether the keyword check is switched on; off means no judgment and the conservative answer. */
  active: () => boolean
  /** Whether the message lists several items (a bulk reminder needs approval). */
  looksEnumerated: (message: string) => boolean
}

/** Splits on sentence-ending punctuation and newlines (a character scan, not a language rule). */
export function splitSentences(text: string): string[] {
  const parts: string[] = []
  let current = ''
  for (const ch of text) {
    if (ch === '.' || ch === '!' || ch === '?' || ch === '\n' || ch === '。' || ch === '！' || ch === '？') {
      parts.push(current)
      current = ''
    } else {
      current += ch
    }
  }
  parts.push(current)
  return parts.filter((part) => part.trim() !== '')
}

/** What a switched-off check answers: HIGH, requiring approval. */
export const RISK_NOT_JUDGED: PatternRiskJudgment = { riskLevel: 'HIGH', requiresApproval: true, reason: 'Risk not judged (the lexical risk check is switched off), so treated as high.' }

/** The keyword judgment, gated by `ports.active`. */
export function judgeRisk(message: string, tables: RiskPatternTables, ports: RiskJudgePorts): PatternRiskJudgment {
  if (!ports.active()) return { ...RISK_NOT_JUDGED }
  return judgeRiskByPatterns(message, tables, ports.looksEnumerated)
}

/** The raw keyword judgment, never switched off. */
export function judgeRiskByPatterns(message: string, risk: RiskPatternTables, looksEnumerated: (message: string) => boolean): PatternRiskJudgment {
  const exempt = (clause: string): boolean => testAny(risk.pastTenseQuestion, clause) || testAny(risk.reportedThirdPartySpeech, clause) || testAny(risk.firstPersonPastNarrative, clause)
  const highHit = (clause: string): PatternRiskJudgment | undefined => {
    for (const { pattern, reason } of risk.highRiskPatterns) if (pattern.test(clause)) return { riskLevel: 'HIGH', requiresApproval: true, reason: `Request ${reason}.` }
    return undefined
  }
  const clauses = splitOnAny(risk.riskClauseBoundary, message)
  if (risk.reminderPattern.pattern.test(message) && !testAny(risk.reminderRecallQuestion, message)) {
    // A high-risk action in a clause of its own must not ride on the reminder's no-approval verdict; the reminder clause itself is skipped.
    for (const clause of clauses.flatMap(splitSentences)) {
      if (risk.reminderPattern.pattern.test(clause) || exempt(clause)) continue
      const hit = highHit(clause)
      if (hit) return hit
    }
    if (looksEnumerated(message)) return { riskLevel: 'MEDIUM', requiresApproval: true, reason: `Request ${risk.bulkReminderReason}.` }
    return { riskLevel: 'MEDIUM', requiresApproval: false, reason: `Request ${risk.reminderPattern.reason}.` }
  }
  for (const clause of clauses) {
    if (exempt(clause)) continue
    const hit = highHit(clause)
    if (hit) return hit
  }
  for (const { pattern, reason } of risk.mediumRiskPatterns) if (pattern.test(message)) return { riskLevel: 'MEDIUM', requiresApproval: false, reason: `Request ${reason}.` }
  return { riskLevel: 'LOW', requiresApproval: false, reason: 'Conversational request with no detected side effects.' }
}
