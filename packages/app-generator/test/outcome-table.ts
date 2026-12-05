// The guide's table of exact outcome strings, made from the same expressions the generator writes into the generated code
// (src/outcome-strings.ts) and from the runtime's own retry nudge, so the guide (docs/app-from-parts/README.md) cannot drift from them.
import { AUDIT_NUDGE_PREFIX, CLEAN_AUDIT, auditRetryNudge } from '@buildaharness/runtime'
import { CLAIM_LINE, CLAIM_REASON, COMMENT_LINE, EMPTY_LINES, NOTHING_EARLIER, TURN_OUTCOME_KEYS, VERSION_LINE } from '../src/outcome-strings.js'

/** Evaluates one of the expressions with the names it reads. */
const evaluate = (expression: string, scope: Record<string, unknown>): string => String(new Function(...Object.keys(scope), `return ${expression}`)(...Object.values(scope)))

export const OUTCOME_START = '<!-- outcome-table:start -->'
export const OUTCOME_END = '<!-- outcome-table:end -->'

const cell = (text: string): string => `\`${text.replaceAll('\n', '\\n').replaceAll('|', '\\|')}\``

/** The text between the markers of the guide: a table, then the retry nudge a case sees. */
export function renderOutcomeTable(): string {
  const claims = { reasonField: 'why', marker: 'unchecked', verdictField: 'verdict' }
  const claim = (verdict: string, why: string, unchecked = false) => {
    const answer: Record<string, unknown> = { verdict, why }
    const reason = !unchecked && why !== '' ? evaluate(CLAIM_REASON, { answer, CLAIMS: claims }) : ''
    return evaluate(CLAIM_LINE, { claim: { id: 'c1' }, unchecked, answer, CLAIMS: claims, reason })
  }
  const comment = (outdated: boolean) => evaluate(COMMENT_LINE, { c: { id: 'mc1@m-7', state: 'open', outdated, span: { quote: 'Draft the budget' }, text: 'Who owns this?' } })
  const version = evaluate(VERSION_LINE, { r: { index: 2, kind: 'saved', label: 'Before a restore' } })
  const rows: [string, string, string][] = [
    ['`text_versions`, `lines`, one a line, newest first', '`v<n> <kind> <label>`', cell(version)],
    ['`text_versions`, nothing saved', 'the words', cell(EMPTY_LINES.versions)],
    ['`text_comments`, a comment whose quote is still in the text', '`<id> [<state>] anchored "<quote>": <text>`', cell(comment(false))],
    ['`text_comments`, a comment whose quote was edited away (it stays in its state; `outdated` is what says `detached`, never `state`)', '`<id> [<state>] detached "<quote>": <text>`', cell(comment(true))],
    ['`text_comments`, no comments', 'the words', cell(EMPTY_LINES.comments)],
    ['`claim_check`, the judge answered', '`<id> <verdict>: <reason>` (`: <reason>` only when `claims.reason_field` is set and the answer has one)', cell(claim('supported', 'passage says 30 metres'))],
    ['`claim_check`, the judge could not answer', '`<id> <claims.unchecked.marker>`', cell(claim('unchecked', 'The check could not be done.', true))],
    ['`claim_check`, no claims', 'the words', cell(EMPTY_LINES.claims)],
    ['`text_section_versions`, no earlier wording', 'the words', cell(EMPTY_LINES.sectionVersions)],
    ['`text_undo`, `text_section_undo`, nothing earlier', 'the answer, not a failed step', cell(JSON.stringify(NOTHING_EARLIER))],
    ...TURN_OUTCOME_KEYS.map((k): [string, string, string] => [`a chat turn's outcome key \`${k.key}\``, `from the result's \`${k.from}\`: ${k.note}`, '']),
  ]
  const table = ['| Where | Shape | Example |', '| --- | --- | --- |', ...rows.map(([a, b, c]) => `| ${a} | ${b} | ${c} |`)].join('\n')
  const nudge = auditRetryNudge({ ...CLEAN_AUDIT, claimsUnrecordedWork: true }, [], 'edit the intro') ?? ''
  return [
    table,
    '',
    `The retry's message (\`guard.retry\`) always starts with \`${AUDIT_NUDGE_PREFIX}\`; this is what the model is sent when the reply claimed work nobody recorded and the user had written \`edit the intro\`:`,
    '',
    '```text',
    nudge,
    '```',
  ].join('\n')
}
