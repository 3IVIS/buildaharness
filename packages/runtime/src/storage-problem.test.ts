import { describe, expect, it } from 'vitest'
import { storageProblem, STORAGE_FULL_MESSAGE } from './storage-problem'
import { failureTextWith } from './parts/write-view'
import { jobEndLines } from './parts/write-job-wording'

const full = Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' })

describe('a save that fails because storage is full', () => {
  it('is said in plain words, whether it arrives as the error or as its message', () => {
    expect(storageProblem(full)).toBe(STORAGE_FULL_MESSAGE)
    expect(storageProblem('The quota has been exceeded.')).toBe(STORAGE_FULL_MESSAGE)
    expect(storageProblem(Object.assign(new Error('aborted'), { inner: { name: 'QuotaExceededError' } }))).toBe(STORAGE_FULL_MESSAGE)
    expect(storageProblem(new Error('The service said: quota has been exceeded (HTTP 429).'))).toBeUndefined()
    expect(storageProblem(new Error('something else'))).toBeUndefined()
  })
  it('gets no advice about the key or model, and names what did not finish', () => {
    expect(failureTextWith(() => 'Check your key.', 'The model call failed', full)).toBe(`The model call failed: ${STORAGE_FULL_MESSAGE}`)
    expect(jobEndLines({ status: 'failed', label: 'Creating', doneNote: '', saysDone: true, quiet: true, error: full }).lines).toEqual([`Creating did not finish: ${STORAGE_FULL_MESSAGE}`])
  })
})
