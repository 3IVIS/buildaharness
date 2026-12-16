import { Setting, SettingSources, SettingValue } from './contract';
/** What is wrong with a value for a setting, or undefined. */
export declare function settingProblem(setting: Setting, value: unknown): string | undefined;
/** The value of every declared setting. Throws on an unknown name, a bad value, or an owner not allowed to set it. */
export declare function resolveSettings(declared?: Record<string, Setting>, sources?: SettingSources): Record<string, SettingValue>;
