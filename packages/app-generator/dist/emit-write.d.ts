import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function textsFile(d: AppDesign, header: string): string;
export declare function textsTestFile(d: AppDesign, header: string): string;
/** The files of a design's texts; none for a design without. */
export declare function textsFiles(d: AppDesign, header: string): SectionFile[];
