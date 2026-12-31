import { describe, expect, it } from 'vitest'
import { readMailTask } from './mail-workbench'

describe('a typed request for a menu task', () => {
  it('names a task of the menu and, when a period was said, one the menu offers', () => {
    expect(readMailTask('filing', undefined)).toEqual({ name: 'filing' })
    expect(readMailTask('spam', 14)).toEqual({ name: 'spam', days: 30 })
    expect(readMailTask('catchup', 9999)).toEqual({ name: 'catchup', days: 365 })
  })
  it('is nothing for anything else', () => {
    expect(readMailTask('delete', 1)).toBeUndefined()
    expect(readMailTask('constructor', 1)).toBeUndefined()
    expect(readMailTask(undefined, 1)).toBeUndefined()
  })
})
