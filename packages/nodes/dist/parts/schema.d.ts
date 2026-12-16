import { Effects } from '../contract';
import { JsonSchema } from '../registry';
import { PartCodeInput, PartDescription, PartPort } from './types';
export declare const str: JsonSchema;
export declare const num: JsonSchema;
export declare const bool: JsonSchema;
export declare const anything: JsonSchema;
export declare const oneOf: (...values: string[]) => JsonSchema;
export declare const list: (items: JsonSchema) => JsonSchema;
export declare const obj: (properties?: Record<string, JsonSchema>, required?: string[]) => JsonSchema;
export declare const code: (name: string, description: string, type?: string) => PartCodeInput;
export declare const optional: (name: string, description: string, type?: string) => PartCodeInput;
export declare const port: (name: string, type: string | undefined, description: string, extra?: Partial<PartPort>) => PartPort;
export declare const NO_EFFECTS: Effects;
export declare const effects: (level: Effects["level"], storage?: string[], network?: string[]) => Effects;
type Defaulted = 'version' | 'support' | 'ports' | 'modelCalls' | 'effects' | 'approval';
export type PartInput = Omit<PartDescription, Defaulted> & Partial<Pick<PartDescription, Defaulted>>;
/** The cases of the app exporter: the part runs in the real framework inside an exported app design. Never `supported` yet: LangGraph with gpt-5 models sends no temperature. */
export declare const EXPORT_CASES: {
    readonly langgraph: "adapter/tests/test_export_app_design.py";
    readonly crewai: "adapter/tests/test_export_app_design.py";
    readonly mastra: "adapter/tests/test_export_app_design_mastra.py";
    readonly microsoft_agent_framework: "adapter/tests/test_export_app_design.py";
};
export declare const exported: () => Pick<PartDescription, "support" | "supportCases">;
export declare const part: (p: PartInput) => PartDescription;
export declare const note: (heading: string) => {
    file: string;
    heading: string;
};
export declare const NODE_NOTE: {
    file: string;
};
export declare const RUNTIME = "@buildaharness/runtime";
export declare const WEB = "@buildaharness/runtime/web";
export declare const APP_NODE = "@buildaharness/app-node";
export declare const never: (description?: string) => {
    behaviour: "never";
    description: string;
    statuses: never[];
    throws: never[];
};
export declare const closed: (description: string, throws?: string[], statuses?: string[]) => {
    behaviour: "closed";
    description: string;
    statuses: string[];
    throws: string[];
};
export declare const reports: (description: string, statuses: string[], throws?: string[]) => {
    behaviour: "reports";
    description: string;
    statuses: string[];
    throws: string[];
};
export {};
