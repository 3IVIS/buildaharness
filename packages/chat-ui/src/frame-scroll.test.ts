import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

// jsdom lays nothing out (e2e/frame.spec.ts measures it in a browser); this holds the two causes of the frame scrolling away.
describe('the chat\'s message list', () => {
  it('contains what is placed out of the flow inside it', () => {
    expect(readFileSync(resolve(__dirname, 'index.css'), 'utf8')).toMatch(/\.app__chat \.write__chat \{[^}]*position: relative;/)
  })

  it('is the only thing scrolled to the newest message', () => {
    expect(readFileSync(resolve(__dirname, 'App.tsx'), 'utf8')).not.toMatch(/\.scrollIntoView/)
  })
})
