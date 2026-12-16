import { TraceSink } from '@buildaharness/runtime';
import { NodeEnv, NodeFunction } from './contract';
/** Calls a node and records one trace of it, whether it returns or throws. */
export declare function runTraced<I, O, C>(node: NodeFunction<I, O, C>, input: I, env: NodeEnv<C>, sink: TraceSink): Promise<O>;
