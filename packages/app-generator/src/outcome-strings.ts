// The exact wording of what the generated bodies answer, in one place: the emitters write these expressions into the generated code, and the
// guide's table of outcome strings (test/outcome-table.ts) is made by evaluating the same expressions, so the guide cannot drift from the code.

/** One line of `text_versions`: evaluated with `r` (a row of the history: `index`, `kind`, `label`). */
export const VERSION_LINE = "`v${r.index + 1} ${r.kind} ${r.label ?? ''}`.trim()"

/** One line of `text_comments`: evaluated with `c` (a comment: `id`, `state`, `outdated`, `span.quote`, `text`). A comment whose quote was edited away stays in its state and says `detached`. */
export const COMMENT_LINE = '`${c.id} [${c.state}] ${c.outdated ? \'detached\' : \'anchored\'} "${c.span?.quote ?? \'\'}": ${c.text}`'

/** The reason a claim line ends with (evaluated with `answer` and `CLAIMS`), and the line (with `claim`, `unchecked`, `answer`, `CLAIMS`, `reason`). */
export const CLAIM_REASON = '`: ${String(answer[CLAIMS.reasonField])}`'
export const CLAIM_LINE = '`${String(claim.id)} ${unchecked ? CLAIMS.marker : String(answer[CLAIMS.verdictField])}${reason}`'

/** What a list body answers when there is nothing to list. */
export const EMPTY_LINES = { versions: '(no versions)', comments: '(no comments)', claims: '(no claims)', sectionVersions: '(no earlier wording)' } as const

/** The keys of a turn's outcome in a case (`outcomesOfResult`), with the result field each is read from. */
export const TURN_OUTCOME_KEYS = [
  { key: 'status', from: 'status', note: '`ok` for an answer; `needs_approval`, `escalated` or `spend_cap` when the turn stopped; `gone` or `not_found` when there was nothing to answer' },
  { key: 'reply', from: 'reply', note: 'only when there is a reply' },
  { key: 'risk', from: 'riskLevel', note: 'only when the classifier gave one (LOW, MEDIUM, HIGH, UNKNOWN)' },
  { key: 'approvalRequired', from: 'requiresApproval', note: '"true" or "false", only when the classifier said' },
] as const

/** What a generated body that changes nothing answers when it has nothing to do (a number or a status, never a failed step). */
export const NOTHING_EARLIER = { version: 0 } as const
