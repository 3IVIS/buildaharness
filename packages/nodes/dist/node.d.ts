import { z } from 'zod';
import { NodeFunction, NodeSpec, ObjectSchema, PortName } from './contract';
export type NodeErrorCode = 'input' | 'config' | 'setting' | 'port' | 'approval' | 'budget' | 'timeout' | 'output';
export declare class NodeError extends Error {
    readonly code: NodeErrorCode;
    readonly node: string;
    constructor(code: NodeErrorCode, node: string, detail: string);
}
export declare function describeZodError(error: z.ZodError): string;
export declare function defineNode<I extends ObjectSchema, O extends ObjectSchema, P extends PortName = never, C extends ObjectSchema = z.ZodObject<Record<never, never>>>(spec: NodeSpec<I, O, C, P>): NodeFunction<z.input<I>, z.output<O>, z.input<C>>;
