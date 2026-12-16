import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function transcriptFile(d: Pick<AppDesign, 'transcript'>, header: string): string;
export declare function transcriptTestFile(d: Pick<AppDesign, 'transcript'>, header: string): string;
/** The files of a design's transcript; none for a design without. */
export declare function transcriptFiles(d: AppDesign, header: string): SectionFile[];
