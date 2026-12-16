import { z } from 'zod';
import { NodeFunction, ObjectSchema } from './contract';
/** The state keys whose value a node input of type T accepts. */
type KeysHolding<State, T> = {
    [K in keyof State]-?: State[K] extends T ? K : never;
}[keyof State] & string;
type InputWiring<State, Input> = {
    [F in keyof Input]: KeysHolding<State, Input[F]>;
};
type OutputWiring<Output> = Partial<Record<keyof Output, string>>;
type Written<Output, Wiring> = {
    [F in keyof Wiring as Wiring[F] extends string ? Wiring[F] : never]: F extends keyof Output ? Output[F] : never;
};
export interface BuiltFlow {
    spec_version: '1.0.0';
    id: string;
    state_schema: {
        type: 'object';
        properties: Record<string, {
            type: any;
        }>;
    };
    nodes: Record<string, unknown>[];
    edges: {
        type: 'direct';
        from: string;
        to: string;
    }[];
}
interface Step {
    id: string;
    node: NodeFunction;
    input: Record<string, string>;
    output: Record<string, string>;
    config?: Record<string, unknown>;
}
export declare class FlowBuilder<State> {
    private readonly id;
    private readonly input;
    private readonly steps;
    constructor(id: string, input: ObjectSchema, steps?: Step[]);
    step<Input, Output, Config, const Wiring extends OutputWiring<Output>>(id: string, node: NodeFunction<Input, Output, Config>, wiring: {
        input: InputWiring<State, Input>;
        output: Wiring & Record<Exclude<keyof Wiring, keyof Output>, never>;
        config?: Config;
    }): FlowBuilder<Omit<State, keyof Written<Output, Wiring>> & Written<Output, Wiring>>;
    /** The FlowSpec JSON. Throws if the wiring does not fit the nodes' schemas (for what the types cannot see). */
    build(): BuiltFlow;
}
export declare function flowBuilder<I extends ObjectSchema>(id: string, input: I): FlowBuilder<z.output<I>>;
export {};
