import type { ActionCode } from './flow.js';
import type { Model } from './model.js';
export declare function renderFile(m: Model, actions: ActionCode[], header: string): string;
export declare function cliFile(m: Model, actions: ActionCode[], header: string): string;
export declare function mainFile(header: string): string;
export declare function indexFile(m: Model, header: string): string;
