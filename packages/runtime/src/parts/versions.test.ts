import { describe, expect, it } from 'vitest'
import { addSnapshot, diffForDisplay, diffLines, frozenCopy, inlineDiff, isLargeChange, relabelSnapshot, restoreApproved, restoreVersion, stageRestore, RESTORE_NEEDS_APPROVAL, type RetentionRule } from './versions'
import { resolveFeatures } from './features'

interface S { kind: 'published' | 'checkpoint'; label?: string; at: string; markdown: string }
const snap = (kind: S['kind'], n: number, label?: string): S => ({ kind, label, at: `t${n}`, markdown: `text ${n}` })
const rules = (cp: number, auto = 2): RetentionRule<S>[] => [
  { match: (s) => s.kind === 'checkpoint' && s.label !== 'Autosaved', max: cp },
  { match: (s) => s.kind === 'checkpoint' && s.label === 'Autosaved', max: auto },
]

describe('versions: retention', () => {
  it('keeps every unmatched snapshot and drops the oldest of each rule independently', () => {
    let list: S[] = []
    list = addSnapshot(list, snap('published', 0), rules(2))
    for (let i = 1; i <= 4; i++) list = addSnapshot(list, snap('checkpoint', i, `c${i}`), rules(2))
    for (let i = 5; i <= 7; i++) list = addSnapshot(list, snap('checkpoint', i, 'Autosaved'), rules(2))
    expect(list.map((s) => s.at)).toEqual(['t0', 't3', 't4', 't6', 't7'])
  })
  it('a maximum of 0 drops them all', () => {
    expect(addSnapshot([snap('checkpoint', 1, 'a')], snap('checkpoint', 2, 'b'), rules(0))).toEqual([])
  })
})

describe('versions: restore', () => {
  it('saves the present state first, builds the working state from the old one, and rewrites no history', () => {
    const list = [snap('published', 1), snap('checkpoint', 2, 'x')]
    const present = snap('checkpoint', 9, 'Before restoring an earlier version')
    const r = restoreVersion(list, 0, { present, rules: rules(5), restore: (s, p) => ({ text: s.markdown, saved: p.label }) })
    expect(r).toMatchObject({ ok: true, working: { text: 'text 1', saved: 'Before restoring an earlier version' } })
    expect(r.ok && r.list.map((s) => s.at)).toEqual(['t1', 't2', 't9'])
    expect(list).toHaveLength(2)
  })
  it('an unknown index is a result, not a throw', () => {
    expect(restoreVersion([], 3, { present: snap('checkpoint', 1), rules: [], restore: () => 0 })).toEqual({ ok: false, reason: 'No version 3.' })
  })
  it('relabel changes only the label; empty removes it', () => {
    const list = [snap('checkpoint', 1, 'a'), snap('checkpoint', 2, 'b')]
    const r = relabelSnapshot(list, 1, '  new ')
    expect(r.ok && r.list.map((s) => s.label)).toEqual(['a', 'new'])
    const e = relabelSnapshot(list, 0, ' ')
    expect(e.ok && e.list[0].label).toBeUndefined()
    expect(relabelSnapshot(list, 5, 'x')).toEqual({ ok: false, reason: 'No version 5.' })
  })
  it('frozenCopy is deep and cannot be changed by later edits', () => {
    const a = { x: { y: [1] } }
    const c = frozenCopy(a)
    a.x.y.push(2)
    expect(c.x.y).toEqual([1])
    expect(() => { (c.x.y as number[]).push(3) }).toThrow()
  })
})

describe('versions: approval of a restore', () => {
  it('the feature is off by default', () => {
    expect(resolveFeatures([RESTORE_NEEDS_APPROVAL], {})[0]).toMatchObject({ id: 'restoreNeedsApproval', value: false })
  })
  it('a fingerprint is bound to the version and to the text it replaces', async () => {
    const list = [snap('published', 1), snap('checkpoint', 2, 'x')]
    const s = await stageRestore(list, 1, 'now')
    expect(s.ok).toBe(true)
    const fp = s.ok ? s.staged.fingerprint : ''
    expect(await restoreApproved(list, 1, 'now', fp)).toBe(true)
    expect(await restoreApproved(list, 0, 'now', fp)).toBe(false)
    expect(await restoreApproved(list, 1, 'changed since', fp)).toBe(false)
    expect(await restoreApproved(list, 1, 'now', undefined)).toBe(false)
    expect(await stageRestore(list, 7, 'now')).toEqual({ ok: false, reason: 'No version 7.' })
  })
})

describe('versions: diffs', () => {
  it('line diff, large change test and inline diff', () => {
    expect(diffLines('a\nb', 'a\nc').map((l) => l.type)).toEqual(['same', 'del', 'add'])
    expect(isLargeChange('a\nb\nc\nd\ne', 'v\nw\nx\ny\nz')).toBe(true)
    expect(isLargeChange('a\nb\nc\nd\ne', 'a\nb\nc\nd\nf')).toBe(false)
    expect(inlineDiff('the cat sat', 'the dog sat')?.some((p) => p.type === 'add')).toBe(true)
    expect(diffForDisplay(diffLines('the cat sat on the mat', 'the dog sat on the mat'))[0].type).toBe('change')
  })
})
