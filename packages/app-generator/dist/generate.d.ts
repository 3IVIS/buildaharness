import { type PartCatalogue } from '@buildaharness/flow-spec/design';
export interface GeneratedFile {
    /** Relative to the project folder, with `/`. */
    path: string;
    content: string;
    /** A stub of an action the person writes (`custom_actions`): written once, never overwritten, and reported by `--check` as present or not. */
    yours?: true;
}
/** A behaviour case file of the design: its name and its text. */
export interface CaseFile {
    name: string;
    text: string;
}
export interface GenerateOptions {
    /** The design's behaviour cases (the files of its `cases` folder). Required when the design names a folder of cases. */
    cases?: readonly CaseFile[];
    /** The folders that were searched for the cases, to say so when there are none. */
    casesLookedIn?: readonly string[];
    /** The part descriptions to check the design against. Default: the ones shipped with the generator (`parts.json`). */
    catalogue?: PartCatalogue;
    /**
     * What to write: `node` (default; the command line), `browser` (the app core and a browser entry, no command line) or `both`.
     * The browser entry imports only what a bundler can take: no `node:` module and not `@buildaharness/app-node`.
     */
    target?: GenerateTarget;
}
export type GenerateTarget = 'node' | 'browser' | 'both';
export declare const GENERATE_TARGETS: readonly GenerateTarget[];
/**
 * The part descriptions the generator ships with: `parts.json` next to `dist`, a copy of `packages/nodes/parts.json` (a test holds
 * the two equal; `npm run sync:parts` refreshes it). The generator needs only this manifest, not the nodes package.
 */
export declare function loadCatalogue(): PartCatalogue;
/**
 * The files of the project for `design`. Throws `GeneratorError` (every problem, each with its design path) when the design is not
 * valid, or is valid but has something this generator cannot write.
 */
export declare function generateProject(design: unknown, options?: GenerateOptions): GeneratedFile[];
