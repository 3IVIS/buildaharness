// Words of a text, in any language: the platform's own segmenter, so scripts written without spaces work too.
// No word lists and no stemming: ranking weighs common words down by how often they occur.

const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' })

export function words(text: string): string[] {
  const out: string[] = []
  for (const part of segmenter.segment(text)) {
    if (part.isWordLike) out.push(part.segment.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase())
  }
  return out
}
