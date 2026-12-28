import { type Page } from '@playwright/test'
import { expect, test } from './fixtures'

/** The browser's Back button closes what is open before it leaves. Only a real browser has a history to show this with. */
const WRITE = process.env.WRITE_PAGE ?? 'http://127.0.0.1:4174/'
const PLAN = process.env.PLAN_PAGE ?? 'http://127.0.0.1:4175/'
const ROUTINES = process.env.ROUTINES_PAGE ?? 'http://127.0.0.1:4176/'

/** Opens a side panel of Plan, which on a phone lists all but the task under "More". */
async function planPanel(page: Page, width: number, name: string): Promise<void> {
  if (width >= 640) return rail(page, name).click()
  await rail(page, 'More').click()
  await page.locator('.write__panel').getByRole('button', { name, exact: true }).click()
}
/** The page, with another one before it in the history, as when the person came from another app. */
async function arrive(page: Page, url: string): Promise<void> {
  await page.goto(`${url}?before`)
  await page.goto(url)
}
const left = (page: Page) => expect(page).toHaveURL(/\?before$/)
const stayed = (page: Page) => expect(page).not.toHaveURL(/\?before$/)
const rail = (page: Page, name: string) => page.locator('.write__rail').getByRole('button', { name, exact: true })
const main = (page: Page) => page.locator('.write__main')
/** Whether what a rail button opens is on screen: a panel on a wide page, the tab on a phone. */
const panelShown = (page: Page, width: number, name: string) => (width < 640
  ? expect(rail(page, name)).toHaveAttribute('aria-pressed', 'true')
  : expect(main(page)).toHaveAttribute('data-open', 'true'))
const panelGone = (page: Page, width: number, name: string) => (width < 640
  ? expect(rail(page, name)).toHaveAttribute('aria-pressed', 'false')
  : expect(main(page)).toHaveAttribute('data-open', 'false'))

for (const width of [1280, 390]) {
  test.describe(`at ${width}px`, () => {
    test.use({ viewport: { width, height: 800 } })

    test('Chat: a panel, then what was opened inside it, one at a time', async ({ chat }) => {
      const { page } = await chat({ script: {} })
      await arrive(page, new URL('/', page.url()).href)
      await rail(page, 'Chats').click()
      await page.getByRole('button', { name: /search/i }).first().click()
      await expect(page.locator('.search-panel')).toBeVisible()
      await page.goBack()
      await expect(page.locator('.search-panel')).toHaveCount(0)
      await panelShown(page, width, 'Chats')
      await page.goBack()
      await panelGone(page, width, 'Chats')
      await stayed(page)
      await page.goBack()
      await left(page)
    })

    test('Chat: a question is answered with Cancel, and typed text stays', async ({ chat }) => {
      const { page } = await chat({ script: {} })
      await page.getByPlaceholder('Message Aielia…').fill('half a thought')
      await rail(page, 'Settings').click()
      await page.getByRole('button', { name: /delete (all|everything)/i }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.goBack()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await panelShown(page, width, 'Settings')
      await page.goBack()
      await panelGone(page, width, 'Settings')
      await expect(page.getByPlaceholder('Message Aielia…')).toHaveValue('half a thought')
    })

    test('Chat: what was closed by its own button leaves nothing to press through', async ({ chat }) => {
      const { page } = await chat({ script: {} })
      await arrive(page, new URL('/', page.url()).href)
      await rail(page, 'Settings').click()
      if (width < 640) await rail(page, 'Chat').click()
      else await rail(page, 'Settings').click()
      await panelGone(page, width, 'Settings')
      await expect.poll(() => page.evaluate(() => (history.state as { aieliaBack?: number } | null)?.aieliaBack ?? 0)).toBe(0)
      await page.goBack()
      await left(page)
    })

    test('Chat: Back goes one step back in the setup, keeping what was typed', async ({ page, baseURL }) => {
      await arrive(page, `${baseURL}/`)
      await page.getByRole('button', { name: /^OpenRouter/ }).click()
      await page.getByLabel('API key').fill('sk-or-half')
      await page.goBack()
      await page.getByRole('button', { name: /^OpenRouter/ }).click()
      await expect(page.getByLabel('API key')).toHaveValue('sk-or-half')
      await page.goBack()
      await expect(page.getByRole('heading', { name: /Welcome to Aielia/ })).toBeVisible()
      await page.goBack()
      await left(page)
    })

    test('Write: the side panel', async ({ page }) => {
      await arrive(page, WRITE)
      await page.waitForSelector('textarea[aria-label="Article text"]', { timeout: 20_000 })
      await rail(page, 'Settings').click()
      await panelShown(page, width, 'Settings')
      await page.goBack()
      await panelGone(page, width, 'Settings')
      await stayed(page)
      await page.goBack()
      await left(page)
    })

    test('Plan: the details of a task, a panel, and the way to another app', async ({ page }) => {
      await arrive(page, PLAN)
      await page.getByRole('button', { name: 'New plan' }).first().click()
      await page.getByRole('button', { name: 'or add the first task' }).click()
      await page.getByRole('textbox', { name: 'Title of task 1' }).fill('Pack')
      await page.getByRole('textbox', { name: 'Title of task 1' }).press('Enter')
      await expect(page.getByRole('textbox', { name: 'Title of task 2' })).toBeFocused()
      // On a wide page the new task's details are docked beside the plan.
      if (width >= 640) {
        await expect(page.locator('.plan-dock')).toBeVisible()
        await page.goBack()
        await expect(page.locator('.plan-dock')).toHaveCount(0)
      }
      await planPanel(page, width, 'Settings')
      await panelShown(page, width, width < 640 ? 'More' : 'Settings')
      await page.goBack()
      await panelGone(page, width, width < 640 ? 'More' : 'Settings')
      await stayed(page)
      await page.goBack()
      await left(page)
    })

    test('a reload with something open leaves one press to go back', async ({ page }) => {
      await arrive(page, PLAN)
      await planPanel(page, width, 'Settings')
      await expect.poll(() => page.evaluate(() => (history.state as { aieliaBack?: number } | null)?.aieliaBack)).toBe(1)
      await page.reload()
      await expect(rail(page, width < 640 ? 'More' : 'Settings')).toBeVisible()
      await page.goBack()
      await left(page)
    })

    test('returning from another app, and Forward', async ({ page }) => {
      await page.goto(PLAN)
      await planPanel(page, width, 'Settings')
      await page.goto(ROUTINES)
      await expect(rail(page, 'Settings')).toBeVisible()
      // The list Routines shows from the start on a wide page is not something to close.
      await page.goBack()
      await expect(page).toHaveURL(PLAN)
      await page.goForward()
      await expect(page).toHaveURL(ROUTINES)
      await rail(page, 'Settings').click()
      await panelShown(page, width, 'Settings')
      await page.goBack()
      await panelGone(page, width, 'Settings')
      await expect(page).toHaveURL(ROUTINES)
    })

    test('Routines: a question, then the panel it was asked from', async ({ page }) => {
      await arrive(page, ROUTINES)
      await rail(page, 'Settings').click()
      await page.getByRole('button', { name: 'Delete all routines' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      await page.goBack()
      await expect(page.getByRole('dialog')).toHaveCount(0)
      await panelShown(page, width, 'Settings')
      await page.goBack()
      await panelGone(page, width, 'Settings')
      await stayed(page)
      await page.goBack()
      await left(page)
    })
  })
}
