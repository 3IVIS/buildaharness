import type { Model } from './model.js';
export interface ConfigFile {
    path: string;
    content: string;
    yours?: true;
}
/**
 * The rules a generated test can check on its own: the first check of a rule that has no `if`, whose `when` names exact values (a list is
 * its first word) and whose `missing` settings have no default (so the empty configuration leaves them unset). The patch is the `when`.
 */
export declare function rulesTested(m: Model): {
    patch: Record<string, unknown>;
    message: string;
}[];
export declare function configFiles(m: Model, header: string): ConfigFile[];
