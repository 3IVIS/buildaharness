import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import type { MemoryClient } from '../memory.js';
export interface McpOptions {
    userId: string;
    agentId?: string;
    project?: string;
    /** One per run of the server: what the agent adds belongs to it. */
    runId?: string;
}
export declare function createMcpServer(memory: MemoryClient, o: McpOptions): Server;
