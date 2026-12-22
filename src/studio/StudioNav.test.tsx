import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { StudioNav, StudioShell, viewOfHash } from './StudioNav'
import { studioOnly } from './mode'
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
    expect(viewOfHash('', false)).toBe('workspace')
    expect(viewOfHash('#canvas')).toBe('canvas')
    expect(viewOfHash('', true)).toBe('start')
    expect(viewOfHash('#nonsense', true)).toBe('start')
  })

  it('names the tasks, marks the current one, and keeps the full canvas app as a link in the normal build', () => {
    render(<StudioNav current="design" />)
    expect(screen.getByRole('link', { name: 'Design' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Build' }).getAttribute('href')).toBe('#build')
    expect(screen.getByRole('link', { name: 'Import' }).getAttribute('href')).toBe('#import')
    expect(screen.getByRole('link', { name: 'Ready-made apps' }).getAttribute('href')).toBe('#run')
    expect(screen.getByRole('link', { name: 'buildaharness' }).getAttribute('href')).toBe('#start')
    expect(screen.getByRole('link', { name: 'Full canvas app' }).getAttribute('aria-current')).toBeNull()
  })

  it('marks the task a sub-view belongs to', () => {
    render(<StudioNav current="compare" />)
    expect(screen.getByRole('link', { name: 'Design' }).getAttribute('aria-current')).toBe('page')
    cleanup()
    render(<StudioNav current="audit" />)
    expect(screen.getByRole('link', { name: 'Import' }).getAttribute('aria-current')).toBe('page')
  })

  it('shows Design form, Canvas and Compare under Design', () => {
    render(<StudioShell current="canvas"><p>x</p></StudioShell>)
    const sub = screen.getByRole('navigation', { name: 'Design' })
    expect(sub.querySelector('a[href="#canvas"]')?.getAttribute('aria-current')).toBe('page')
    expect(sub.querySelector('a[href="#design"]')?.textContent).toBe('Design form')
    expect(sub.querySelector('a[href="#compare"]')?.textContent).toBe('Compare')
    cleanup()
    render(<StudioShell current="run"><p>x</p></StudioShell>)
    expect(screen.queryByRole('navigation', { name: 'Design' })).toBeNull()
  })

  it('shows the Design form, Canvas and Compare tabs on the first page too, so the canvas is one click away', () => {
    render(<StudioShell current="start"><p>x</p></StudioShell>)
    const sub = screen.getByRole('navigation', { name: 'Design' })
    expect(sub.querySelector('a[href="#canvas"]')?.textContent).toBe('Canvas')
    expect(sub.querySelector('a[href="#design"]')?.textContent).toBe('Design form')
    expect(sub.querySelector('a[href="#compare"]')?.textContent).toBe('Compare')
    expect(sub.querySelector('[aria-current="page"]')).toBeNull()
  })

  it('has no old workspace link in the Studio-only build', () => {
    vi.stubEnv('VITE_STUDIO_ONLY', '1')
    expect(studioOnly()).toBe(true)
    expect(studioOnly('1')).toBe(true)
    render(<StudioNav current="start" />)
    expect(screen.queryByRole('link', { name: 'Full canvas app' })).toBeNull()
    expect(studioOnly(undefined)).toBe(true)
    expect(studioOnly('0')).toBe(false)
  })

  it('wraps a view in the Studio theme scope', () => {
    const { container } = render(<StudioShell current="run"><p>hello</p></StudioShell>)
    expect(container.querySelector('.studio .studio-main')?.textContent).toBe('hello')
  })
})

describe('the Import page', () => {
  it('says what Import does, gives a policy to start from, and links the audit reader', () => {
    render(<ImportSurface />)
    expect(screen.getByRole('heading', { name: 'Put limits in front of an agent you already use' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open an audit file' }).getAttribute('href')).toBe('#audit')
    expect(screen.getByLabelText('Example policy').textContent).toContain('"capUsd": 2')
  })
})
