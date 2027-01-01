import type { Backend } from './backend.js';
import type { ForeignMemory, ImportReport } from './imports.js';
import type { RecordStore } from './store.js';
import { type Redact } from './screen.js';
import type { Action, ActionInput, Capabilities, Embedder, Id, Iso, MemoryExport, Message, Outcome, Page, PageOptions, RecordMessage, Reranker, Scope, SearchHit, SearchOptions, TimelineEntry, Change, Memory, MemoryPolicy, Model, StatedFact, Statement, Status, MemoryLimits } from './types.js';
import { type Context } from './context.js';
/** Where messages added without a conversation go. */
export declare const NO_CONVERSATION = "default";
export interface MemoryOptions {
    store: RecordStore;
    /** Reads conversations into memories. Without one, only facts the host states become memories. */
    model?: Model;
    policy?: MemoryPolicy;
    limits?: MemoryLimits;
    /**
     * Another framework used as one more way of searching (governed mode): it is given approved memory text, and what it
     * returns is filtered against our records.
     */
    index?: Backend;
    /** Without one, search finds by words only. */
    embedder?: Embedder;
    reranker?: Reranker;
    /** The host's own redaction, applied after the built-in formats. */
    redact?: Redact;
    now?: () => Date;
    newId?: () => Id;
    /** Told when something that does not stop the call failed: recording a tool call, or embedding. */
    onError?: (error: unknown) => void;
}
export interface RecordFilters extends PageOptions {
    filters: Scope;
    since?: Iso;
    until?: Iso;
}
/** A tool as a function, or an object with `execute` (the Vercel AI SDK shape). */
type Tool = ((...args: never[]) => unknown) | {
    execute?: (...args: never[]) => unknown;
};
export type MemoryClient = ReturnType<typeof createMemory>;
export declare function createMemory(options: MemoryOptions): {
    /**
     * Stores what was said. Reading it into memories happens in batches in the background; `extract: 'now'` reads it
     * before returning, for when the user asks for something to be remembered. `facts` are stated by the host itself.
     */
    add(input: string | Message[], o: Scope & {
        timestamp?: Iso;
        extract?: "now";
        facts?: StatedFact[];
        project?: string;
        /** `false`: each user message is kept word for word as a memory; no model reads it for claims. */
        infer?: boolean;
        /** Carried on the memories that come from these messages. */
        metadata?: Record<string, unknown>;
        /** The day after which those memories are no longer used (YYYY-MM-DD or a time). */
        expirationDate?: Iso;
    }): Promise<{
        results: Memory[];
    }>;
    /**
     * Something the agent itself wants remembered, as from its `memory_add` tool. It is stored as the agent's words and
     * waits for the person: it is never used while waiting and never changes another memory.
     */
    propose(claim: string, o: Scope & {
        project?: string;
    }): Promise<{
        results: Memory[];
    }>;
    /** Reads what is left of a conversation into memories. */
    endConversation(runId: string, o: Scope & {
        project?: string;
    }): Promise<{
        results: Memory[];
    }>;
    /** Waits for extraction running in the background. */
    idle(): Promise<void>;
    get: (id: Id, o: {
        filters: Scope;
    }) => Promise<Memory | undefined>;
    getAll: (o: {
        filters: Scope;
        status?: Status[];
    } & PageOptions) => Promise<Page<Memory>>;
    pending: (o: {
        filters: Scope;
    } & PageOptions) => Promise<Page<Memory>>;
    /** For the person, never a tool the model can call. */
    confirm: (id: Id, o: {
        filters: Scope;
    }) => Promise<Memory>;
    reject: (id: Id, o: {
        filters: Scope;
    }) => Promise<void>;
    update: (id: Id, patch: Partial<Pick<Memory, "memory" | "appliesWhen" | "valid" | "metadata">>, o: {
        filters: Scope;
    }) => Promise<Memory>;
    delete: (id: Id, o: {
        filters: Scope;
        erase?: boolean;
    }) => Promise<void>;
    history: (id: Id, o: {
        filters: Scope;
    }) => Promise<Change[]>;
    undo: (seq: number, o: {
        filters: Scope;
    }) => Promise<void>;
    /** The newest changes to any memory, for a history view; `undo` takes the `seq` of one. */
    changes: (o: {
        filters: Scope;
        limit?: number;
    }) => Promise<Change[]>;
    /** Claims to treat as forgotten although they were never memories here, for instance when moving from another store. */
    neverLearn: (claims: string[], o: {
        filters: Scope;
    }) => Promise<void>;
    /** Where a memory came from: its evidence and the messages or actions it rests on. */
    why(id: Id, o: {
        filters: Scope;
    }): Promise<{
        statements: Statement[];
        entries: TimelineEntry[];
        imported?: {
            from: string;
            at: Iso;
        };
    }>;
    /** Memories and record entries that bear on the query, best first. Nothing is a valid answer. */
    search(query: string, o: SearchOptions & {
        project?: string;
    }): Promise<{
        memories: (Memory & {
            score: number;
            confirmed: boolean;
        })[];
        results: SearchHit[];
    }>;
    /**
     * The block a host puts into its prompt: memories, then what was said in other conversations than the one in
     * `filters.runId` (that one is already there). Empty when nothing bears on the query, and on any failure.
     */
    buildContext(query: string, o: SearchOptions & {
        budgetChars?: number;
        project?: string;
    }): Promise<Context>;
    /**
     * Forgets everything about a topic. By default only lists what that would be: pass `dryRun: false` to do it. With
     * `erase`, removes it for good. Messages that no memory rests on are not removed.
     */
    forgetMatching(topic: string, o: {
        filters: Scope;
        dryRun?: boolean;
        erase?: boolean;
    }): Promise<{
        matches: Memory[];
    }>;
    /**
     * Something worth asking the person, if anything: at most one per conversation by default. The host words the
     * question and passes the reply to `answer`. Silence is not a yes.
     */
    openQuestions(o: {
        filters: Scope;
        topic: string;
        perConversation?: number;
    }): Promise<{
        results: Memory[];
    }>;
    /** The person's reply to a question, in their own words. For the host, never a tool the model can call. */
    answer: (id: Id, reply: string, o: {
        filters: Scope;
    }) => Promise<"yes" | "no" | "unclear">;
    /** Model calls made for this user today. */
    usage(o: {
        filters: Scope;
    }): Promise<{
        modelCallsToday: number;
    }>;
    /** Makes the vectors that are missing, for instance after the embedder changed. Returns how many were made. */
    reindex(o: {
        filters: Scope;
        batch?: number;
    }): Promise<{
        embedded: number;
    }>;
    readRecord(o: RecordFilters): Promise<Page<RecordMessage>>;
    timeline(o: RecordFilters): Promise<Page<TimelineEntry>>;
    recordAction: (input: ActionInput, scope: Scope) => Promise<Action>;
    actions(o: RecordFilters & {
        tool?: string;
        outcome?: Outcome;
        query?: string;
    }): Promise<Page<Action>>;
    /** The same tools, each call recorded as it really ended. */
    trackTools<T extends Record<string, Tool>>(tools: T, o: Scope): T;
    deleteAll(o: {
        filters: Scope;
        erase?: boolean;
    }): Promise<void>;
    /** The record first, then the memories with their evidence, a page at a time. */
    export(o: RecordFilters): Promise<MemoryExport>;
    /** Brings exported entries into one user's memory. Running it again adds nothing twice. */
    import(data: MemoryExport, o: {
        filters: Scope;
    }): Promise<{
        added: number;
        skipped: number;
        memories: number;
    }>;
    /**
     * Brings memories from another framework (see `fromMem0`). They are usable at once, tagged with where they came from,
     * and unconfirmed. With `dryRun`, only reports what would come in.
     */
    importMemories(source: {
        memories: ForeignMemory[];
        truncated: boolean;
    }, o: {
        filters: Scope;
        from: string;
        dryRun?: boolean;
    }): Promise<ImportReport>;
    /** The memories of one import, as a group. */
    imported: (o: {
        filters: Scope;
        from: string;
    }) => Promise<Memory[]>;
    /** Confirms every imported memory still in use. For the person, never a tool the model can call. */
    confirmImported(o: {
        filters: Scope;
        from: string;
    }): Promise<number>;
    /** Forgets every memory of one import. */
    removeImported(o: {
        filters: Scope;
        from: string;
        erase?: boolean;
    }): Promise<number>;
    capabilities(): Promise<Capabilities>;
    close(): Promise<void>;
};
export {};
