import type { PartCatalogue } from '@buildaharness/flow-spec/design';
import { type ProjectFiles, type ProjectIssue, type ProjectLimits, type ReadOptions } from '../src/index.js';
export type FolderReadResult = {
    ok: true;
    files: ProjectFiles;
} | {
    ok: false;
    issues: ProjectIssue[];
};
/** The part descriptions that ship with the node contract (`parts.json`): what a design is checked against. */
export declare function loadPartCatalogue(): PartCatalogue;
/** All the files under a folder, as a files map. Text files as strings, assets as bytes. A link, a device or a file over the limits is refused, not followed. */
export declare function readProjectFolder(root: string, limitsIn?: Partial<ProjectLimits>): Promise<FolderReadResult>;
/** Reads a folder, then checks it as a project (the part descriptions are loaded unless given). */
export declare function openProjectFolder(root: string, options?: ReadOptions): Promise<import("../src/read.js").ReadResult>;
/**
 * Writes the project's files under `root` (made if need be). Refuses a project that does not check (the same structural rules as a
 * read), and a path that would land outside `root`. With `clean`, files of an earlier version of the project that the new one does
 * not have are removed first, but only inside the places a project has.
 */
export declare function writeProjectFolder(root: string, files: ProjectFiles, options?: {
    clean?: boolean;
    limits?: Partial<ProjectLimits>;
}): Promise<{
    ok: true;
} | {
    ok: false;
    issues: ProjectIssue[];
}>;
