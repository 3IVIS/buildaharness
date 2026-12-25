import { expect, test, type Page } from '@playwright/test'

/**
 * The frame of Aielia Write in a real browser, which jsdom cannot lay out: the room the article has at each width, scroll places and typed
 * text across tabs, dragged pane sizes, and a panel lying over the text. The page is the scripted Write page (vite.write-scripted.config.ts).
 */
const PAGE = process.env.WRITE_PAGE ?? 'http://127.0.0.1:4174/?delay=50'
const rail = (page: Page, name: string) => page.locator('.write__rail').getByRole('button', { name, exact: true })
const article = (page: Page) => page.getByRole('textbox', { name: 'Article text' })
const open = async (page: Page, width: number, height: number): Promise<void> => {
  await page.setViewportSize({ width, height })
  await page.goto(PAGE)
  await article(page).waitFor({ timeout: 20_000 })
}
const box = async (page: Page, selector: string) => (await page.locator(selector).boundingBox())!

// The least the article box may be (width, height): what it was before the frame was shared.
for (const [width, height, w, h] of [[360, 740, 328, 355], [390, 844, 358, 405], [834, 1194, 442, 895], [1024, 768, 629, 469], [1280, 800, 814, 556], [1920, 1080, 1412, 836]] as const) {
  test(`the article keeps its room at ${width}px`, async ({ page }) => {
    await open(page, width, height)
    const is = await box(page, '.write__editor textarea')
    expect(Math.round(is.width)).toBeGreaterThanOrEqual(w)
    expect(Math.round(is.height)).toBeGreaterThanOrEqual(h)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
  })
}

test('the article keeps its scroll place and the chat its typed words across tabs on a phone', async ({ page }) => {
  await open(page, 390, 640)
  await article(page).fill(Array.from({ length: 80 }, (_, i) => `Line ${i}`).join('\n'))
  await article(page).evaluate((el) => { el.scrollTop = 200 })
  await rail(page, 'Chat').click()
  await page.getByRole('textbox', { name: 'Message' }).fill('half a thought')
  await rail(page, 'Style').click()
  await rail(page, 'Text').click()
  expect(await article(page).evaluate((el) => el.scrollTop)).toBe(200)
  await rail(page, 'Chat').click()
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('half a thought')
})

test('a dragged side panel and chat keep their sizes after a reload', async ({ page }) => {
  await open(page, 1600, 900)
  await rail(page, 'History').click()
  for (const [name, dx] of [['Side panel width', 60], ['Chat width', -60]] as const) {
    const at = await page.getByRole('separator', { name }).boundingBox()
    await page.mouse.move(at!.x + at!.width / 2, at!.y + 300)
    await page.mouse.down()
    await page.mouse.move(at!.x + at!.width / 2 + dx, at!.y + 300, { steps: 4 })
    await page.mouse.up()
  }
  const panel = (await box(page, '.write__panel')).width
  const chat = (await box(page, '.write__pane--chat')).width
  expect(Math.round(panel)).toBe(400)
  expect(Math.round(chat)).toBe(460)
  await page.reload()
  await article(page).waitFor()
  await rail(page, 'History').click()
  expect((await box(page, '.write__panel')).width).toBe(panel)
  expect((await box(page, '.write__pane--chat')).width).toBe(chat)
})

test('a chat made wider still leaves the article its room', async ({ page }) => {
  await open(page, 1280, 800)
  await rail(page, 'History').click()
  const line = page.getByRole('separator', { name: 'Chat width' })
  for (let i = 0; i < 40; i++) await line.press('ArrowLeft')
  expect((await box(page, '.write__pane--text')).width).toBeGreaterThanOrEqual(300)
})

test('a phone-width window made wide again keeps the article a column with the box under it', async ({ page }) => {
  await open(page, 390, 800)
  await page.setViewportSize({ width: 1280, height: 800 })
  await expect.poll(async () => (await box(page, '.write__editor textarea')).height).toBeGreaterThanOrEqual(556)
})

test('a press beside a side panel lying over the article closes it on a tablet, and not where it has its own column', async ({ page }) => {
  await open(page, 834, 1100)
  await rail(page, 'History').click()
  await expect(page.locator('.write__main')).toHaveAttribute('data-open', 'true')
  await page.locator('.write__panel').click({ position: { x: 20, y: 500 } })
  await expect(page.locator('.write__main')).toHaveAttribute('data-open', 'true')
  await article(page).click({ position: { x: 420, y: 300 } })
  await expect(page.locator('.write__main')).toHaveAttribute('data-open', 'false')
  await page.setViewportSize({ width: 1280, height: 800 })
  await rail(page, 'History').click()
  await article(page).click({ position: { x: 300, y: 300 } })
  await expect(page.locator('.write__main')).toHaveAttribute('data-open', 'true')
})
