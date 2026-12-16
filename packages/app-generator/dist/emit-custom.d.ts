import type { AppDesign, DesignCustomAction } from '@buildaharness/flow-spec/design';
import type { ActionCode } from './flow.js';
/** The import of an app module from a file of `src/actions/`. */
export declare const customModuleImport: (path: string) => string;
/** The TypeScript types of what a custom action takes and gives, as the design declares them. */
export declare function customIo(action: DesignCustomAction): {
    input: string;
    output: string;
};
export declare function compileCustom(name: string, action: DesignCustomAction, header: string, d?: AppDesign): ActionCode;
