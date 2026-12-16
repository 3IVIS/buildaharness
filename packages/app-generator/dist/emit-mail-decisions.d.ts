import type { AppDesign, DesignAction, DesignMailDecision } from '@buildaharness/flow-spec/design';
import type { ActionCode } from './flow.js';
import type { Model } from './model.js';
import { type ImportCandidate } from './text.js';
export declare const isMailDecision: (dec: {
    operation: string;
}) => dec is DesignMailDecision;
/** The mail decisions of a design, by name. */
export declare const mailDecisionsOf: (d: Pick<AppDesign, "decisions">) => [string, DesignMailDecision][];
/** The action that puts a mail decision up, if the action is one. */
export declare function mailDecisionOf(m: Pick<Model, 'mails'>, action: DesignAction): {
    name: string;
    def: DesignMailDecision;
} | undefined;
/** The mailbox port the mail decisions work on (the validator allows one). */
export declare const mailDecisionPort: (m: Pick<Model, "mails">) => string | undefined;
/** src/decisions/mail.ts: the decisions of the design, made from the shared parts over the host's mailbox. */
export declare function mailDecisionsFile(m: Model, header: string): string;
/** The kinds the approvals take besides the moves: the mail decisions, under the design's names. */
export declare const mailApprovalsParam: (m: Pick<Model, "mails">) => string;
export declare const mailApprovalsKinds: (m: Pick<Model, "mails">) => string[];
export declare const mailApprovalsImport: ImportCandidate;
export declare const MAIL_DECISIONS_IMPORT: ImportCandidate;
/** The app gives its change log to the host (restore `change_log: exposed`). */
export declare const changeLogExposed: (m: Pick<Model, "mails">) => boolean;
export declare const mailDecisionsLine: (m: Pick<Model, "mails">) => string;
/** The action of a mail decision: takes what the decision shows, puts it up and says whether it did. */
export declare function compileMailDecisionAction(m: Model, name: string, action: DesignAction, header: string): ActionCode;
