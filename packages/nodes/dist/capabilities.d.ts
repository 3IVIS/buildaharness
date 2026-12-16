import { PartDescription } from './parts/types';
export type CapabilityId = 'filesystem_read' | 'filesystem_write' | 'shell' | 'mail_transport' | 'local_network' | 'background' | 'node_service' | 'model_call' | 'web_access' | 'secret_store' | 'notifications' | 'node_host';
export type EnvironmentId = 'browser' | 'local' | 'remote';
/** yes: provided. limited: provided with the stated limits (the project still runs, the limits are shown). no: not provided. */
export type ProvisionLevel = 'yes' | 'limited' | 'no';
export interface CapabilityInfo {
    id: CapabilityId;
    name: string;
    /** Finishes "Needs ... because": `it reads your files`. */
    because: string;
    description: string;
}
export interface EnvironmentInfo {
    id: EnvironmentId;
    name: string;
    /** True for an environment that is designed but not built (the remote runtime). */
    planned: boolean;
    summary: string;
    evidence: string;
    provides: Record<CapabilityId, {
        level: ProvisionLevel;
        reason: string;
    }>;
}
interface DerivationData {
    portTypes: {
        type: string;
        adds: CapabilityId[];
        reason: string;
    }[];
    writeLevels: {
        levels: string[];
        ifPortType: string;
        adds: CapabilityId[];
        reason: string;
    };
    networkDefault: {
        adds: CapabilityId[];
        reason: string;
    };
    imports: {
        import: string;
        adds: CapabilityId[];
        reason: string;
    }[];
}
export interface CapabilityOverride {
    part: string;
    add?: CapabilityId[];
    remove?: CapabilityId[];
    reason: string;
}
export interface CapabilityData {
    manifestVersion: 1;
    capabilities: CapabilityInfo[];
    environments: EnvironmentInfo[];
    derivation: DerivationData;
    overrides: CapabilityOverride[];
}
export declare const capabilityData: CapabilityData;
/** A capability of a part and why. */
export interface CapabilityReason {
    capability: CapabilityId;
    /** Plain words, from the metadata rule or the reviewed override. */
    reason: string;
    source: 'metadata' | 'override';
}
/** What one part needs: from its ports, effects and import, then the reviewed override for it (if any). */
export declare function partCapabilityReasons(part: PartDescription): CapabilityReason[];
export declare const partCapabilities: (part: PartDescription) => CapabilityId[];
/** The loose shape a design is read through; an `AppDesign` fits it. Everything is optional: a design is data a person wrote. */
export type CapabilityDesign = object;
export interface RequiredCapability {
    capability: CapabilityId;
    /** What in the design asks for it, one line each. */
    because: string[];
}
export interface CapabilityReport {
    /** In vocabulary order. */
    capabilities: CapabilityId[];
    details: RequiredCapability[];
    /** The catalogue parts the design uses, by id. */
    parts: string[];
    /** Things the model cannot see into (hand-written code), so the answer may be incomplete. */
    unchecked: string[];
    /** What the design's exports need to run, apart from the app itself (owner decision 2026-12-16: exports are a separate step and never decide where the app runs). Empty when the design asks for none. */
    exportNeeds: RequiredCapability[];
}
/**
 * What a design needs, as the union of: the capabilities of the catalogue parts its sections use (which part each section uses is
 * written here, in `USES`, and a test checks every id exists), and a few facts only the design has (a secret setting, an approval
 * that runs a command, a folder it reads).
 */
export declare function requiredCapabilities(design: CapabilityDesign, catalogue: readonly PartDescription[]): CapabilityReport;
/**
 * Which catalogue parts a design section uses. Reviewed by hand because a design names few parts itself; the nodes test checks each id
 * is in the catalogue. Sections whose parts need nothing special still list them, so a change to a part reaches every design.
 */
export declare const USES: Record<string, string[]>;
/** What a decision's operation needs beyond its part: the part (approval_kinds) serves four operations and cannot say which. */
export declare const DECISION_NEEDS: Record<string, CapabilityId[]>;
export type EnvironmentVerdict = {
    environment: EnvironmentId;
    planned: boolean;
    status: 'runs';
    notes: string[];
} | {
    environment: EnvironmentId;
    planned: boolean;
    status: 'needs';
    missing: MissingCapability[];
};
export interface MissingCapability {
    capability: CapabilityId;
    /** `it reads your files` */
    because: string;
    /** Why this environment lacks it. */
    reason: string;
    /** For the Studio: `Cannot run here because it reads your files: A page cannot open a folder.` */
    message: string;
}
/** For each environment: it runs the project (with notes on what is limited), or it lacks these capabilities. */
export declare function environmentsFor(capabilities: readonly CapabilityId[]): Record<EnvironmentId, EnvironmentVerdict>;
/** One plain sentence for the shell, from the verdicts: where it runs, or what it needs and why. */
export declare function whereItRuns(verdicts: Record<EnvironmentId, EnvironmentVerdict>, report?: Pick<CapabilityReport, 'unchecked'>): string;
export {};
