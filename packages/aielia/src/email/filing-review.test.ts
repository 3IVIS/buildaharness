import { describe, expect, it } from 'vitest'
import { existingDest, initialChoices, movePlan, newDest, plannedCount, reviewGroups, setMany, setThread } from '../mail-contract.js'
import type { FilingView } from './filing-suggestions.js'

const row = (id: string) => ({ threadId: id, subject: `S ${id}`, sender: 'a@b.c', reason: 'r' })
const view: FilingView = {
  windowDays: 30, threads: 10, informative: 6, needAction: 4, undecided: 1, failedCalls: 0,
  destinations: [{ id: 'fin', name: 'Finance' }, { id: 'shop', name: 'Eshops' }],
  groups: [
    { folder: 'Eshops', folderId: 'shop', isNew: false, rows: [row('a'), row('b'), row('c')] },
    { folder: 'Finance', folderId: 'fin', isNew: false, rows: [row('d')] },
    { folder: 'Travel', isNew: true, rows: [row('e')] },
  ],
  undecidedRows: [row('f')],
}

describe('filing review', () => {
  it('starts with existing-folder suggestions ticked, new-folder and undecided ones not', () => {
    const c = initialChoices(view)
    expect(['a', 'b', 'c', 'd'].every((t) => c[t]!.on)).toBe(true)
    expect(c.e).toEqual({ on: false, dest: newDest('Travel') })
    expect(c.f).toEqual({ on: false, dest: '' })
  })
  it('unticking excludes a thread from the plan, and the plan counts what stays', () => {
    let c = initialChoices(view)
    c = setThread(c, 'b', { on: false })
    const p = movePlan(view, c)
    expect(p.moves).toEqual([{ folderId: 'shop', folder: 'Eshops', threadIds: ['a', 'c'] }, { folderId: 'fin', folder: 'Finance', threadIds: ['d'] }])
    expect(plannedCount(p)).toBe(3)
    expect(p.staying).toBe(3)
    expect(p.total).toBe(6)
  })
  it('a whole group can be unticked and ticked again', () => {
    let c = setMany(initialChoices(view), ['a', 'b', 'c'], false)
    expect(movePlan(view, c).moves.map((m) => m.folderId)).toEqual(['fin'])
    c = setMany(c, ['a', 'b', 'c'], true)
    expect(plannedCount(movePlan(view, c))).toBe(4)
  })
  it('choosing another existing folder for a thread moves it to that group and ticks one that had none', () => {
    let c = initialChoices(view)
    c = setThread(c, 'a', { dest: existingDest('fin') })
    expect(c.a).toEqual({ on: true, dest: 'f:fin' })
    c = setThread(c, 'f', { dest: existingDest('shop') })
    expect(c.f).toEqual({ on: true, dest: 'f:shop' })
    const g = reviewGroups(view, c)
    expect(g.find((x) => x.dest === 'f:fin')!.rows.map((r) => r.threadId).sort()).toEqual(['a', 'd'])
  })
  it('choosing the inbox keeps a thread where it is; a suggested new folder cannot be planned as a move', () => {
    let c = setThread(initialChoices(view), 'c', { dest: '' })
    expect(c.c.on).toBe(false)
    c = setThread(c, 'e', { on: true })
    const p = movePlan(view, c)
    expect(p.moves.flatMap((m) => m.threadIds)).not.toContain('e')
    expect(p.needsFolder).toEqual([{ name: 'Travel', threadIds: ['e'] }])
  })
  it('an unknown thread id changes nothing', () => {
    const c = initialChoices(view)
    expect(setThread(c, 'zzz', { on: true })).toBe(c)
  })
})
