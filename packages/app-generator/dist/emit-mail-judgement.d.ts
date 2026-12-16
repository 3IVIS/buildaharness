import type { DesignJudgement } from '@buildaharness/flow-spec/design';
import { type ImportCandidate } from './text.js';
import type { Dep } from './flow.js';
import type { JudgementInfo, Model } from './model.js';
/** True when the judgement reads mail. */
export declare const readsMail: (j: Pick<JudgementInfo, "mailbox">) => boolean;
/** The function that makes the judgement's spec: it is given the threads of the mailbox, not a folder. */
export declare const mailJudgementSignature: (j: JudgementInfo) => string;
export declare const MAIL_JUDGEMENT_PARTS: string[];
/**
 * The parts line of a mail judgement: with `thread_view`, what a model is shown of a thread is set (header, messages, body characters). A
 * judgement that keeps a date from its answer (`normalise`) weighs deadlines, so its requests say today's date.
 */
export declare function mailJudgePartsLine(def: Pick<DesignJudgement, 'thread_view' | 'normalise'>): string;
/** True when the judgement over a mailbox is the junk one (signals, sender profiles, guards): `junk` is declared. */
export declare const isJunkJudgement: (j: Pick<JudgementInfo, "mailbox" | "def">) => boolean;
/** What the junk call of an action reads beyond its own judgement: the stores of the records it names. */
export interface JunkCallContext {
    j: JudgementInfo;
    judgements: ReadonlyMap<string, JudgementInfo>;
    mailbox: string;
    ask: string;
    store: string;
    /** The code that gives a store of a record kind (a dependency). */
    storeOf(judgement: JudgementInfo): string;
    /** `again` as the flow reads it, when the step has the input. */
    again?: string;
}
/**
 * The lines that judge a mailbox for spam (parts.mail_junk): the junk call of the runtime, not `judgeBatchFrom`. The signals are learned from the
 * mailbox, a sender with a kind is decided from its profile, and the reply guard reads the review records the design names; the guards only ever
 * lower a spam call. `thread_view` sets the messages and characters shown. The result is read like a judgement's.
 */
export declare function junkCallLines(c: JunkCallContext): string[];
/** What a judgement file over a mailbox imports besides the usual. */
export declare const mailJudgementImports: ImportCandidate[];
/** What an action that judges a mailbox imports. */
export declare const mailActionImports: ImportCandidate[];
/** The dependency an action has on the mailbox of a judgement: a function, so a mailbox that is not connected fails when asked, not when the app starts. */
export declare function mailboxDep(name: string, readSetting: string): Dep;
/** A judgement with a clock field takes the time as a parameter (default: the real time), so a test can fix it. */
export declare const clockParam: (def: DesignJudgement) => string;
/** The lines of the record's type for the record fields. */
export declare const recordFieldTypes: (def: DesignJudgement) => string[];
/** The lines of the record the answer makes for the record fields. */
export declare const recordFieldLines: (def: DesignJudgement) => string[];
/** An answer field kept as a full ISO time; one that is not a date is left out. */
export declare const normalisedLine: (key: string, value: string) => string;
/** The option that makes a stored record with the pin's value a person's decision, for the store of one record kind. */
export declare function pinnedOption(m: Pick<Model, 'judgements'>, record: string): string;
