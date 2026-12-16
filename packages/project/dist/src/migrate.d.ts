import { CURRENT_FORMAT_VERSION, type ProjectFormatDefinition } from './manifest.js';
import { type ProjectFiles } from './paths.js';
export type MigrateResult = {
    ok: true;
    files: ProjectFiles;
    from: number;
    to: number;
    migrated: boolean;
} | {
    ok: false;
    code: 'not_json' | 'not_object' | 'no_version' | 'newer' | 'missing_step' | 'step_failed';
    reason: string;
};
/**
 * `files` upgraded to the current format version (project.json then carries it), or why not. The input is not changed.
 * `format` is the registry; tests pass their own with a later version.
 */
export declare function migrateProject(files: ProjectFiles, format?: ProjectFormatDefinition): MigrateResult;
export { CURRENT_FORMAT_VERSION };
