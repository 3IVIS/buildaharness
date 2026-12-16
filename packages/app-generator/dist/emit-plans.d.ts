import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function plansFile(d: Pick<AppDesign, 'plans' | 'features'>, header: string): string;
export declare function plansTestFile(d: Pick<AppDesign, 'plans' | 'features'>, header: string): string;
/** The files of a design's plans; none for a design without. */
export declare function planFiles(d: AppDesign, header: string): SectionFile[];
