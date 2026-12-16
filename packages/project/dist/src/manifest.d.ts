import { type Format } from '@buildaharness/runtime';
import { z } from 'zod';
import type { ProjectFiles } from './paths.js';
export declare const PROJECT_FORMAT_NAME = "bah-project";
/** The version this package writes. */
export declare const CURRENT_FORMAT_VERSION = 1;
export declare const ENVIRONMENTS: readonly ["browser", "local", "remote"];
export type Environment = (typeof ENVIRONMENTS)[number];
export declare const ProjectManifest: z.ZodObject<{
    format: z.ZodLiteral<"bah-project">;
    formatVersion: z.ZodNumber;
    id: z.ZodString;
    name: z.ZodString;
    description: z.ZodOptional<z.ZodString>;
    audience: z.ZodEnum<["public", "developer"]>;
    environments: z.ZodArray<z.ZodEnum<["browser", "local", "remote"]>, "many">;
    safetyLevel: z.ZodEnum<["ask_first", "ask_big", "ask_risky"]>;
    design: z.ZodString;
}, "strict", z.ZodTypeAny, {
    name: string;
    id: string;
    design: string;
    format: "bah-project";
    formatVersion: number;
    audience: "public" | "developer";
    environments: ("browser" | "local" | "remote")[];
    safetyLevel: "ask_first" | "ask_big" | "ask_risky";
    description?: string | undefined;
}, {
    name: string;
    id: string;
    design: string;
    format: "bah-project";
    formatVersion: number;
    audience: "public" | "developer";
    environments: ("browser" | "local" | "remote")[];
    safetyLevel: "ask_first" | "ask_big" | "ask_risky";
    description?: string | undefined;
}>;
export type ProjectManifestType = z.infer<typeof ProjectManifest>;
/**
 * settings.json: values a person may share. Closed: a key that is not here is refused, so nothing hides in it. Model KEYS have no place
 * (the model's name does). `values` are the design's own settings, checked against the design (never a secret one).
 */
export declare const ProjectSettings: z.ZodObject<{
    features: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnion<[z.ZodBoolean, z.ZodString, z.ZodNumber]>>>;
    limits: z.ZodOptional<z.ZodObject<{
        spendCapUsd: z.ZodOptional<z.ZodNumber>;
    }, "strict", z.ZodTypeAny, {
        spendCapUsd?: number | undefined;
    }, {
        spendCapUsd?: number | undefined;
    }>>;
    model: z.ZodOptional<z.ZodObject<{
        backend: z.ZodOptional<z.ZodString>;
        name: z.ZodOptional<z.ZodString>;
    }, "strict", z.ZodTypeAny, {
        backend?: string | undefined;
        name?: string | undefined;
    }, {
        backend?: string | undefined;
        name?: string | undefined;
    }>>;
    values: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodUnion<[z.ZodString, z.ZodNumber, z.ZodBoolean, z.ZodArray<z.ZodString, "many">]>>>;
}, "strict", z.ZodTypeAny, {
    values?: Record<string, string | number | boolean | string[]> | undefined;
    features?: Record<string, string | number | boolean> | undefined;
    limits?: {
        spendCapUsd?: number | undefined;
    } | undefined;
    model?: {
        backend?: string | undefined;
        name?: string | undefined;
    } | undefined;
}, {
    values?: Record<string, string | number | boolean | string[]> | undefined;
    features?: Record<string, string | number | boolean> | undefined;
    limits?: {
        spendCapUsd?: number | undefined;
    } | undefined;
    model?: {
        backend?: string | undefined;
        name?: string | undefined;
    } | undefined;
}>;
export type ProjectSettingsType = z.infer<typeof ProjectSettings>;
/** One step of the migration registry: the whole project of version `from`, as the files of version `from + 1`. */
export type ProjectStep = (files: ProjectFiles) => ProjectFiles;
export interface ProjectFormatDefinition {
    current: number;
    /** `steps[n]` upgrades the files of a version-n project to version n+1. It must not set the version: the registry does. */
    steps: Record<number, ProjectStep>;
}
/** The registry this package ships. Version 1 is the first: there is nothing to upgrade from yet. */
export declare const PROJECT_FORMAT: ProjectFormatDefinition;
/** The versioned manifest format: the version check and the refusal of a newer one come from the shared versioned-format part. Run after `migrateProject`, so it only ever sees the current version. */
export declare function manifestFormat(): Format<ProjectManifestType>;
