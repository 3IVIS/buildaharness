import type { AppDesign, DesignRecordOp, PartCatalogue } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
type Arg = NonNullable<DesignRecordOp['args']>[number];
/** `[commentId: string, state: 'open' | 'addressed']`: the operation's own arguments, named as the design names them. */
export declare function argsTuple(args: readonly Arg[]): string;
export declare function recordOpsFile(d: AppDesign, header: string, catalogue?: PartCatalogue): string;
/**
 * The file of one `app_modules` entry, as a stub that is the app's to write: one function per export that an operation calls, typed as the
 * design says (the arguments and the result of the operation), failing with "is not written yet". Written once, never overwritten.
 */
export declare function appModuleStub(d: AppDesign, name: string, header: string): string;
/** The clock of the generated test, which a case may read in its `saved`. */
export declare const RECORD_OPS_TEST_NOW = "2026-01-01T00:00:00.000Z";
/**
 * test/record-ops.test.ts: each operation run against an in-memory record store. Its declared `cases` (the record, the arguments, the result and
 * the record saved, or a refusal) and, for every operation, a check that a missing record is refused and nothing is saved.
 */
export declare function recordOpsTestFile(d: AppDesign, header: string): string;
export declare function recordOpsFiles(d: AppDesign, header: string, catalogue?: PartCatalogue): SectionFile[];
export {};
