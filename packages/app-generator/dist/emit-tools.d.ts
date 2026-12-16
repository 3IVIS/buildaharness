import type { AppDesign } from '@buildaharness/flow-spec/design';
import { type SectionFile } from './section-support.js';
/** The manifest of a design's tools, as the tool gate reads it. */
export declare const designToolManifest: (d: Pick<AppDesign, "tools">) => Record<string, {
    effect: import("@buildaharness/runtime").ToolEffect;
    effectClass: import("@buildaharness/harness").ToolEffectClass;
}>;
export declare function toolsFile(d: Pick<AppDesign, 'tools'>, header: string): string;
type ChatDecisionDef = {
    name: string;
    def: {
        operation: 'write' | 'shell' | 'email' | 'rename';
        hook?: string;
        to_folder?: string;
        file_property?: string;
        pending_dir?: string;
        undo_dir?: string;
        preview?: 'diff' | 'content';
        result?: {
            lines_ignore_final_newline?: boolean;
            status: string;
            timed_out?: string;
            duration?: string;
            no_output?: string;
            untrusted?: boolean;
            line: string;
        };
    };
};
/** The design's write, shell and email decisions, in the design's order. */
export declare const chatDecisions: (d: Pick<AppDesign, "decisions">) => ChatDecisionDef[];
export declare function chatApprovalsFile(d: Pick<AppDesign, 'decisions' | 'tools'>, header: string): string;
export declare function chatApprovalsTestFile(d: Pick<AppDesign, 'decisions' | 'tools'>, header: string): string;
/** The files of a design's held actions; none for a design without. */
export declare function chatApprovalFiles(d: Pick<AppDesign, 'decisions' | 'tools'>, header: string): SectionFile[];
export {};
