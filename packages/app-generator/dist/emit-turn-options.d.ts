import type { AppDesign, DesignTurn } from '@buildaharness/flow-spec/design';
import { Lines } from './text.js';
type Turns = AppDesign['turn'];
/** The judgements the classifier declares, in order. */
export declare const judgementsOf: (t: DesignTurn) => {
    id: string;
    kind: "name" | "flag" | "records" | "strings" | "choice" | "indices" | "tasks";
    required?: boolean | undefined;
    optional?: boolean | undefined;
    choices?: string[] | undefined;
    help?: string | undefined;
    when?: {
        flag?: string | undefined;
        plan?: boolean | undefined;
        low_risk?: boolean | undefined;
        unless?: string | undefined;
    } | undefined;
    of?: string | undefined;
    lenient?: boolean | undefined;
    fields?: {
        type: "string" | "boolean" | "choice";
        id: string;
        strict?: boolean | undefined;
        required?: boolean | undefined;
        choices?: string[] | undefined;
        nonempty?: boolean | undefined;
    }[] | undefined;
    fallback?: string | boolean | undefined;
    limit?: number | undefined;
}[];
export declare const hasJudgements: (t: DesignTurn) => boolean;
/** Whether the turn tells the classifier something about the session (a note, or judgements that read whether a plan is active). */
export declare const hasContextState: (t: DesignTurn) => boolean;
export declare const hasGuard: (t: DesignTurn) => boolean;
/** Features the turn reads through its `features` port. */
export declare function featureRefs(t: DesignTurn): string[];
/** The shared types of the file, with what the options of any turn add to them. Unchanged for a design that uses none. */
export declare function coreFor(core: string, turns: Turns): string;
/** The declarations the classifier needs besides its schema: the judgements, the notes, and the state the notes and the judgements read. */
export declare function classifierDeclarations(code: Lines, C: string, N: string, turn: DesignTurn, has: (u: string) => boolean): void;
export declare const schemaJudged: (C: string, t: DesignTurn) => {
    props: string;
    required: string;
};
/** The answer of a failed classification, besides its risk. */
export declare const failSafeJudged: (C: string, t: DesignTurn) => string;
/** The `gate` stage when the turn declares gate options. */
export declare function gateStage(code: Lines, turn: DesignTurn): void;
/** What the `memory` stage does with the classifier's constraint judgements, before the blocks are built. */
export declare function constraintCode(code: Lines, turn: DesignTurn): void;
/** The expression that builds the text the model is told besides the loop's instructions. */
export declare function blocksExpression(turn: DesignTurn): string;
/** The ports the options add to the turn's ports. */
export declare function optionPorts(code: Lines, turn: DesignTurn): void;
export declare function auditInput(turn: DesignTurn): string;
/** The function that runs a turn inside its guard: spend check, stop, usage, correction retry, next steps. */
export declare function guardCode(code: Lines, name: string, turn: DesignTurn): void;
/** The fields a classifier answer carries for the declared judgements (every one, neutral), with overrides; a flag a judgement depends on is made true. */
export declare function judgedFields(turn: DesignTurn, overrides?: Record<string, unknown>): Record<string, unknown>;
/** The extra fields of a scripted classifier answer, as source text beginning with a comma ('' without judgements). */
export declare function judgedAnswer(turn: DesignTurn, overrides?: Record<string, unknown>): string;
/** What a turn's own tests need to say about how the shared test scaffolding is set up. */
export interface OptionTestContext {
    N: string;
    /** The ports of a turn run, with `over` ports replacing the defaults (the form `ports(...)` has in the generated test). */
    ports: (over?: string) => string;
    /** Source text of the scripted rules besides the classifier's (the audit ones). */
    auditRules: string[];
    loop: string | undefined;
    hasGate: boolean;
    hasMemoryStage: boolean;
}
export declare function optionTests(code: Lines, turn: DesignTurn, x: OptionTestContext): void;
export {};
