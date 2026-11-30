import type { Prompt } from './contract'

export const slotMarker = (slot: string): string => `{{${slot}}}`

/**
 * Puts each fragment where its slot is marked and removes the markers of empty slots, so that with no fragments the
 * text is the prompt's own, byte for byte. Fragment text is not searched for further markers.
 */
export function renderPrompt(prompt: Prompt, fragments: Record<string, string> = {}): string {
  let out = ''
  let rest = prompt.text
  for (;;) {
    let next: { at: number; slot: string } | undefined
    for (const slot of prompt.slots) {
      const at = rest.indexOf(slotMarker(slot))
      if (at >= 0 && (!next || at < next.at)) next = { at, slot }
    }
    if (!next) return out + rest
    out += rest.slice(0, next.at) + (fragments[next.slot] ?? '')
    rest = rest.slice(next.at + slotMarker(next.slot).length)
  }
}
