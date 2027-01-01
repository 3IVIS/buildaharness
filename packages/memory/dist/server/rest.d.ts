import { type Server } from 'node:http';
import type { MemoryClient } from '../memory.js';
import { type StoredToken } from './tokens.js';
export interface RestRequest {
    method: string;
    /** Path with query string. */
    url: string;
    authorization?: string;
    body?: unknown;
}
export interface RestResponse {
    status: number;
    body: unknown;
}
export declare function createHandler(memory: MemoryClient, tokens: () => readonly StoredToken[], onError?: (error: unknown) => void): (request: RestRequest) => Promise<RestResponse>;
/** Listens on this machine only, unless a host says otherwise. */
export declare function serve(memory: MemoryClient, tokens: () => readonly StoredToken[], o: {
    port: number;
    host?: string;
    onError?: (error: unknown) => void;
}): Promise<Server>;
