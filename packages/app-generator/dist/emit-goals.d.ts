import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
type TurnsOf = Partial<Pick<AppDesign, 'turn'>>;
/** The steering option of the first turn that has one: mid-turn messages, and finding the goal a message belongs to. */
export declare const steeringOf: (d: TurnsOf) => NonNullable<NonNullable<AppDesign["turn"]>[string]["steering"]> | undefined;
export declare function goalsFile(d: Pick<AppDesign, 'goals' | 'features'> & TurnsOf, header: string): string;
export declare function goalsTestFile(d: Pick<AppDesign, 'goals'> & TurnsOf, header: string): string;
/** The files of a design's goals; none for a design without. */
export declare function goalFiles(d: AppDesign, header: string): SectionFile[];
export {};
