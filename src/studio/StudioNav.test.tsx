import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { StudioNav, StudioShell, viewOfHash } from './StudioNav'
import { studioOnly } from './mode'
import { StartView } from './StartView'
import { ImportSurface } from './ImportSurface'

afterEach(() => { cleanup(); vi.unstubAllEnvs() })

describe('the view navigation', () => {
  it('reads the view from the hash, and an empty address is the canvas only where there is a canvas', () => {
    expect(viewOfHash('#run')).toBe('run')
    expect(viewOfHash('#run/doc-triage')).toBe('run')
    expect(viewOfHash('#design')).toBe('design')
    expect(viewOfHash('#compare')).toBe('compare')
    expect(viewOfHash('#import')).toBe('import')
    expect(viewOfHash('#start')).toBe('start')
    expect(viewOfHash('', false)).toBe('canvas')
    expect(viewOfHash('', true)).toBe('start')
    expect(viewOfHash('#nonsense', true)).toBe('start')
  })

  it('names the tasks, marks the current one, and keeps the canvas as a link in the normal build', () => {
    render(<StudioNav current="design" />)
    expect(screen.getByRole('link', { name: 'Design' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Build' }).getAttribute('href')).toBe('#build')
    expect(screen.getByRole('link', { name: 'Import' }).getAttribute('href')).toBe('#import')
    expect(screen.getByRole('link', { name: 'Ready-made apps' }).getAttribute('href')).toBe('#run')
    expect(screen.getByRole('link', { name: 'buildaharness' }).getAttribute('href')).toBe('#start')
    expect(screen.getByRole('link', { name: 'Flow canvas' }).getAttribute('aria-current')).toBeNull()
  })

  it('marks the task a sub-view belongs to', () => {
    render(<StudioNav current="compare" />)
    expect(screen.getByRole('link', { name: 'Design' }).getAttribute('aria-current')).toBe('page')
    cleanup()
    render(<StudioNav current="audit" />)
    expect(screen.getByRole('link', { name: 'Import' }).getAttribute('aria-current')).toBe('page')
  })

  it('has no flow canvas link in the Studio-only build', () => {
    vi.stubEnv('VITE_STUDIO_ONLY', '1')
    expect(studioOnly()).toBe(true)
    expect(studioOnly('1')).toBe(true)
    render(<StudioNav current="start" />)
    expect(screen.queryByRole('link', { name: 'Flow canvas' })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Canvas' })).toBeNull()
    expect(studioOnly(undefined)).toBe(true)
    expect(studioOnly('0')).toBe(false)
  })

  it('wraps a view in the Studio theme scope', () => {
    const { container } = render(<StudioShell current="run"><p>hello</p></StudioShell>)
    expect(container.querySelector('.studio .studio-main')?.textContent).toBe('hello')
  })
})

describe('the start screen and the Import page', () => {
  it('offers the three tasks in plain words, each with one button', () => {
    render(<StartView />)
    expect(screen.getByRole('heading', { name: 'What do you want to do?' })).toBeTruthy()
    for (const [name, hash] of [['Build', '#build'], ['Design', '#design'], ['Import', '#import']] as const) {
      expect(screen.getByRole('heading', { name })).toBeTruthy()
      expect(screen.getByRole('link', { name: new RegExp(`^${name}:`) }).getAttribute('href')).toBe(hash)
    }
  })

  it('says what Import does, gives a policy to start from, and links the audit reader', () => {
    render(<ImportSurface />)
    expect(screen.getByRole('heading', { name: 'Put limits in front of an agent you already use' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open an audit file' }).getAttribute('href')).toBe('#audit')
    expect(screen.getByLabelText('Example policy').textContent).toContain('"capUsd": 2')
  })
})
