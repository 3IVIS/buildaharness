import type { AppDesign } from '@buildaharness/flow-spec/design';
/** The names of the tools of the design whose body the generator writes. */
export declare const folderToolNames: (d: Pick<AppDesign, "tools">) => string[];
export declare function folderToolsFile(d: Pick<AppDesign, 'tools' | 'identity'>, header: string): string;
