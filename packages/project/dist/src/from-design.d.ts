import { type ProjectManifestType } from './manifest.js';
import { type ProjectFiles } from './paths.js';
import { type SafetyLevel } from './safety.js';
export interface FromDesignOptions {
    /** The design's cases, as the generator is given them (a plain file name and the text). */
    cases?: readonly {
        name: string;
        text: string;
    }[];
    /** Default: the design's own id. */
    id?: string;
    name?: string;
    audience?: ProjectManifestType['audience'];
    environments?: ProjectManifestType['environments'];
    /** Default `ask_big`, which leaves the design as it is except for giving it a spending limit when it has none. */
    safetyLevel?: SafetyLevel;
    /** Extra files: assets, flows. Paths as in a project. */
    extra?: ProjectFiles;
}
/** A project holding `design` (the parsed design file) and the cases. The design's safety defaults are those of the level. */
export declare function projectFromDesign(design: unknown, options?: FromDesignOptions): ProjectFiles;
