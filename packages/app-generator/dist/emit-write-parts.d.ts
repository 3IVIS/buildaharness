import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
export declare function claimsFile(d: AppDesign, header: string): string;
export declare function claimsTestFile(d: AppDesign, header: string): string;
export declare function askAndApplyFile(d: AppDesign, header: string): string;
export declare function askAndApplyTestFile(d: AppDesign, header: string): string;
/** The files of a design's claims and proposing tool; none for a design without. */
export declare function writePartFiles(d: AppDesign, header: string): SectionFile[];
/**
 * A design that asks for generated bodies over its texts (a `body` of a custom action, `claims`, `ask_and_apply` or `texts.read_tools`) gets
 * the texts wired into the app: the service is made in `createApp`, given to the actions and the chat hooks, and exposed. A design with
 * `texts` alone keeps the store and nothing else, as before.
 */
export declare function wiresTexts(d: AppDesign): boolean;
