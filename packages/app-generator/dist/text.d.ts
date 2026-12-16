/** A TypeScript string literal in single quotes. The one way design text enters generated code. */
export declare function str(text: string): string;
/** `needs_action`, `plan-move`, `needsAction` -> ['needs', 'action']. */
export declare function words(name: string): string[];
export declare const camel: (name: string) => string;
export declare const pascal: (name: string) => string;
export declare const kebab: (name: string) => string;
export declare const upperSnake: (name: string) => string;
export declare const sentence: (name: string) => string;
/** Words that cannot be a variable or a function name in generated code. */
export declare const RESERVED: Set<string>;
/** `a.b` or `a['b']`. */
export declare const member: (object: string, key: string) => string;
/** A property name in an object literal or interface. */
export declare const prop: (key: string) => string;
/** Breaks a long instruction into one line per sentence, joined with `+`, so it can be read and reviewed in a diff. */
export declare function longString(text: string, indent: string): string;
/** A comment line's worth of design text: no line breaks and no way out of the comment. */
export declare const oneLine: (text: string) => string;
/** A name made of the letters and digits of `text`, safe as a variable in generated code. */
export declare function identOf(text: string): string;
export interface ImportCandidate {
    module: string;
    name: string;
    type?: boolean;
}
/** The imports of a file: each candidate that its code (comments left out) really uses, and no other. */
export declare function importsUsed(code: string, candidates: readonly ImportCandidate[]): Imports;
/** Imports collected while a file is written, printed in a fixed order. */
export declare class Imports {
    private readonly modules;
    add(module: string, ...names: string[]): this;
    type(module: string, ...names: string[]): this;
    private entry;
    /** Packages first (alphabetical), then relative paths (alphabetical). */
    render(): string;
}
/** Collects lines with indentation. */
export declare class Lines {
    private readonly lines;
    private level;
    push(...text: string[]): this;
    blank(): this;
    indent(): this;
    dedent(): this;
    /** `open`, the lines `body` adds one level deeper, `close`. */
    block(open: string, body: () => void, close?: string): this;
    toString(): string;
}
