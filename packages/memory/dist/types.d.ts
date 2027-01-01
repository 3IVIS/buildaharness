export type Id = string;
export type Iso = string;
export interface Scope {
    userId: string;
    agentId?: string;
    /** The conversation. */
    runId?: string;
}
export interface Message {
    role: 'user' | 'assistant' | 'tool';
    content: string;
    name?: string;
    timestamp?: Iso;
    /** The host's own id. A message with an id already in this conversation is not stored again. */
    id?: Id;
    private?: boolean;
}
export interface RecordMessage {
    kind: 'message';
    id: Id;
    scope: Scope;
    conversationId: string;
    seq: number;
    role: 'user' | 'assistant' | 'tool';
    name?: string;
    text: string;
    at: Iso;
}
export type Outcome = 'succeeded' | 'failed' | 'denied' | 'not_run' | 'unknown';
export interface ActionInput {
    id?: Id;
    /** Which agent acted. Defaults to the scope's agentId. */
    actor?: string;
    requestedBy?: number;
    tool: string;
    summary: string;
    args?: unknown;
    result?: string;
    outcome: Outcome;
    observedBy: 'runtime' | 'agent_report';
    approval?: {
        by: 'user' | 'policy';
        at: Iso;
    };
    startedAt?: Iso;
    endedAt?: Iso;
    undoes?: Id;
}
export interface Action extends Omit<ActionInput, 'id' | 'actor' | 'startedAt'> {
    kind: 'action';
    id: Id;
    scope: Scope;
    actor: string;
    conversationId: string;
    /** Numbered together with the messages, so a conversation is one line. */
    seq: number;
    startedAt: Iso;
}
export type TimelineEntry = RecordMessage | Action;
export interface Page<T> {
    results: T[];
    /** Pass back to get the next page. Absent on the last one. */
    cursor?: string;
}
export interface PageOptions {
    limit?: number;
    cursor?: string;
}
export interface MemoryExport {
    schemaVersion: 1;
    entries: TimelineEntry[];
    cursor?: string;
    /** These follow the record, on the last of its pages and after. */
    memories?: Memory[];
    statements?: Statement[];
}
export interface Capabilities {
    record: boolean;
    actions: boolean;
    search: boolean;
    memories: boolean;
    approval: boolean;
    provenance: boolean;
    undo: boolean;
    questions: boolean;
}
/** Turns text into vectors. `model` is kept with each vector: vectors of different models are never compared. */
export interface Embedder {
    model: string;
    /**
     * Below this similarity two texts are unrelated for this model. Without it, meaning search always returns its nearest
     * entries, however far off, so set it.
     */
    minSimilarity?: number;
    embed(texts: string[]): Promise<number[][]>;
}
export interface Reranker {
    score(query: string, texts: string[]): Promise<number[]>;
}
/** The situation of a request, or a condition of a claim. */
export interface Condition {
    facet: 'place' | 'activity' | 'role' | 'audience';
    name: string;
}
export interface SearchOptions {
    /** What the host knows about the situation. A memory whose condition is of a facet not given here is kept and shown. */
    context?: Condition[];
    filters: Scope;
    since?: Iso;
    until?: Iso;
    topK?: number;
    /** Meaning matches below this similarity are left out. */
    threshold?: number;
}
export type SearchHit = TimelineEntry & {
    score: number;
    /** Which ways of searching found it. */
    ways: ('keyword' | 'meaning')[];
};
/** The language model that reads conversations. `input` is data: it is never part of the instructions. */
export interface Model {
    complete(system: string, input: string, schema: Record<string, unknown>): Promise<unknown>;
}
export type Status = 'active' | 'waiting' | 'disputed' | 'replaced' | 'rejected';
export type Strength = 'established' | 'likely' | 'possible' | 'hunch';
export type SaidBy = 'user' | 'agent' | 'tool' | 'web' | 'document';
export type Stance = 'asserted' | 'conditional' | 'plan' | 'hypothetical' | 'question' | 'quoting' | 'retraction';
export interface Memory {
    id: Id;
    memory: string;
    about?: {
        subject: string;
        attribute: string;
    };
    /**
     * When this applies; empty means everywhere. A plain string is a project; others are written "facet:name". Different
     * facets must all hold; several names of one facet mean any of them.
     */
    appliesWhen: string[];
    valid?: {
        from?: Iso;
        to?: Iso;
    };
    status: Status;
    strength: Strength;
    lifetime: 'conversation' | 'lasting';
    pinned?: boolean;
    category?: string;
    sensitive?: boolean;
    instructionLike?: boolean;
    /** The least trusted origin among what it was made from. */
    origin: SaidBy;
    how: 'said' | 'inferred';
    scope: Scope;
    createdAt: Iso;
    updatedAt: Iso;
    lastUsedAt?: Iso;
    metadata?: Record<string, unknown>;
}
export interface Statement {
    id: Id;
    memoryId: Id;
    saidBy: SaidBy;
    how: 'said' | 'inferred';
    stance: Stance;
    effect: 'supports' | 'contradicts';
    /** The message or action it rests on. */
    ref: {
        conversationId: string;
        seq: number;
        entryId: Id;
    };
    quote?: string;
    confidence: 'direct' | 'weak';
    /** A repeat of something remembered or just suggested: not new evidence. */
    echo?: boolean;
    saidAt: Iso;
    recordedAt: Iso;
}
export type ChangeReason = 'added' | 'supported' | 'replaced' | 'disputed' | 'retracted' | 'confirmed' | 'rejected' | 'updated' | 'deleted' | 'expired' | 'undone';
export interface Change {
    seq: number;
    group: number;
    at: Iso;
    by: 'user' | 'model' | 'rule' | 'host';
    memoryId: Id;
    reason: ChangeReason;
    before?: Memory;
    after?: Memory;
}
/** A fact the host states itself, without the model reading the conversation. */
export interface StatedFact {
    claim: string;
    subject?: string;
    attribute?: string;
    sensitive?: boolean;
    pinned?: boolean;
    category?: string;
}
export interface MemoryPolicy {
    /** `staged` (default): what is not established waits. `auto`: likely and possible are used at once. `user_only`: every inference waits. */
    writeMode?: 'staged' | 'auto' | 'user_only';
    /** `ordinary` (default): a waiting memory from the user's own words may be used, marked unconfirmed. */
    useWaiting?: 'ordinary' | 'never';
    /** `ask` (default): sensitive claims are held unless the person asked for them to be remembered. */
    sensitive?: 'ask' | 'store' | 'never';
    /** Messages in a conversation before the model reads them. Default 10. */
    batchSize?: number;
}
export interface MemoryLimits {
    /** `buildContext` gives up after this and returns nothing. Default 1000. */
    contextTimeoutMs?: number;
    /** Model calls per user and day. Over it the record is still kept and reading it into memories waits. Default: none. */
    modelCallsPerDay?: number;
}
