// Reading a JSON object while it is still being written (a streamed model reply). Pure.

/**
 * The text of the string value of `key` in a JSON object that is still being written, as far as it has arrived: escapes are decoded, an escape cut
 * in half at the end is left out, and the value is `undefined` until its opening quote has been written. Used to show a draft as it is typed.
 */
export function partialJsonString(json: string, key: string): string | undefined {
  const at = json.indexOf(`"${key}"`)
  if (at < 0) return undefined
  let start = at + key.length + 2
  const skip = (): void => { while (start < json.length && ' \n\r\t'.includes(json[start])) start++ }
  skip()
  if (json[start] !== ':') return undefined
  start++
  skip()
  if (json[start] !== '"') return undefined
  start++
  const ESC: Record<string, string> = { n: '\n', t: '\t', r: '\r', b: '\b', f: '\f', '"': '"', '\\': '\\', '/': '/' }
  let out = ''
  for (let i = start; i < json.length; i++) {
    const c = json[i]
    if (c === '"') break
    if (c !== '\\') { out += c; continue }
    const n = json[i + 1]
    if (n === undefined) break
    if (n === 'u') {
      const hex = json.slice(i + 2, i + 6)
      const code = parseInt(hex, 16)
      if (hex.length < 4 || Number.isNaN(code) || hex.includes('+') || hex.includes('-') || hex.includes(' ')) break
      out += String.fromCharCode(code)
      i += 5
    } else { out += ESC[n] ?? n; i++ }
  }
  return out
}
