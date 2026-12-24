import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { RowMenu } from '../planner/RowMenu'
import { ExportMenu } from '../write/ExportMenu'

afterEach(cleanup)

const press = (key: string): boolean => fireEvent.keyDown(document.activeElement!, { key })
const focused = (): string | null => document.activeElement!.textContent

describe('menu arrow keys', () => {
  it('a row menu opens with an arrow and goes round, with Home and End', () => {
    render(<RowMenu label="Actions"><button type="button">One</button><button type="button" disabled>Off</button><button type="button">Two</button></RowMenu>)
    const opener = screen.getByLabelText('Actions')
    opener.focus()
    press('ArrowDown')
    expect((opener.parentElement as HTMLDetailsElement).open).toBe(true)
    expect(focused()).toBe('One')
    press('ArrowDown')
    expect(focused()).toBe('Two')
    press('ArrowDown')
    expect(focused()).toBe('One')
    press('ArrowUp')
    expect(focused()).toBe('Two')
    press('Home')
    expect(focused()).toBe('One')
    press('End')
    expect(focused()).toBe('Two')
    press('Escape')
    expect((opener.parentElement as HTMLDetailsElement).open).toBe(false)
    expect(document.activeElement).toBe(opener)
    press('ArrowUp')
    expect(focused()).toBe('Two')
  })

  it('leaves the arrows to a list in the menu', () => {
    render(<RowMenu label="Filters" keepOpen><select aria-label="Owner"><option>Anyone</option></select><button type="button">Clear</button></RowMenu>)
    screen.getByLabelText('Filters').focus()
    press('ArrowDown')
    const select = screen.getByLabelText('Owner')
    expect(document.activeElement).toBe(select)
    expect(press('ArrowDown')).toBe(true)
    expect(document.activeElement).toBe(select)
  })

  it('a header menu does the same and gives the keyboard back', () => {
    render(<ExportMenu disabled={false} onExport={vi.fn()} />)
    const opener = screen.getByRole('button', { name: 'Export' })
    opener.focus()
    press('ArrowDown')
    const items = screen.getAllByRole('menuitem')
    expect(document.activeElement).toBe(items[0])
    press('ArrowUp')
    expect(document.activeElement).toBe(items.at(-1))
    press('Escape')
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(opener)
  })
})
