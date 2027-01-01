export type MemoryErrorCode = 'NotFound' | 'NotSupported' | 'VersionConflict' | 'Blocked' | 'Forbidden' | 'Invalid';
export declare class MemoryError extends Error {
    readonly code: MemoryErrorCode;
    constructor(code: MemoryErrorCode, message: string);
}
