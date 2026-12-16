import { ChatMessage, ILLMClient, LLMStructuredResponse, ToolDefinition } from '@buildaharness/runtime';
import { NodeEnv, NodeEvent, NodeFunction, NodePorts } from './contract';
export interface ModelCall {
    messages: ChatMessage[];
    tools?: ToolDefinition[];
}
type Reply = string | LLMStructuredResponse;
/** A model that gives the replies in order and keeps what it was asked. */
export declare function scriptedModel(replies: Reply[]): ILLMClient & {
    calls: ModelCall[];
};
/** Every port, held in memory. The http port refuses unless replaced. */
export declare function fakePorts(overrides?: Partial<NodePorts>): NodePorts;
/** Runs a node and returns its output with the events it emitted. */
export declare function runNode<I, O, C>(node: NodeFunction<I, O, C>, input: I, env?: NodeEnv<C>): Promise<{
    output: O;
    events: NodeEvent[];
}>;
export interface Recording {
    node: string;
    input: unknown;
    config?: unknown;
    settings?: NodeEnv['settings'];
    fragments?: Record<string, string>;
    modelCalls: (ModelCall & {
        reply: Reply;
    })[];
    output: unknown;
    events: NodeEvent[];
}
/** Runs a node and keeps what is needed to run it again without its model. Other ports are not recorded. */
export declare function record<I, O, C>(node: NodeFunction<I, O, C>, input: I, env?: NodeEnv<C>): Promise<Recording>;
/** Runs the node again on a recording. Fails if the node now asks the model something else. */
export declare function replay<I, O, C>(node: NodeFunction<I, O, C>, recording: Recording, env?: NodeEnv<C>): Promise<{
    output: O;
    events: NodeEvent[];
}>;
export {};
