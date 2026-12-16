import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
import { Lines } from './text.js';
/** The stage of a turn that runs the harness: after the reply is made, the turn is run through the layers once and the reports come back. */
export declare function harnessStage(code: Lines, id: string, steering?: boolean, goalSync?: boolean): void;
export declare function harnessFile(d: Pick<AppDesign, 'harness'>, header: string): string;
export declare function harnessTestFile(d: Pick<AppDesign, 'harness'>, header: string): string;
/** The files of a design's harness; none for a design without. */
export declare function harnessFiles(d: AppDesign, header: string): SectionFile[];
