import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function commandsFile(d: Pick<AppDesign, 'commands'>, header: string): string;
export declare function commandsTestFile(d: Pick<AppDesign, 'commands'>, header: string): string;
/** The files of a design's commands; none for a design without. */
export declare function commandFiles(d: AppDesign, header: string): SectionFile[];
