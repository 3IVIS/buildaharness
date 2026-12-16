// project.json and settings.json: their closed schemas, and the versioned format with its migration registry. Pure: no node:* and
// no DOM imports.
import { defineFormat, type Format } from '@buildaharness/runtime'
import { z } from 'zod'
import { SAFETY_LEVEL_IDS } from './safety.js'
import type { ProjectFiles } from './paths.js'

export const PROJECT_FORMAT_NAME = 'bah-project'
/** The version this package writes. */
export const CURRENT_FORMAT_VERSION = 1

export const ENVIRONMENTS = ['browser', 'local', 'remote'] as const
export type Environment = (typeof ENVIRONMENTS)[number]

export const ProjectManifest = z
  .object({
    format: z.literal(PROJECT_FORMAT_NAME).describe('Always "bah-project": tells a project from any other JSON file.'),
    formatVersion: z.number().int().min(1).describe('The version of this file format. A newer one than the reader knows is refused, an older one is upgraded.'),
    id: z
      .string()
      .regex(/^[a-z][a-z0-9-]{0,62}$/)
      .describe('A short name for the project: lower-case letters, digits and dashes.'),
    name: z.string().min(1).max(100).describe('The name a person sees.'),
    description: z.string().max(1000).optional(),
    audience: z.enum(['public', 'developer']).describe('Which way the project is shown: plain words (public) or with the real names and values (developer). The content is the same.'),
    environments: z.array(z.enum(ENVIRONMENTS)).min(1).max(3).describe('Where the project is meant to run. The files are the same in each.'),
    safetyLevel: z.enum(SAFETY_LEVEL_IDS).describe('The safety level the project was set to: ask_first, ask_big (default) or ask_risky.'),
    design: z
      .string()
      .regex(/^design\/[A-Za-z0-9][A-Za-z0-9_-]*\.app\.json$/)
      .describe('The root of the project: its design file.'),
  })
  .strict()
export type ProjectManifestType = z.infer<typeof ProjectManifest>

/**
 * settings.json: values a person may share. Closed: a key that is not here is refused, so nothing hides in it. Model KEYS have no place
 * (the model's name does). `values` are the design's own settings, checked against the design (never a secret one).
 */
export const ProjectSettings = z
  .object({
    features: z.record(z.string().min(1).max(100), z.union([z.boolean(), z.string().max(200), z.number()])).optional().describe('Feature values, by feature id.'),
    limits: z.object({ spendCapUsd: z.number().positive().max(10000).optional() }).strict().optional().describe('Limits a person set. The spending cap is in dollars.'),
    model: z
      .object({ backend: z.string().min(1).max(60).optional(), name: z.string().min(1).max(120).optional() })
      .strict()
      .optional()
      .describe('Which provider and which model by NAME. Never a key.'),
    values: z
      .record(z.string().min(1).max(100), z.union([z.string().max(2000), z.number(), z.boolean(), z.array(z.string().max(500)).max(200)]))
      .optional()
      .describe("Values for the design's own settings, by setting name. A setting the design marks secret is refused."),
  })
  .strict()
export type ProjectSettingsType = z.infer<typeof ProjectSettings>

/** One step of the migration registry: the whole project of version `from`, as the files of version `from + 1`. */
export type ProjectStep = (files: ProjectFiles) => ProjectFiles

export interface ProjectFormatDefinition {
  current: number
  /** `steps[n]` upgrades the files of a version-n project to version n+1. It must not set the version: the registry does. */
  steps: Record<number, ProjectStep>
}

/** The registry this package ships. Version 1 is the first: there is nothing to upgrade from yet. */
export const PROJECT_FORMAT: ProjectFormatDefinition = { current: CURRENT_FORMAT_VERSION, steps: {} }

/** The versioned manifest format: the version check and the refusal of a newer one come from the shared versioned-format part. Run after `migrateProject`, so it only ever sees the current version. */
export function manifestFormat(): Format<ProjectManifestType> {
  return defineFormat<ProjectManifestType>({
    name: 'project file (project.json)',
    current: CURRENT_FORMAT_VERSION,
    schema: ProjectManifest,
    keepUnknown: false,
    messages: {
      noVersion: 'project.json has no format version, so it is not a project this app can open.',
      newer: (found, current) => `This project was made by a newer version of Build A Harness (project format ${found}; this one reads up to ${current}). Update to open it.`,
      missingStep: (from) => `This project is format ${from}, and this version of Build A Harness has no way to upgrade it.`,
    },
  })
}
