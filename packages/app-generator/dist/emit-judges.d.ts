import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function judgesFile(d: Pick<AppDesign, 'judges'>, header: string): string;
export declare function judgesTestFile(d: Pick<AppDesign, 'judges'>, header: string): string;
/** The files of a design's judges; none for a design without. */
export declare function judgeFiles(d: AppDesign, header: string): SectionFile[];
