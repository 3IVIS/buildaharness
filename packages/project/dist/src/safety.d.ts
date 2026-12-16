import type { ProjectSettingsType } from './manifest.js';
export declare const SAFETY_LEVEL_IDS: readonly ["ask_first", "ask_big", "ask_risky"];
export type SafetyLevel = (typeof SAFETY_LEVEL_IDS)[number];
/** The level a new project has (owner decision 8, plan 5.4). */
export declare const DEFAULT_SAFETY_LEVEL: SafetyLevel;
export interface SafetyPreset {
    id: SafetyLevel;
    /** What the public sees: named by what happens. */
    label: string;
    /** One plain sentence for the public. */
    summary: string;
    /** The spending cap's default, in dollars. `at_most`: no higher than the design's own (and this when it has none). `fallback`: the design's own, and this when it has none. `at_least`: no lower than this. */
    spend: {
        rule: 'at_most' | 'fallback' | 'at_least';
        usd: number;
    };
    /** What happens to the switches that let a single change be applied without asking. `off`: switched off in the project's settings. `default`: as the design was made (a value a person set is removed). `on`: switched on in the project's settings, only where a person may switch them and everything they need is on already. */
    applyWithoutAsking: 'off' | 'default' | 'on';
    /** Seconds an approved message is held before it goes: at least this (a design's own longer delay stays). */
    mailSendDelaySecondsAtLeast: number;
    /** Most messages one request may change: at most this. `null`: as the design has it. */
    mailBulkCeilingAtMost: number | null;
    /** An explicit opt-in: never chosen for a person who did not pick it, and shown with `risks`. */
    optIn: boolean;
    /** What a person gives up, in plain words. Empty for the two safer levels. */
    risks: readonly string[];
}
export declare const SAFETY_LEVELS: Readonly<Record<SafetyLevel, SafetyPreset>>;
export declare function isSafetyLevel(value: unknown): value is SafetyLevel;
/** Plain-language text for a level, for the public: no jargon, no setting names. */
export declare function describeSafetyLevel(level: SafetyLevel): {
    label: string;
    summary: string;
    details: string[];
    optIn: boolean;
    risks: string[];
};
type Json = Record<string, unknown>;
export interface SafetyChange {
    /** Where in the design file, as a dotted path. */
    path: string;
    before: unknown;
    after: unknown;
    /** A plain sentence for the person. */
    text: string;
}
export interface SafetyPlan {
    design: Json;
    /** The project's settings (settings.json) with the level's switch values. Has no `features` when there are none. */
    settings: ProjectSettingsType;
    changes: SafetyChange[];
}
/**
 * The design with the level's defaults applied, and what changed. Never changes its argument. A design that has none of the places a
 * level moves (no model, no features that apply without asking, no mail) comes back unchanged. The two safer levels only ever move a
 * value toward safer; `ask_risky` is the one that may move toward fewer questions and a higher spending default.
 */
export declare function planSafetyLevel(design: unknown, level: SafetyLevel, settingsIn?: ProjectSettingsType | null): SafetyPlan;
/** The design with the level's defaults applied. Pure. See `planSafetyLevel` for what changed. */
export declare function applySafetyLevel(design: unknown, level: SafetyLevel): Json;
export {};
