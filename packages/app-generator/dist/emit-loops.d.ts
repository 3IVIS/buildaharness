import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function loopsFile(d: Pick<AppDesign, 'loops' | 'tools' | 'features'>, header: string): string;
export declare function loopsTestFile(d: Pick<AppDesign, 'loops' | 'tools' | 'features'>, header: string): string;
/** The files of a design's loops; none for a design without. */
export declare function loopFiles(d: AppDesign, header: string): SectionFile[];
