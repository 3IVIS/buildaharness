import type { ActionCode } from './flow.js';
import type { Model } from './model.js';
/** The features an action needs, from the design (an action or a custom action). */
export declare const neededFeatures: (m: Model, name: string) => string[];
export declare function featuresFile(m: Model, header: string): string;
export declare function featuresReadme(m: Model, actions: ActionCode[]): string[];
/** The tests inside the command line test: the `features` command against what the design says. */
export declare function featuresCliTests(m: Model): string[];
/** Tests of the app: the features it has, and an action that needs one refusing while it is off. */
export declare function featuresAppTests(m: Model, actions: ActionCode[], rootsAll: string, hasModel: boolean): string[];
