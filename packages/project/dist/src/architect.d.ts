import { type AppDesign, type DesignIssue, type PartCatalogue } from '@buildaharness/flow-spec/design';
import { type ILLMClient } from '@buildaharness/runtime';
export interface ArchitectOptions {
    /** What the person wants, in their words. */
    request: string;
    client: ILLMClient;
    catalogue: PartCatalogue;
    /** A design to start from; the model is asked to change it, and the result is shown as a difference from it. */
    current?: unknown;
    /** A complete small design of the same format, shown to the model as the shape to follow. */
    example?: unknown;
    /** How many times the validator's messages are sent back for a correction. Default 2. */
    maxRepairs?: number;
    model?: string;
}
export type ArchitectResult = {
    ok: true;
    design: AppDesign;
    attempts: number;
    changes: DesignChange[];
} | {
    ok: false;
    attempts: number;
    issues: DesignIssue[];
    reply: string;
};
export interface DesignChange {
    path: string;
    kind: 'added' | 'removed' | 'changed';
    before?: unknown;
    after?: unknown;
}
/** What differs between two designs, as paths. An unchanged design gives an empty list. */
export declare function designDiff(before: unknown, after: unknown, path?: string): DesignChange[];
/** The parts a design may use, one line each, from the catalogue. Only parts a generator has code for are offered. */
export declare function partsForPrompt(catalogue: PartCatalogue): string;
export declare function proposeDesign(options: ArchitectOptions): Promise<ArchitectResult>;
