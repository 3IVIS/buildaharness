import type { LanguageModelMiddleware } from 'ai';
import type { MemoryClient } from './memory.js';
import type { Scope } from './types.js';
export declare function memoryMiddleware(memory: MemoryClient, 
/** Given by the host, never by the model. `runId` is the conversation. */
scope: Scope & {
    runId: string;
}, options?: {
    project?: string;
    budgetChars?: number;
    onError?: (error: unknown) => void;
}): LanguageModelMiddleware;
