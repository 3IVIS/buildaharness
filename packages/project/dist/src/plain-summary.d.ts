import type { AppManifest } from './app-manifest.js';
export interface PlainSummary {
    /** One line per action: its name and what the design says it does. */
    canDo: string[];
    /** The actions that stop for your approval before they change anything. */
    asksFirst: string[];
    /** What it reads: the folders, with the kinds of file. */
    reads: string[];
    /** What leaves this machine: text to the model provider, when the app uses a model. */
    sends: string[];
    /** What it never does by itself. */
    never: string[];
}
export declare function plainSummary(m: AppManifest): PlainSummary;
