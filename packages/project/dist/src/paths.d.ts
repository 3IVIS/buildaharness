/** One file of a project: text, or bytes (an asset, or a file read from an archive that has not been decoded). */
export type ProjectFile = string | Uint8Array;
/** The project as an in-memory map of path (always with `/`, relative to the project's root) to contents. */
export type ProjectFiles = Record<string, ProjectFile>;
export interface ProjectLimits {
    /** Most files in one project (and in one archive). */
    maxFiles: number;
    /** Largest single file, in bytes after unpacking. */
    maxFileBytes: number;
    /** Everything together, in bytes after unpacking. */
    maxTotalBytes: number;
    /** Largest `.bah` file that is opened at all, in bytes. */
    maxArchiveBytes: number;
    /** Longest path, in characters. */
    maxPathChars: number;
    /** Most folders in a path. */
    maxDepth: number;
    /** Largest JSON file the loader parses, in bytes (parsing is where a hostile file costs the most). */
    maxJsonBytes: number;
}
export declare const DEFAULT_LIMITS: Readonly<ProjectLimits>;
export declare function withLimits(limits?: Partial<ProjectLimits>): ProjectLimits;
export declare const MANIFEST_PATH = "project.json";
export declare const SETTINGS_PATH = "settings.json";
/** What is wrong with the path itself, or null. Says nothing about whether a project may contain it (see `placeOf`). */
export declare function pathProblem(path: string, limits?: ProjectLimits): string | null;
export type Place = 'manifest' | 'settings' | 'design' | 'flow' | 'case' | 'asset' | 'history';
/** Which part of the project a path belongs to, or null when a project may not contain it. The set is closed. */
export declare function placeOf(path: string): Place | null;
/** The closed list, for messages. */
export declare const ALLOWED_PLACES = "project.json, settings.json, design/<name>.app.json, flows/<name>.flowspec, cases/<name>.json, assets/..., history/...";
export declare function byteLength(file: ProjectFile): number;
export declare function toBytes(file: ProjectFile): Uint8Array;
/** The text of a file, or null when its bytes are not valid UTF-8. A leading byte-order mark is dropped. */
export declare function toText(file: ProjectFile): string | null;
/** A fresh files map with no inherited keys (a path such as `__proto__` is then only a path). */
export declare function newFiles(): ProjectFiles;
