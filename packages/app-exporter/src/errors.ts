// A design cannot be exported. Carries every problem found, each with its place in the design (or `--only`, or the flow that failed to compile).
export interface Issue {
  path: string
  message: string
}

export class ExportError extends Error {
  readonly issues: readonly Issue[]
  constructor(headline: string, issues: readonly Issue[]) {
    super(`${headline}\n${issues.map((i) => `  ${i.path}: ${i.message}`).join('\n')}`)
    this.name = 'ExportError'
    this.issues = issues
  }
}
