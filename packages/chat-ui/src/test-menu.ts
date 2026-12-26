import { fireEvent, screen, within } from '@testing-library/react'

/** Opens the menu whose button is `menu` and presses an entry of it. A closed one that will not open (work is running) fails here. */
export function chooseFrom(menu: HTMLElement, entry: string | RegExp): void {
  const box = menu.closest('details')!
  if (!box.open) fireEvent.click(menu)
  fireEvent.click(within(box.querySelector<HTMLElement>(':scope > div')!).getByRole('button', { name: entry }))
}

/** The menu above Write's message box; its button is named after the category chosen in it. */
export const adjust = (entry: string | RegExp): void => chooseFrom(screen.getByRole('group', { name: 'Adjust' }).querySelector('summary')!, entry)

const TASKS = { catchup: /^Catch up/, senders: 'Sort senders by kind', filing: 'Suggest folders for informative mail', spam: 'Spam check', rules: 'Propose rules from my folders', todo: 'Update my To do list', draft: 'Draft a reply to the open message' }

export const task = (name: string): void => chooseFrom(screen.getByLabelText('Aielia task'), TASKS[name as keyof typeof TASKS])
