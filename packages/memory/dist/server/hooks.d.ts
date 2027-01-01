import type { MemoryClient } from '../memory.js';
export interface HookInput {
    hook_event_name?: string;
    session_id?: string;
    cwd?: string;
    transcript_path?: string;
    prompt?: string;
    last_assistant_message?: string;
    tool_name?: string;
    tool_input?: unknown;
    tool_response?: unknown;
    tool_use_id?: string;
    error?: string;
}
/** What the hook prints for Claude Code; empty for nothing. */
export declare function runHook(memory: MemoryClient, userId: string, input: HookInput): Promise<string>;
/** The settings that wire the hooks, for `.claude/settings.json`. */
export declare function hookSettings(command: string): {
    hooks: Record<string, unknown[]>;
};
