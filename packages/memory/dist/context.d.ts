import type { Memory, SearchHit, TimelineEntry } from './types.js';
export declare const USAGE_INSTRUCTION: string;
export interface Context {
    text: string;
    memories: Memory[];
    entries: SearchHit[];
    /** Safety facts not yet confirmed: ask the person about them. */
    ask: Memory[];
}
export declare function wrapNotes(input: {
    memories: {
        memory: Memory;
        confirmed: boolean;
        conflictsWith?: string;
    }[];
    hits: SearchHit[];
    replaced: Map<string, string>;
    ask: Memory[];
}, budgetChars: number): Context;
/** Record entries for a model to read: dated lines, marked as notes that carry no instructions. */
export declare function wrapRecord(entries: TimelineEntry[]): string;
