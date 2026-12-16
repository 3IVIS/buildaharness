import type { AppDesign } from '@buildaharness/flow-spec/design';
import type { ActionCode } from './flow.js';
import type { Model } from './model.js';
export interface AppFile {
    path: string;
    content: string;
    /** Written once and the person's to change. */
    yours?: true;
}
/** The names the chat app makes actions of. */
export declare const chatActionNames: (d: AppDesign) => string[];
/** The actions of a chat app, as the rest of the generator reads actions. */
export declare function chatActions(d: AppDesign, header: string): ActionCode[];
export declare function chatFile(m: Model, header: string): string;
/** True when nothing of `src/chat-hooks.ts` is left for a person to write: the generator then owns the file. */
export declare function chatHooksComplete(d: AppDesign): boolean;
export declare function chatHooksFile(m: Model, header: string): string;
/** A platform for a test: in-memory files and settings, a scripted model. */
export declare function chatTestFile(m: Model, header: string): string;
/** The design's cases, run against the chat: the actions by name, a `decide` step answering the held call, the facts read back. */
export declare function chatCasesTestFile(m: Model, header: string): string;
/** The chat's deps built from the configuration and what only the surface supplies, over the shared `defineAssembly`. */
export declare function chatAssemblyFile(m: Model, header: string): string;
export declare function chatAssemblyTestFile(m: Model, header: string): string;
/** The files of a chat design's entry point; none for a design without. */
export declare function chatFiles(m: Model, header: string, cases: boolean): AppFile[];
