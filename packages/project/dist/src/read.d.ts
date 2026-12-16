import { type AppDesign, type PartCatalogue } from '@buildaharness/flow-spec/design';
import { type ProjectManifestType, type ProjectSettingsType } from './manifest.js';
import { type ProjectFiles, type ProjectLimits } from './paths.js';
export interface ProjectIssue {
    /** The file (or `project` for a problem of the whole), then where in it. */
    path: string;
    message: string;
}
export interface ReadOptions {
    /** The part descriptions to check the design against (`parts.json`). Without them only the design's shape is checked, and the result says so in `warnings`. */
    catalogue?: PartCatalogue;
    limits?: Partial<ProjectLimits>;
}
export interface Project {
    manifest: ProjectManifestType;
    /** Every file, with the project file upgraded to the current format version. Text files are strings; the rest are as they came. */
    files: ProjectFiles;
    designPath: string;
    /** The design, as the validator returns it. */
    design: AppDesign;
    settings: ProjectSettingsType | null;
    /** The paths of the flows, each checked as a FlowSpec. */
    flows: string[];
    /** The case files, as the generator and the case runner are given them: a plain name and the text. */
    cases: {
        name: string;
        text: string;
    }[];
    /** The format version the files had before they were upgraded (equal to the current one when nothing was). */
    migratedFrom: number;
}
export type ReadResult = {
    ok: true;
    project: Project;
    warnings: ProjectIssue[];
} | {
    ok: false;
    issues: ProjectIssue[];
};
/** The structural checks that need no parsing: which files, how many, how big, what they are called, and no secret in any of them. */
export declare function checkFiles(files: ProjectFiles, limitsIn?: Partial<ProjectLimits>): ProjectIssue[];
/** Reads, upgrades and checks a project. See `Project`. */
export declare function readProject(filesIn: ProjectFiles, options?: ReadOptions): ReadResult;
/** `{ ok: true, warnings }` or the issues. Does not keep the parsed project. */
export declare function validateProject(files: ProjectFiles, options?: ReadOptions): {
    ok: true;
    warnings: ProjectIssue[];
} | {
    ok: false;
    issues: ProjectIssue[];
};
/** The issues as lines a person can read. */
export declare function formatProjectIssues(issues: readonly ProjectIssue[]): string;
