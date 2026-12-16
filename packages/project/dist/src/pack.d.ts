import { strToU8 } from 'fflate';
import { type ProjectFiles, type ProjectLimits } from './paths.js';
import { type ProjectIssue, type ReadOptions } from './read.js';
export declare const BAH_EXTENSION = ".bah";
export type PackResult = {
    ok: true;
    bytes: Uint8Array;
} | {
    ok: false;
    issues: ProjectIssue[];
};
export type UnpackResult = {
    ok: true;
    files: ProjectFiles;
} | {
    ok: false;
    issues: ProjectIssue[];
};
/** The project as the bytes of a `.bah` file. Refuses a project that does not read (see `readProject`), so a `.bah` that was made here always opens. */
export declare function packProject(files: ProjectFiles, options?: ReadOptions): PackResult;
/**
 * The files of a `.bah`, or why it was refused. This only unpacks: the files are not checked as a project (`readProject` does that).
 * Refused: an archive over the size limit, too many entries, an entry over the size limit, more bytes in all than the limit (counted
 * while unpacking), a name that is not a place a project has (a path that leaves the folder, an absolute path, a backslash, an
 * archive inside), a name given twice, and encrypted or unknown compression.
 */
export declare function unpackProject(bytes: Uint8Array, limitsIn?: Partial<ProjectLimits>): UnpackResult;
/** A text file's bytes as a string, for a caller that builds a files map from strings. */
export declare const textBytes: typeof strToU8;
