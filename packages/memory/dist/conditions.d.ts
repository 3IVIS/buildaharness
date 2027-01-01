import type { Condition, Embedder } from './types.js';
export declare const FACETS: readonly ["place", "activity", "role", "audience"];
export declare const written: (c: Condition) => string;
export declare function read(condition: string): {
    facet: string;
    name: string;
};
/** The request's own conditions, in the written form. */
export declare function situation(project: string | undefined, context: readonly Condition[] | undefined): string[];
/** Whether two claims could hold at once somewhere: false only when they name different places or projects. */
export declare function mayBothApply(a: readonly string[], b: readonly string[]): boolean;
/**
 * Whether a memory's conditions hold in the situation. A facet the host says nothing about is taken to hold: the
 * condition is shown with the memory. Activity, role and audience are compared by meaning when there is an embedder.
 */
export declare function applies(conditions: readonly string[], now: readonly string[], embedder?: Embedder): Promise<boolean>;
