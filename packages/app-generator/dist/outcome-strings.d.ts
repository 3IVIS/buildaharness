/** One line of `text_versions`: evaluated with `r` (a row of the history: `index`, `kind`, `label`). */
export declare const VERSION_LINE = "`v${r.index + 1} ${r.kind} ${r.label ?? ''}`.trim()";
/** One line of `text_comments`: evaluated with `c` (a comment: `id`, `state`, `outdated`, `span.quote`, `text`). A comment whose quote was edited away stays in its state and says `detached`. */
export declare const COMMENT_LINE = "`${c.id} [${c.state}] ${c.outdated ? 'detached' : 'anchored'} \"${c.span?.quote ?? ''}\": ${c.text}`";
/** The reason a claim line ends with (evaluated with `answer` and `CLAIMS`), and the line (with `claim`, `unchecked`, `answer`, `CLAIMS`, `reason`). */
export declare const CLAIM_REASON = "`: ${String(answer[CLAIMS.reasonField])}`";
export declare const CLAIM_LINE = "`${String(claim.id)} ${unchecked ? CLAIMS.marker : String(answer[CLAIMS.verdictField])}${reason}`";
/** What a list body answers when there is nothing to list. */
export declare const EMPTY_LINES: {
    readonly versions: "(no versions)";
    readonly comments: "(no comments)";
    readonly claims: "(no claims)";
    readonly sectionVersions: "(no earlier wording)";
};
/** The keys of a turn's outcome in a case (`outcomesOfResult`), with the result field each is read from. */
export declare const TURN_OUTCOME_KEYS: readonly [{
    readonly key: "status";
    readonly from: "status";
    readonly note: "`ok` for an answer; `needs_approval`, `escalated` or `spend_cap` when the turn stopped; `gone` or `not_found` when there was nothing to answer";
}, {
    readonly key: "reply";
    readonly from: "reply";
    readonly note: "only when there is a reply";
}, {
    readonly key: "risk";
    readonly from: "riskLevel";
    readonly note: "only when the classifier gave one (LOW, MEDIUM, HIGH, UNKNOWN)";
}, {
    readonly key: "approvalRequired";
    readonly from: "requiresApproval";
    readonly note: "\"true\" or \"false\", only when the classifier said";
}];
/** What a generated body that changes nothing answers when it has nothing to do (a number or a status, never a failed step). */
export declare const NOTHING_EARLIER: {
    readonly version: 0;
};
