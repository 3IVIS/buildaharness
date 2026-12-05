// Recording what a repository search found for one claim: no result, a problem, or a verdict with the lines it rests on, which are kept as code
// sources attached to the claim. Over ports: the app stores the sources and the claim; the passage cut and the entry shape are decided here.

/** One piece of evidence the search found: a file and the 1-based lines it rests on. */
export interface SearchEvidence {
  file: string
  from: number
  to: number
}

/** What the batch search returned for one claim. */
export interface SearchResultLike {
  id: string
  verdict: string
  reason: string
  problem?: string
  searched: string[]
  evidence: SearchEvidence[]
}

export type SearchEntryOutcome = 'could_not_check' | 'no_source_found' | string

export interface SearchEntry {
  claimId: string
  quote: string
  outcome: string
  found: string[]
  reason?: string
}

export interface RecordSearchPorts {
  /** The text of a file of the searched repository (undefined when it is not there). */
  fileText(file: string): string | undefined
  /** The address a file is kept under as a source. */
  addressOf(file: string): string
  repoName: string
  /** The most characters of a passage that is kept. */
  maxPassageChars: number
  /** Notes in the claim that the search found nothing, and what was tried. */
  setLookup(claimId: string, outcome: 'no_results', tried: string[]): Promise<void>
  /** Keeps lines as a code source; resolves to its id. */
  addCodeSource(input: { address: string; passage: string; note: string }): Promise<string>
  /** Attaches the new source to the claim as proposed. */
  attachProposed(claimId: string, sourceId: string, file: string): Promise<void>
  /** Settles the claim with the verdict and the check that backs it; the app stores it with the fingerprints of the new sources. */
  settle(claimId: string, verdict: string, reason: string, addedSourceIds: string[]): Promise<void>
}

/** The lines kept for a piece of evidence: three before and two after, cut to the limit. */
export function evidencePassage(text: string | undefined, from: number, to: number, maxChars: number): string {
  const lines = (text ?? '').split('\n')
  return lines.slice(Math.max(0, from - 3), Math.min(lines.length, to + 2)).join('\n').slice(0, maxChars)
}

/** Records one claim's search result and returns its entry for the report. */
export async function recordSearchResult(r: SearchResultLike, quote: string, ports: RecordSearchPorts): Promise<SearchEntry> {
  const entry = (outcome: string, found: string[] = [], reason?: string): SearchEntry => ({ claimId: r.id, quote, outcome, found, reason })
  if (r.problem) {
    await ports.setLookup(r.id, 'no_results', r.searched)
    return entry('could_not_check', [], r.problem)
  }
  if (r.verdict === 'not_supported' || r.verdict === 'not_about_code') {
    await ports.setLookup(r.id, 'no_results', r.searched)
    return entry('no_source_found', [], r.verdict === 'not_about_code' ? `Not about this repository. ${r.reason}` : r.reason)
  }
  const found: string[] = []
  const added: string[] = []
  for (const e of r.evidence) {
    const passage = evidencePassage(ports.fileText(e.file), e.from, e.to, ports.maxPassageChars)
    const address = ports.addressOf(e.file)
    const sid = await ports.addCodeSource({ address, passage, note: `Found in ${ports.repoName} for this claim (lines ${e.from}-${e.to}).` })
    await ports.attachProposed(r.id, sid, e.file)
    added.push(sid)
    found.push(address)
  }
  await ports.settle(r.id, r.verdict, r.reason, added)
  return entry(r.verdict, found, r.reason)
}
