import type { Narrow } from './store.js';
import type { TimelineEntry } from './types.js';
export declare function at(entry: TimelineEntry): string;
/** The words of an entry that can be searched. */
export declare function searchable(entry: TimelineEntry): string;
export declare function cosine(a: ArrayLike<number>, b: ArrayLike<number>): number;
export declare function fits(e: TimelineEntry, q: Narrow): boolean;
/** BM25 of each document against the query words; 0 where none occurs. */
export declare function bm25(documents: readonly (readonly string[])[], query: readonly string[]): number[];
