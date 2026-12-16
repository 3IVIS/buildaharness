import type { CapabilityId, EnvironmentId, EnvironmentVerdict, PartDescription } from '@buildaharness/nodes';
export interface AppManifestAction {
    name: string;
    description: string;
    /** The decision this action stages for a person to approve, when it has one. */
    decision?: string;
    /** How a run of it may be stopped. */
    stop?: string;
}
export interface AppManifestSetting {
    key: string;
    type: string;
    help?: string;
    default?: unknown;
    choices?: string[];
    /** A secret is asked for, held for the session, and never written to a project. */
    secret: boolean;
    /** What the shell shows it as: the folder the documents go to, the model key, the backend, the spending cap, or a plain value. */
    role: 'folder' | 'model_key' | 'model_backend' | 'spend_cap' | 'plain';
}
export interface AppManifestFolder {
    name: string;
    /** The setting that holds its path. In a browser the shell fills it; the person uploads documents instead of naming a folder. */
    setting: string;
    extensions: string[];
    maxFileBytes?: number;
    maxFiles?: number;
}
export interface AppManifest {
    id: string;
    name: string;
    version: string;
    actions: AppManifestAction[];
    settings: AppManifestSetting[];
    folders: AppManifestFolder[];
    model?: {
        backends: string[];
        backendSetting: string;
        keySetting: string;
        capSetting?: string;
    };
    /** What the app needs to run, with the reason for each. */
    capabilities: CapabilityId[];
    because: Record<string, string[]>;
    /** What its exports need, apart from the app (they never decide where the app runs). */
    exportNeeds: CapabilityId[];
    /** Hand-written parts of the design the capability model cannot see into. */
    unchecked: string[];
    /** Per environment: runs (with notes on what is limited), or what is missing and why. */
    environments: Record<EnvironmentId, EnvironmentVerdict>;
    /** One plain sentence for the shell. */
    whereItRuns: string;
}
/** The part descriptions: the list, or the catalogue object `parts.json` holds (`{ parts }`). */
export type PartsInput = readonly PartDescription[] | {
    parts: readonly unknown[];
};
export declare function appManifest(design: unknown, catalogue: PartsInput): AppManifest;
