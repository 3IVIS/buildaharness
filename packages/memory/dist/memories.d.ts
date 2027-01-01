import type { ForeignMemory, ImportReport } from './imports.js';
import type { Indexed } from './index-sync.js';
import { type Redact } from './screen.js';
import type { RecordStore } from './store.js';
import type { Change, Condition, Embedder, Id, Iso, Memory, MemoryPolicy, Model, Scope, StatedFact, Statement, TimelineEntry } from './types.js';
export interface Recalled {
    memory: Memory;
    confirmed: boolean;
    score: number;
    /** A claim that cannot be true together with this one. */
    conflictsWith?: string;
}
/** Whether a caller acting as an agent may be shown the memory: its own, or one of no agent. */
export declare function shownTo(m: Memory, scope: Scope): boolean;
export interface MemoriesPorts {
    store: RecordStore;
    model?: Model;
    embedder?: Embedder;
    redact?: Redact;
    policy: MemoryPolicy;
    modelCallsPerDay?: number;
    now(): Date;
    newId(): Id;
    onError?: (error: unknown) => void;
    /** Another framework used as one more way of searching (governed mode). */
    index?: Indexed;
}
interface EntryOptions {
    asIs?: boolean;
    metadata?: Record<string, unknown>;
    until?: string;
}
export declare class Memories {
    private readonly p;
    private readonly queue;
    constructor(p: MemoriesPorts);
    /** Model calls made for this user today. */
    modelCalls(userId: string): Promise<number>;
    private countCall;
    /** One writer per user at a time, in this process. */
    locked<T>(userId: string, task: () => Promise<T>): Promise<T>;
    private iso;
    /** In id order, so that a page never reads more than it returns plus what it filters out. */
    page(userId: string, o: {
        status?: readonly Memory['status'][];
        limit?: number;
        cursor?: string;
    }): Promise<{
        results: Memory[];
        cursor?: string;
    }>;
    get(userId: string, id: Id): Promise<Memory | undefined>;
    private must;
    statements(userId: string, memoryId: Id): Promise<Statement[]>;
    /** A page of memories with their evidence. */
    exportPage(userId: string, o: {
        limit?: number;
        cursor?: string;
    }): Promise<{
        memories: Memory[];
        statements: Statement[];
        cursor?: string;
    }>;
    /** Brings in exported memories and their evidence. One already there is left as it is. Returns how many were new. */
    importAll(userId: string, memories: Memory[], statements: Statement[]): Promise<number>;
    /**
     * Memories from another framework. Each has one piece of evidence saying only that it was imported: no words or history
     * come with it, so it is usable but unconfirmed. Screening and the forgotten list apply.
     */
    importForeign(userId: string, items: ForeignMemory[], from: string, dryRun: boolean): Promise<Omit<ImportReport, 'truncated'>>;
    /** Every memory that came from one import source, whatever its status now. */
    imported(userId: string, from: string): Promise<Memory[]>;
    /** What the host asked for about particular messages, kept until they are read. */
    noteOptions(userId: string, entries: readonly TimelineEntry[], o: EntryOptions): Promise<void>;
    private optionsOf;
    /** The options of the messages a claim rests on, together. */
    private asked;
    /** The memories resting on a record entry. */
    restingOn(userId: string, entryId: Id): Promise<Memory[]>;
    history(userId: string, memoryId: Id): Promise<Change[]>;
    /** The newest changes across all memories, oldest of them first. */
    changes(userId: string, limit: number): Promise<Change[]>;
    /** Things to treat as forgotten that never were memories here, such as a forgotten list brought from elsewhere. */
    neverLearn(userId: string, claims: string[]): Promise<void>;
    private state;
    private write;
    private embedMemories;
    /** Memories likely to bear on a claim: same subject, shared words, near in meaning. */
    private candidates;
    /**
     * Reads what is new in one conversation and brings the memories up to date. Without `force`, only once a batch has
     * built up. An unusable answer stores nothing and leaves the messages to be read again.
     */
    process(scope: Scope & {
        runId: string;
    }, o?: {
        force?: boolean;
        project?: string;
    }): Promise<Memory[]>;
    /**
     * At the end of a conversation read in several pieces, the whole of it is looked at once: what only made sense without
     * the rest is withdrawn. Only memories that rest on this conversation alone and that the person has not confirmed.
     */
    settle(scope: Scope & {
        runId: string;
    }): Promise<void>;
    /** Takes out of the record what the model found that the fixed formats missed. */
    private redactEntries;
    private statement;
    private forgottenClaims;
    /**
     * The record entries that state something forgotten, so that search cannot bring it back. Judged by the model; without
     * one, or without a usable answer, all of them are taken to.
     */
    private stating;
    /** Entries anywhere in the record that may restate a claim. */
    private like;
    /** A remembered claim as the comparison sees it: with what was said for and against it, oldest first. */
    private withEvidence;
    private knownConditions;
    private conditionsOf;
    /** Compares claims with what is remembered and applies the outcome, all in one commit. */
    private absorb;
    /** Facts the host states itself. They are the user's words, so they are established. */
    stated(scope: Scope & {
        runId: string;
    }, facts: StatedFact[], entry: TimelineEntry, by?: 'user' | 'agent'): Promise<Memory[]>;
    confirm(userId: string, id: Id): Promise<Memory>;
    reject(userId: string, id: Id): Promise<void>;
    update(userId: string, id: Id, patch: Partial<Pick<Memory, 'memory' | 'appliesWhen' | 'valid' | 'metadata'>>): Promise<Memory>;
    /**
     * Forgets a memory: it is not used, not found in the record, and not learned again. With `erase`, its text, evidence,
     * history and the messages it came from are removed, and nothing is kept to recognise it by.
     */
    forget(userId: string, id: Id, erase: boolean): Promise<void>;
    /**
     * The memories about a topic. With a model every memory is judged, since a topic need share no word with them; without
     * one, only word matches are found.
     */
    about(userId: string, topic: string): Promise<Memory[]>;
    /**
     * At most one thing worth asking the person about, for the conversation and what is being talked about: a claim that is
     * waiting, disputed or only inferred, that bears on the topic, and that has not been asked before.
     */
    question(scope: Scope & {
        runId: string;
    }, topic: string, perConversation: number): Promise<Memory | undefined>;
    /** What the person answered: yes confirms, no rejects, anything else leaves it as it was. */
    answer(userId: string, id: Id, reply: string): Promise<'yes' | 'no' | 'unclear'>;
    /** Puts back what the change with this number, and the ones made with it, replaced. */
    undo(userId: string, seq: number): Promise<void>;
    /**
     * The memories that bear on the query and may be used now: pinned ones whatever their rank, then matches by words and by
     * meaning. Never everything the user has.
     */
    recall(scope: Scope, query: string, o: {
        project?: string;
        context?: Condition[];
        limit: number;
        threshold?: number;
        since?: Iso;
        until?: Iso;
    }): Promise<Recalled[]>;
    /** Whether the memory may be used here: confirmed or not, or undefined when it may not. */
    private mayUse;
    /** Safety facts that may not be used yet and bear on the moment: to be asked about, not dropped. */
    toAsk(scope: Scope): Promise<Memory[]>;
    /** A waiting memory that is used does not expire. */
    touch(userId: string, used: Memory[]): Promise<void>;
}
export {};
