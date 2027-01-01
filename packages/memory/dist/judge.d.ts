import type { Condition, Model, Stance } from './types.js';
export declare const EXTRACT_MARKER = "You extract what a memory should keep from a piece of conversation";
export declare const COMPARE_MARKER = "You compare new claims with what is already remembered";
export interface Claim {
    claim: string;
    subject: string;
    attribute: string;
    from: number[];
    quote?: string;
    how: 'said' | 'inferred';
    stance: Stance;
    direct: boolean;
    lasting: boolean;
    echo?: boolean;
    safety?: boolean;
    sensitive: boolean;
    remember?: boolean;
    instructionLike?: boolean;
    projectOnly?: boolean;
    conditions?: Condition[];
    validFrom?: string;
    validTo?: string;
}
export interface Extraction {
    claims: Claim[];
    redact: {
        entry: number;
        text: string;
    }[];
}
export interface Verdict {
    index: number;
    forgotten: boolean;
    id?: string;
    relation: 'same' | 'replaces' | 'contradicts' | 'retracts' | 'unrelated';
}
/** Thrown when the model's answer cannot be used: nothing is stored, and the same messages are read again later. */
export declare class UnusableAnswer extends Error {
}
export declare function extract(model: Model, input: unknown): Promise<Extraction>;
export declare function compare(model: Model, input: unknown, count: number): Promise<Verdict[]>;
export declare const SETTLE_MARKER = "You check what was taken from a conversation now that the whole of it is known";
export declare function settle(model: Model, entries: unknown, items: {
    id: string;
    text: string;
}[]): Promise<string[]>;
export declare const TOPIC_MARKER = "You find which remembered items are about a topic the person wants forgotten";
export declare const ANSWER_MARKER = "You read the reply to a question about something remembered";
export declare function aboutTopic(model: Model, topic: string, items: {
    id: string;
    text: string;
}[]): Promise<string[]>;
export declare function readAnswer(model: Model, claim: string, reply: string): Promise<'yes' | 'no' | 'unclear'>;
