import { NodeHost } from '@buildaharness/runtime';
import { NodeEnv, SettingSources } from './contract';
import { NodeRegistry } from './registry';
export interface NodeHostOptions extends Pick<NodeEnv, 'ports' | 'approve' | 'ask' | 'policy'> {
    /** Setting values by node id. */
    settings?: Record<string, SettingSources>;
    /** Prompt slot fragments by node id. */
    fragments?: Record<string, Record<string, string>>;
}
export declare function createNodeHost(registry: NodeRegistry, options?: NodeHostOptions): NodeHost;
