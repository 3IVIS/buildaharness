import { expect, test, type Page } from '@playwright/test'

/**
 * Aielia Routines in a real browser: a routine made by hand, tested and kept across a reload, one drafted by chat, and the phone layout. The page is
 * the real RoutinesApp over scripted model calls (e2e/routines-scripted, served on :4176 by vite.routines-scripted.config.ts). Like the other specs
 * here it cannot run in the dev container (no Chromium); it runs on a dev machine or in CI. A tab runs no schedule, reads no site and sends nothing.
 */
const PAGE = 'http://127.0.0.1:4176/'

const steps = (page: Page) => page.getByRole('list', { name: 'Steps' }).getByRole('listitem')
const runs = (page: Page) => page.getByRole('list', { name: 'Runs' })

async function build(page: Page): Promise<void> {
  await page.goto(PAGE)
  await page.getByRole('button', { name: 'New routine' }).first().click()
  await page.getByRole('button', { name: /Add (first )?step/ }).click()
  await page.getByRole('list', { name: 'Kinds of step' }).getByRole('button', { name: 'Save a note' }).click()
  await page.getByRole('textbox', { name: 'Note title' }).fill('Water the plants')
  await page.getByRole('button', { name: 'Save step' }).click()
  await expect(steps(page)).toContainText(['Water the plants'])
}

test('a routine made by hand is tested and kept across a reload', async ({ page }) => {
  await build(page)
  await page.getByRole('button', { name: 'Test (sends nothing)' }).click()
  await expect(runs(page)).toContainText('Test, nothing sent')
  // a tab runs no schedule, so it offers no switch
  await expect(page.getByRole('button', { name: 'Turn on' })).toHaveCount(0)

  await page.reload()
  // the part that was open, the runs, is the one it comes back on
  await expect(runs(page)).toContainText('Test, nothing sent')
  await page.getByRole('button', { name: /^Steps/ }).click()
  await expect(steps(page)).toContainText(['Water the plants'])
})

test('a routine drafted by chat is previewed, then stored switched off', async ({ page }) => {
  await page.goto(PAGE)
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('Leave me a good morning note every day.')
  await box.press('Enter')
  await expect(page.getByText('At what time?')).toBeVisible()
  await box.fill('At seven.')
  await box.press('Enter')
  const preview = page.getByRole('region', { name: 'Preview of the change' })
  await expect(preview).toBeVisible()
  await expect(page.getByRole('heading', { name: 'No routine yet' })).toBeVisible()
  await preview.getByRole('button', { name: 'Accept' }).click()
  await expect(steps(page)).toContainText(['Keep a note'])
  await expect(page.getByRole('button', { name: 'Undo last change' })).toHaveCount(0)
})

test('on a phone width there is no chat or editing, and nothing overflows sideways', async ({ page }) => {
  await build(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await expect(page.getByRole('list', { name: 'Runs' }).or(page.getByText(/No runs yet/))).toBeVisible()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /Add (first )?step/ })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})
