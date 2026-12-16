import { PartDescription, PartsManifest } from './types';
export type * from './types';
/** Ordered by id. */
export declare const parts: PartDescription[];
export declare const buildPartsManifest: () => PartsManifest;
