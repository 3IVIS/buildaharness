import { describe, expect, it } from 'vitest'
import { createMenus, menuItem } from './menu-adjustments'

type G = 'a' | 'b'
type K = 'setting' | 'revision'
const items = [menuItem<G, K>('Tone of voice', 'Warm | Dry', 'a', 'setting'), menuItem<G, K>('Intro, short', 'Shorten|Expand', 'b', 'revision')]
const menus = createMenus<G, K>(items, { aspect: (a, v, k) => `${k}:${a}=${v}`, free: (t, g) => `free(${g ?? '-'}):${t}` })

describe('menu adjustments', () => {
  it('makes ids and trims options', () => {
    expect(items[0]).toEqual({ id: 'tone-of-voice', label: 'Tone of voice', options: ['Warm', 'Dry'], group: 'a', kind: 'setting' })
    expect(menus.find('intro-short')?.group).toBe('b')
  })
  it('offers Aspect: option suggestions per group', () => {
    expect(menus.choices('a')).toEqual(['Tone of voice: Warm', 'Tone of voice: Dry'])
  })
  it('keeps the aspect of a suggestion or of an aspect with the writer\'s own value, and takes other words as the request', () => {
    expect(menus.fromText('a', ' tone of voice : Gentle ')).toBe('setting:Tone of voice=Gentle')
    expect(menus.fromText('a', 'Tone of voice:')).toBe('free(a):Tone of voice:')
    expect(menus.fromText(undefined, 'Tone of voice: Warm')).toBe('free(-):Tone of voice: Warm')
    expect(menus.instruction(' x ', ' y ', 'revision')).toBe('revision:x=y')
  })
})
