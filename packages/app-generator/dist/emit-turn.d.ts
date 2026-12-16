import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function turnFile(d: Pick<AppDesign, 'turn' | 'features' | 'loops'> & Partial<Pick<AppDesign, 'memory'>>, header: string): string;
export declare function turnTestFile(d: Pick<AppDesign, 'turn'>, header: string): string;
/** The files of a design's turn; none for a design without. */
export declare function turnFiles(d: AppDesign, header: string): SectionFile[];
