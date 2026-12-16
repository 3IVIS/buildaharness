import type { Model } from './model.js';
/** What a page or another package imports: the app, its identity and settings, its ports and limits, and nothing that needs Node. */
export declare function coreFile(m: Model, header: string): string;
/** `createBrowserApp`: the app on IndexedDB files, localStorage settings and the key a page holds for the tab. */
export declare function browserFile(m: Model, header: string): string;
/** Holds the browser entry to what it promises: no Node in what a page imports, and an app that comes up. */
export declare function browserTestFile(m: Model, header: string): string;
