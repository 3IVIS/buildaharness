export declare const REDACTED = "[redacted]";
/** The tag recalled memory is wrapped in, so that it is not stored again as something said. */
export declare const MEMORY_BLOCK_TAG = "memory_notes";
export type Redact = (text: string) => string;
/** Text as it may be stored. Empty when nothing is left. */
export declare function screenText(text: string, extra?: Redact): string;
/** Every string inside a value, screened. Used for the arguments of an action. */
export declare function screenValue(value: unknown, extra?: Redact): unknown;
