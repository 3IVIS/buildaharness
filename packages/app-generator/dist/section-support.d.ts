import { type ImportCandidate } from './text.js';
/** A file of the generated project: its path under the project folder and its text. */
export interface SectionFile {
    path: string;
    content: string;
    /** Written once as a stub and the person's to change. */
    yours?: true;
}
export declare const RT = "@buildaharness/runtime";
export declare const KIT = "@buildaharness/runtime/testkit";
export declare const value: (module: string, name: string) => ImportCandidate;
export declare const type: (module: string, name: string) => ImportCandidate;
/** The file: its header, the imports its code really uses, then the code. */
export declare function assemble(header: string, code: string, candidates: readonly ImportCandidate[]): string;
/** JSON is TypeScript: a value from the design written as a literal. */
export declare const lit: (v: unknown) => string;
