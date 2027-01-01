import { type Redact } from './screen.js';
import { type Context } from './context.js';
import type { Capabilities, Id, Iso, Message, Scope } from './types.js';
export interface BackendItem {
    id: string;
    memory: string;
    score?: number;
    createdAt?: Iso;
    updatedAt?: Iso;
    metadata?: Record<string, unknown>;
}
export interface Backend {
    name: string;
    /** With `infer: false` the text is stored as it is; otherwise the backend reads the messages its own way. */
    add(input: string | Message[], scope: Scope, o: {
        infer: boolean;
        metadata?: Record<string, unknown>;
    }): Promise<BackendItem[]>;
    search(query: string, scope: Scope, limit: number): Promise<BackendItem[]>;
    get(id: string): Promise<BackendItem | undefined>;
    getAll(scope: Scope): Promise<BackendItem[]>;
    update(id: string, text: string): Promise<void>;
    /** `erased` is false when the backend still holds the text somewhere, such as a history of its own. */
    delete(id: string): Promise<{
        erased: boolean;
    }>;
    deleteAll(scope: Scope): Promise<void>;
}
/** Their framework behind our method names. Secrets of known shapes are still removed before anything is sent. */
export declare function directMemory(backend: Backend, o?: {
    redact?: Redact;
    onError?: (error: unknown) => void;
}): {
    add(input: string | Message[], options: Scope & {
        infer?: boolean;
        metadata?: Record<string, unknown>;
    }): Promise<{
        results: BackendItem[];
    }>;
    search(query: string, options: {
        filters: Scope;
        topK?: number;
    }): Promise<{
        results: BackendItem[];
    }>;
    /** As with our own records, recall fails open: a backend that is down leaves the prompt without notes. */
    buildContext(query: string, options: {
        filters: Scope;
        topK?: number;
        budgetChars?: number;
    }): Promise<Context>;
    get: (id: Id) => Promise<BackendItem | undefined>;
    getAll(options: {
        filters: Scope;
    }): Promise<{
        results: BackendItem[];
    }>;
    update(id: Id, patch: {
        memory: string;
    }): Promise<void>;
    delete(id: Id, options?: {
        erase?: boolean;
    }): Promise<void>;
    deleteAll: (options: {
        filters: Scope;
    }) => Promise<void>;
    pending(): Promise<never>;
    confirm(): Promise<never>;
    reject(): Promise<never>;
    why(): Promise<never>;
    undo(): Promise<never>;
    capabilities(): Promise<Capabilities>;
};
