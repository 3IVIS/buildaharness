export type MemoryErrorCode = 'NotFound' | 'NotSupported' | 'VersionConflict' | 'Blocked' | 'Forbidden' | 'Invalid'

export class MemoryError extends Error {
  constructor(
    readonly code: MemoryErrorCode,
    message: string,
  ) {
    super(message)
    this.name = 'MemoryError'
  }
}
