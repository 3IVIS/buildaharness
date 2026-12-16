import type { ActionCode } from './flow.js';
import type { Model } from './model.js';
/** The comment that opens every generated file. */
export declare const headerFor: (id: string) => string;
export declare function packageJson(m: Model, designSha256: string, target?: 'node' | 'browser' | 'both'): string;
export declare const tsconfig: (id: string) => string;
export declare const tsconfigBuild: (id: string) => string;
export declare const vitestConfig: (header: string) => string;
export declare const gitignore: (id: string) => string;
/** A sha-256 of the design text is computed by the caller; this only formats the README. */
export declare function readme(m: Model, actions: ActionCode[], caseCount: number): string;
