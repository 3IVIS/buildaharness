import type { AppDesign, DesignFeature, DesignFolderPort, DesignJudgement, DesignMailDecision, DesignMoveDecision, DesignUndoDecision } from '@buildaharness/flow-spec/design';
export interface Issue {
    path: string;
    message: string;
}
/** The design cannot be turned into a project. Carries every problem found, each with its place in the design. */
export declare class GeneratorError extends Error {
    readonly issues: readonly Issue[];
    constructor(headline: string, issues: readonly Issue[]);
}
/** Backends the generated model client can be built for without more input. */
export declare const GENERATABLE_BACKENDS: string[];
export interface PortInfo {
    name: string;
    port: DesignFolderPort;
    /** `docs`: the name of the function and of the dependency (`docsFolder`). */
    folderFn: string;
    rootFn: string;
    limits: string;
}
export interface JudgementInfo {
    name: string;
    def: DesignJudgement;
    fn: string;
    /** `NEEDS_ACTION` */
    constant: string;
    entryType: string;
    recordType: string;
    ask: string;
    file: string;
    callType: string;
    /** The mailbox port the judgement reads, when it reads mail rather than documents. */
    mailbox?: string;
}
export interface MoveInfo {
    name: string;
    def: DesignMoveDecision;
    mover: string;
    create: string;
    constant: string;
    file: string;
    /** The judgement that keeps the records the plan reads. */
    judgement: JudgementInfo;
    /** Everything before `{id}`, with the trailing slash. */
    destinationDir: string;
    undoName?: string;
}
export interface Model {
    d: AppDesign;
    ports: Map<string, PortInfo>;
    judgements: Map<string, JudgementInfo>;
    moves: Map<string, MoveInfo>;
    /** undo decision name -> the move it undoes */
    undos: Map<string, DesignUndoDecision>;
    /** The mail decisions (send, organise, junk_move, restore): made from the shared mail parts, see emit-mail-decisions.ts. */
    mails: Map<string, DesignMailDecision>;
    hasModel: boolean;
    /** Some judgement reads a mailbox: the platform brings a mailbox host. */
    usesMailbox: boolean;
    hasDecisions: boolean;
    usesBytes: boolean;
    /** The design's features; empty when it has none. */
    features: DesignFeature[];
    hasFeatures: boolean;
}
export declare function buildModel(d: AppDesign): Model;
/** The names a flow's state keys must not take: JavaScript words, and what generated action code uses itself. */
export declare const TAKEN_BY_CODE: Set<string>;
/** Problems only this generator has (the validator has already passed). Throws one error naming all of them. */
export declare function refuseWhatCannotBeGenerated(m: Model): void;
