import { z } from 'zod';
import { BudgetMeter, FsBackend, ILLMClient, MemoryAdapter, NodeEvent, PolicyDecision } from '@buildaharness/runtime';
import { AdapterName, SupportLevel } from '@buildaharness/flow-spec/editor';
export type { AdapterName, SupportLevel, NodeEvent, PolicyDecision };
/** model: a prompt and a schema, no state. code: logic or state. */
export type NodeKind = 'model' | 'code';
export interface Effects {
    level: 'none' | 'read' | 'reversible' | 'irreversible';
    /** Network destinations the node touches. */
    network: string[];
    /** Storage the node touches. */
    storage: string[];
}
export interface Budget {
    /** Model calls one run may make. */
    modelCalls: number;
    /** Input plus output tokens, where the backend reports them; no further call is made once reached. */
    tokens?: number;
    /** Longest one run may take, not counting a wait for approval. */
    timeMs: number;
    /** Hedging of the node's structured calls: send a second request after this long (runtime hedging.ts). */
    hedgeAfterMs?: number;
}
/** A named, versioned prompt. `{{slot}}` marks where an adopted instruction fragment goes; empty slots leave nothing. */
export interface Prompt {
    version: number;
    text: string;
    slots: string[];
}
export type SettingValue = string | number | boolean;
export type SettingOwner = 'user' | 'operator' | 'advisor';
export interface Setting {
    type: 'string' | 'number' | 'boolean';
    default: SettingValue;
    description: string;
    changedBy: SettingOwner[];
    /** A protected floor: the advisor may never change it. */
    floor?: boolean;
    choices?: SettingValue[];
}
/** Values set per owner. An operator value wins over a user value, which wins over an advisor value. */
export type SettingSources = Partial<Record<SettingOwner, Record<string, SettingValue>>>;
/** Platform services a surface supplies. Add one here when a node first needs it. */
export interface NodePorts {
    model: ILLMClient;
    storage: MemoryAdapter;
    files: FsBackend;
    http: typeof fetch;
    clock: {
        now(): number;
    };
}
export type PortName = keyof NodePorts;
export interface ApprovalRequest {
    node: string;
    input: unknown;
    effects: Effects;
}
export interface FailureQuestion {
    node: string;
    error: unknown;
}
/** What the caller of a node supplies. */
export interface NodeEnv<Config = Record<string, unknown>> {
    ports?: Partial<NodePorts>;
    config?: Config;
    settings?: SettingSources;
    /** Adopted instruction fragments by prompt slot name. */
    fragments?: Record<string, string>;
    signal?: AbortSignal;
    emit?: (event: NodeEvent) => void;
    /** The caller's budget (a run, or a flow node). The node's own budget is counted under it. */
    budget?: BudgetMeter;
    /** Asks a person to confirm a node that requires approval. Without it such a node never runs. */
    approve?: (request: ApprovalRequest) => Promise<boolean>;
    /** The surface's say on this run. It adds to what the node declares: 'allow' does not waive a required approval. */
    policy?: (request: ApprovalRequest) => PolicyDecision | Promise<PolicyDecision>;
    /** Awaited once the node is cleared to run, before its own code starts; a durable run stores that it started. */
    starting?: () => Promise<void>;
    /** For `failure: 'ask'`: true continues with the node's fallback. Without it the failure is thrown. */
    ask?: (question: FailureQuestion) => Promise<boolean>;
}
/** What a node's own code receives. */
export interface NodeContext<Config, Port extends PortName> {
    config: Config;
    settings: Record<string, SettingValue>;
    /** Only the ports the node declared. */
    ports: Pick<NodePorts, Port>;
    signal: AbortSignal;
    /** The named prompt with its slots filled. */
    prompt(name: string): string;
    /** Only event types the node declared. */
    emit(type: NodeEvent['type'], data: unknown): void;
}
/**
 * A model node an export can generate as code of its own, said as data: the prompt `system` and the input field `user`
 * are sent, the JSON answer's list under `list` is read, entries that do not fit the output's item schema are dropped,
 * and the rest become the output field `output`. No entry left is a failure. The node's own code must do the same
 * (adapter/tests/test_export_review_example.py compares them).
 */
export interface ModelAnswer {
    system: string;
    user: string;
    list: string;
    output: string;
    maxTokens: number;
    /** What the model is asked at; 0 when left out. */
    temperature?: number;
}
export interface NodeDeclaration {
    id: string;
    version: number;
    description: string;
    kind: NodeKind;
    effects: Effects;
    /**
     * 'required': a person confirms before every run. Applied around the node's code, so no flow can leave it out.
     * A node with irreversible effects must say 'required'.
     */
    approval: 'none' | 'required';
    budget: Budget;
    events: NodeEvent['type'][];
    prompts?: Record<string, Prompt>;
    answer?: ModelAnswer;
    settings?: Record<string, Setting>;
    /** Input fields holding untrusted content, each with the tag the node wraps it in before a model sees it. */
    trust?: Record<string, string>;
    support: Record<AdapterName, SupportLevel>;
}
export type ObjectSchema = z.ZodObject<z.ZodRawShape>;
/** closed: a failure is thrown. open: the fallback is returned. ask: a person decides between the two. */
export type FailureBehaviour<Input, Output> = {
    failure: 'closed';
    fallback?: never;
} | {
    failure: 'open' | 'ask';
    fallback: (input: Input, error: unknown) => Output;
};
export type NodeSpec<I extends ObjectSchema, O extends ObjectSchema, C extends ObjectSchema, P extends PortName> = NodeDeclaration & FailureBehaviour<z.output<I>, z.input<O>> & {
    input: I;
    output: O;
    config?: C;
    /** Platform services the node needs. */
    ports: P[];
    run(input: z.output<I>, context: NodeContext<z.output<C>, P>): Promise<z.input<O>>;
};
/** A registered node: a plain typed function that also carries its declaration. */
export interface NodeFunction<Input = any, Output = any, Config = any> {
    (input: Input, env?: NodeEnv<Config>): Promise<Output>;
    readonly spec: NodeSpec<ObjectSchema, ObjectSchema, ObjectSchema, PortName>;
    /** `id@version` */
    readonly ref: string;
}
