import { describe, expect, it } from 'vitest'
import { applyKey, clearDraft, emptyInputEditor, insertText, pasteText, type InputEditorState } from './input-editor'

const type = (state: InputEditorState, text: string): InputEditorState => insertText(state, text)

describe('input editor', () => {
  it('inserts at the cursor and moves it', () => {
    let s = type(emptyInputEditor(), 'helo')
    s = applyKey(s, '', { leftArrow: true }, 40, false).state
    s = applyKey(s, 'l', {}, 40, false).state
    expect(s).toMatchObject({ value: 'hello', cursor: 4 })
  })

  it('normalises pasted line ends', () => {
    expect(pasteText(emptyInputEditor(), 'a\r\nb\rc').value).toBe('a\nb\nc')
  })

  it('backspace and delete stop at the ends', () => {
    expect(applyKey(emptyInputEditor(), '', { backspace: true }, 40, false).state.value).toBe('')
    const s = { ...emptyInputEditor(), value: 'ab', cursor: 2 }
    expect(applyKey(s, '', { delete: true }, 40, false).state.value).toBe('ab')
    expect(applyKey(s, '', { backspace: true }, 40, false).state).toMatchObject({ value: 'a', cursor: 1 })
  })

  it('a backslash before Enter becomes a newline and sends nothing', () => {
    const step = applyKey({ ...emptyInputEditor(), value: 'a\\', cursor: 2 }, '', { return: true }, 40, false)
    expect(step.state.value).toBe('a\n')
    expect(step.submit).toBeUndefined()
  })

  it('Enter sends a chat line into history, and a prompt answer without it', () => {
    const chat = applyKey(type(emptyInputEditor(), 'hi'), '', { return: true }, 40, false)
    expect(chat.submit).toEqual({ kind: 'chat', line: 'hi' })
    expect(chat.state).toMatchObject({ value: '', cursor: 0, history: ['hi'] })
    const prompt = applyKey(type(emptyInputEditor(), 'y'), '', { return: true }, 40, true)
    expect(prompt.submit).toEqual({ kind: 'prompt', line: 'y' })
    expect(prompt.state.history).toEqual([])
    expect(applyKey(emptyInputEditor(), '', { return: true }, 40, false).submit).toBeUndefined()
  })

  it('Up recalls history from the first row and Down returns to the draft', () => {
    let s: InputEditorState = { ...emptyInputEditor(), history: ['one', 'two'], value: 'draft', cursor: 5 }
    s = applyKey(s, '', { upArrow: true }, 40, false).state
    expect(s).toMatchObject({ value: 'two', historyIndex: 1, pendingDraft: 'draft' })
    s = applyKey(s, '', { upArrow: true }, 40, false).state
    expect(s.value).toBe('one')
    s = applyKey(s, '', { downArrow: true }, 40, false).state
    s = applyKey(s, '', { downArrow: true }, 40, false).state
    expect(s).toMatchObject({ value: 'draft', historyIndex: null })
  })

  it('moves between wrapped rows before touching history, and never recalls while a question is asked', () => {
    const wrapped = { ...emptyInputEditor(), history: ['old'], value: 'abcdefgh', cursor: 8 }
    expect(applyKey(wrapped, '', { upArrow: true }, 4, false).state).toMatchObject({ value: 'abcdefgh', historyIndex: null })
    expect(applyKey({ ...emptyInputEditor(), history: ['old'] }, '', { upArrow: true }, 40, true).state.value).toBe('')
  })

  it('ignores control keys and clears only the draft', () => {
    const s = { ...emptyInputEditor(), history: ['x'], value: 'abc', cursor: 3 }
    expect(applyKey(s, 'q', { ctrl: true }, 40, false).state).toBe(s)
    expect(clearDraft(s)).toMatchObject({ value: '', cursor: 0, history: ['x'] })
  })
})
