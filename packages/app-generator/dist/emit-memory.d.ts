import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function memoryFile(d: Pick<AppDesign, 'memory' | 'features'>, header: string): string;
export declare function memoryTestFile(d: Pick<AppDesign, 'memory' | 'features'>, header: string): string;
/** The files of a design's memory; none for a design without. */
export declare function memoryFiles(d: AppDesign, header: string): SectionFile[];
