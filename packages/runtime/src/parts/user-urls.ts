// The addresses a person typed themselves. Where fetching goes through a service that signs what it may fetch, only these (and addresses the
// service itself returned from a search) may be turned into a fetch capability: the signing exists so the model cannot fetch an address it
// invented or lifted from untrusted page text, and granting every address it asks for would void it.

export const MAX_REMEMBERED_URLS = 500

export interface UserUrlRegistry {
  /** Records every http(s) address found in a message the person typed. */
  remember(text: string): void
  /** Whether this address (normalised) was typed by the person. */
  has(url: string): boolean
  clear(): void
}

// Where an address in running text ends: whitespace or one of < > " ' ` ) ]
const STOPS = new Set(['<', '>', '"', "'", '`', ')', ']'])
const isStop = (ch: string): boolean => STOPS.has(ch) || ch.trim() === ''
const TRAILING = new Set(['.', ',', ';', ':', '!', '?'])

/** Every http(s) address in a text, left to right, without the sentence punctuation that trails it. */
export function addressesIn(text: string): string[] {
  const lower = text.toLowerCase()
  const found: string[] = []
  let at = 0
  while (at < text.length) {
    const plain = lower.indexOf('http://', at)
    const secure = lower.indexOf('https://', at)
    const start = plain < 0 ? secure : secure < 0 ? plain : Math.min(plain, secure)
    if (start < 0) break
    let end = start + (start === secure ? 'https://'.length : 'http://'.length)
    const bodyStart = end
    while (end < text.length && !isStop(text[end]!)) end++
    if (end === bodyStart) { at = bodyStart; continue }
    let address = text.slice(start, end)
    while (address.length > 0 && TRAILING.has(address[address.length - 1]!)) address = address.slice(0, -1)
    found.push(address)
    at = end
  }
  return found
}

function normalize(raw: string): string | null {
  try {
    const u = new URL(raw)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : null
  } catch {
    return null
  }
}

/** A registry that keeps the newest `max` addresses (the oldest is dropped first). */
export function createUserUrlRegistry(max: number = MAX_REMEMBERED_URLS): UserUrlRegistry {
  const urls = new Set<string>()
  return {
    remember(text) {
      for (const match of addressesIn(text)) {
        const normalized = normalize(match)
        if (!normalized) continue
        if (urls.size >= max) urls.delete(urls.values().next().value as string)
        urls.add(normalized)
      }
    },
    has(url) {
      const normalized = normalize(url)
      return normalized !== null && urls.has(normalized)
    },
    clear() {
      urls.clear()
    },
  }
}
