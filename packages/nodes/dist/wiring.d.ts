import { NodeRegistry } from './registry';
/** What is wrong with a flow's registered nodes, one sentence each; empty when nothing is. */
export declare function validateFlow(spec: unknown, registry: NodeRegistry): string[];
