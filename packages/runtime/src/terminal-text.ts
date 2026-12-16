// What may reach a terminal. Escapes are written as \u sequences so this file holds none of the characters it removes.

// Complete escape sequences first (so no stray "[31m" is left behind), then any remaining control character
// except \n and \t, the C1 range (8-bit CSI/OSC introducers) and bidi override characters.
const ESCAPE_SEQUENCE = /\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?|\u001b\[[0-?]*[ -/]*[@-~]|\u001b[@-Z\\-_]|\u001b/g
const UNSAFE_CHARS = /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g

/**
 * Text that came from the model, a tool result, a file or a web page must not reach the terminal raw: an
 * embedded escape sequence can clear the screen, rewrite earlier lines (hiding what an approval prompt is
 * really asking), set the window title or write the clipboard (OSC 52). Newlines and tabs survive; everything
 * that could drive the terminal is removed. Plain text is returned unchanged.
 */
export function stripTerminalControls(text: string): string {
  return text.replace(ESCAPE_SEQUENCE, '').replace(UNSAFE_CHARS, '')
}

/** Untrusted text as one line: filtered, and newlines and tabs become spaces so it cannot start a line of its own. */
export function oneLine(text: string): string {
  return stripTerminalControls(text).replace(/[\n\t\u2028\u2029]+/g, ' ')
}

/** Untrusted text as a block: filtered, and every line prefixed so none can pass for the program's own. */
export function indentBlock(text: string, prefix = '  | '): string {
  return stripTerminalControls(text).split(/\n|\u2028|\u2029/).map((line) => `${prefix}${line}`).join('\n')
}
