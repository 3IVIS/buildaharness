import { z } from 'zod';
import { NodeDeclaration, NodeFunction, ObjectSchema, PortName } from './contract';
export interface NodeRegistry {
    get(id: string, version: number): NodeFunction | undefined;
    versions(id: string): number[];
    /** Ordered by id, then version. */
    list(): NodeFunction[];
}
export declare function createRegistry(nodes: NodeFunction<any, any, any>[]): NodeRegistry;
export type JsonSchema = {
    type?: string | string[];
    properties?: Record<string, JsonSchema>;
    required?: string[];
    anyOf?: JsonSchema[];
    [key: string]: unknown;
};
export declare function jsonSchemaOf(schema: ObjectSchema | z.ZodTypeAny): JsonSchema;
export interface ManifestEntry extends NodeDeclaration {
    input: JsonSchema;
    output: JsonSchema;
    config: JsonSchema;
    failure: 'closed' | 'open' | 'ask';
    ports: PortName[];
}
export interface Manifest {
    manifestVersion: 1;
    nodes: ManifestEntry[];
}
/** Everything the canvas and the compilers need to know about a node, without running TypeScript. */
export declare function buildManifest(registry: NodeRegistry): Manifest;
