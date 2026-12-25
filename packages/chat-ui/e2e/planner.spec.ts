import { expect, test, type Page } from '@playwright/test'

/**
 * Aielia Plan in a real browser: a three-level plan made by hand, dependencies added and removed in the outline and in the graph, dates that move,
 * undo, storage across a reload, and one plan drafted by chat. The page is the real PlanApp over scripted model calls (e2e/plan-scripted, served on
 * :4175 by vite.plan-scripted.config.ts). Like the other specs here it cannot run in the dev container (no Chromium); it runs on a dev machine or in CI.
 */
const PAGE = 'http://127.0.0.1:4175/'

const title = (page: Page, number: string) => page.getByRole('textbox', { name: `Title of task ${number}`, exact: true })
const row = (page: Page, number: string) => page.getByRole('list', { name: 'Tasks' }).getByRole('listitem').filter({ has: title(page, number) })
const view = (page: Page, name: 'Outline' | 'Timeline' | 'Graph') => page.getByRole('group', { name: 'View' }).getByRole('button', { name }).click()
const undo = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true }).click()

async function newPlan(page: Page): Promise<void> {
  await page.goto(PAGE)
  await page.getByRole('button', { name: 'New plan' }).first().click()
  await expect(page.getByRole('button', { name: 'or add the first task' })).toBeVisible()
}
async function name(page: Page, number: string, text: string): Promise<void> {
  await title(page, number).fill(text)
  await title(page, number).blur()
}
async function addSubtask(page: Page, of: string, number: string, text: string): Promise<void> {
  await row(page, of).locator('summary[aria-label^="Actions for"]').click()
  await row(page, of).getByRole('button', { name: 'Add subtask' }).click()
  await name(page, number, text)
}
async function days(page: Page, task: string, value: string): Promise<void> {
  const field = page.getByRole('textbox', { name: `Working days for ${task}`, exact: true })
  await field.fill(value)
  await field.blur()
}
/** 1 Prepare › 1.1 Pack › 1.1.1 Boxes (2 days), and 2 Drive (1 day). */
async function build(page: Page): Promise<void> {
  await newPlan(page)
  await page.getByRole('button', { name: 'or add the first task' }).click()
  await name(page, '1', 'Prepare')
  await addSubtask(page, '1', '1.1', 'Pack')
  await addSubtask(page, '1.1', '1.1.1', 'Boxes')
  await page.getByRole('button', { name: 'Add task' }).click()
  await name(page, '2', 'Drive')
  await days(page, '1.1.1 Boxes', '2')
  await days(page, '2 Drive', '1')
}

test('a plan built by hand: dependencies in outline and graph move the dates, and undo takes them back', async ({ page }) => {
  await build(page)
  await expect(row(page, '2')).toContainText('day 1–1')

  // Add in the outline, through the task's details.
  await title(page, '2').click()
  await page.getByRole('button', { name: 'Add to Depends on' }).click()
  await page.getByRole('button', { name: '1.1.1 Boxes', exact: true }).click()
  await expect(row(page, '2')).toContainText('day 3–3')

  await undo(page)
  await expect(row(page, '2')).toContainText('day 1–1')
  await page.getByRole('button', { name: 'Redo' }).click()
  await expect(row(page, '2')).toContainText('day 3–3')

  // Remove it in the graph.
  await view(page, 'Graph')
  const graph = page.getByRole('region', { name: 'Dependency graph' })
  const arrow = graph.getByRole('button', { name: /^2 Drive depends on 1\.1\.1 Boxes/ })
  await arrow.press('Enter')
  await page.getByRole('region', { name: 'Dependency', exact: true }).getByRole('button', { name: /^Remove the link with 1\.1\.1 Boxes/ }).click()
  await expect(arrow).toHaveCount(0)

  // Add it again by dragging from one box to the other.
  const from = await graph.getByRole('button', { name: /^1\.1\.1 Boxes/ }).boundingBox()
  const to = await graph.getByRole('button', { name: /^2 Drive/ }).boundingBox()
  expect(from && to).toBeTruthy()
  await page.mouse.move(from!.x + from!.width / 2, from!.y + from!.height / 2)
  await page.mouse.down()
  await page.mouse.move(to!.x + to!.width / 2, to!.y + to!.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(arrow).toHaveCount(1)

  await view(page, 'Outline')
  await expect(row(page, '2')).toContainText('day 3–3')

  // Kept on this device.
  await page.reload()
  await expect(title(page, '1.1.1')).toHaveValue('Boxes')
  await expect(row(page, '2')).toContainText('day 3–3')
})

test('a plan drafted by chat is previewed, applied and undone', async ({ page }) => {
  await newPlan(page)
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('I am moving the office.')
  await box.press('Enter')
  await expect(page.getByText('When do you move?')).toBeVisible()
  await box.fill('In May.')
  await box.press('Enter')
  const proposal = page.getByRole('region', { name: 'Proposed changes' })
  await expect(proposal).toBeVisible()
  await expect(title(page, '1')).toHaveCount(0)
  await proposal.getByRole('button', { name: 'Accept' }).click()
  await expect(title(page, '1')).toHaveValue('Pack')
  await expect(row(page, '2')).toContainText('day 4–4')
  await undo(page)
  await expect(title(page, '1')).toHaveCount(0)
})

test('on a phone width nothing overflows sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await build(page)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
  await view(page, 'Graph')
  await expect(page.getByRole('region', { name: 'Dependency graph' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
})

test('the drawn sizes hold: thin timeline bars, a narrow duration box, dependency chips in sight', async ({ page }) => {
  for (const width of [1280, 1440]) {
    await page.setViewportSize({ width, height: 800 })
    if (width === 1280) {
      await build(page)
      await title(page, '2').click()
      await page.getByRole('button', { name: 'Add to Depends on' }).click()
      await page.getByRole('button', { name: '1.1.1 Boxes', exact: true }).click()
    }
    await expect(row(page, '2').getByText('after 1.1.1')).toBeVisible()
  }
  const days = await page.getByRole('textbox', { name: 'Working days for 2 Drive', exact: true }).boundingBox()
  expect(days!.width).toBeGreaterThanOrEqual(20)
  expect(days!.width).toBeLessThanOrEqual(64)

  await view(page, 'Timeline')
  const bar = await page.getByRole('button', { name: /^2 Drive/ }).and(page.locator('.timeline__item')).boundingBox()
  expect(bar!.height).toBeLessThanOrEqual(18)
})

test('printing the outline keeps every status mark', async ({ page }) => {
  await build(page)
  await page.emulateMedia({ media: 'print' })
  await expect(row(page, '2').locator('.outline__dot')).toBeVisible()
  await expect(row(page, '2').locator('summary[aria-label^="Actions for"]')).toBeHidden()
})

test('the arrow keys move through a row menu, and a link is drawn between two bars', async ({ page }) => {
  await build(page)
  const opener = row(page, '2').locator('summary[aria-label^="Actions for"]')
  await opener.focus()
  await page.keyboard.press('ArrowDown')
  await expect(page.getByRole('button', { name: 'Add below' }).and(page.locator(':focus'))).toBeVisible()
  await page.keyboard.press('ArrowDown')
  await expect(page.locator(':focus')).toHaveText('Add subtask')
  await page.keyboard.press('Escape')

  await view(page, 'Timeline')
  await page.locator('.timeline__row').filter({ has: page.getByRole('button', { name: /^1\.1\.1 Boxes/ }) }).locator('.timeline__item').hover()
  const dot = await page.locator('.timeline__row').filter({ has: page.getByRole('button', { name: /^1\.1\.1 Boxes/ }) }).locator('.timeline__link').boundingBox()
  const to = await page.getByRole('button', { name: /^2 Drive/ }).and(page.locator('.timeline__item')).boundingBox()
  await page.mouse.move(dot!.x + dot!.width / 2, dot!.y + dot!.height / 2)
  await page.mouse.down()
  await page.mouse.move(to!.x + 4, to!.y + to!.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(page.getByText('Linked: "Drive" now waits for "Boxes".')).toBeVisible()
})

test('a dated, overdue plan: nothing in a row overlaps or is cut, the overdue mark keeps its word, and "?" opens on a tap', async ({ browser }) => {
  for (const width of [1280, 768, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, hasTouch: width < 800 })
    const page = await context.newPage()
    await build(page)
    const long = 'Sort and give away the furniture we will not take with us to the new place'
    await name(page, '2', long)
    if (width < 640) await page.getByRole('button', { name: 'More' }).click()
    await page.getByRole('button', { name: 'Settings' }).click()
    await page.getByLabel('Project start').fill('2020-01-06')
    await page.getByLabel('Project start').blur()
    if (width < 640) await page.getByRole('button', { name: 'Plan', exact: true }).click()
    await expect(row(page, '2').getByText(/^overdue \d+d$/)).toBeVisible()
    const wrong = await page.evaluate(() => Array.from(document.querySelectorAll('.outline__row')).flatMap((r) => {
      const parts = Array.from(r.children).map((e) => [e.getAttribute('class'), e.getBoundingClientRect()] as const).filter(([, box]) => box.width && box.height)
      const over = parts.flatMap(([a, x], i) => parts.slice(i + 1).filter(([, y]) => Math.min(x.right, y.right) - Math.max(x.left, y.left) > 1 && Math.min(x.bottom, y.bottom) - Math.max(x.top, y.top) > 1).map(([b]) => `${a} over ${b}`))
      const cut = Array.from(r.querySelectorAll('textarea, .outline__chip, .outline__marks')).filter((e) => e.scrollWidth > e.clientWidth + 1 || e.scrollHeight > e.clientHeight + 1).map((e) => `cut ${e.className}`)
      return [...over, ...cut]
    }))
    expect(wrong, `${width}px`).toEqual([])
    if (width < 800) {
      const hint = page.getByRole('img', { name: /^Enter adds a task/ })
      await hint.tap()
      await expect(page.getByRole('tooltip')).toBeVisible()
    }
    await context.close()
  }
})

test('text still in a field survives a reload', async ({ page }) => {
  await newPlan(page)
  await page.getByRole('button', { name: 'or add the first task' }).click()
  await title(page, '1').pressSequentially('Typed and not left')
  await page.reload()
  await expect(title(page, '1')).toHaveValue('Typed and not left')
})

test('what was typed for a removed task does not turn up in the next one', async ({ page }) => {
  await newPlan(page)
  await page.getByRole('button', { name: 'or add the first task' }).click()
  await name(page, '1', 'Doctor visit')
  await title(page, '1').click()
  await page.getByRole('button', { name: '+ add date / owner / note' }).click()
  await page.getByRole('textbox', { name: 'Notes' }).pressSequentially('private words')
  await page.reload()
  await row(page, '1').locator('summary[aria-label^="Actions for"]').click()
  await row(page, '1').getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('button', { name: 'or add the first task' }).click()
  await name(page, '1', 'Plan the party')
  await title(page, '1').click()
  await page.getByRole('button', { name: '+ add date / owner / note' }).click()
  await expect(page.getByRole('textbox', { name: 'Notes' })).toHaveValue('')
})

test('the dependency chip’s box holds every link where it can be pressed, at every width', async ({ page }) => {
  await build(page)
  for (const on of ['1.1.1 Boxes', '1.1 Pack']) {
    await title(page, '2').click()
    await page.getByRole('button', { name: 'Add to Depends on' }).click()
    await page.getByRole('button', { name: on, exact: true }).click().catch(() => undefined)
  }
  await page.getByRole('button', { name: 'Close details' }).click()
  for (const width of [1280, 768, 390]) {
    await page.setViewportSize({ width, height: 844 })
    const chip = row(page, '2').locator('.outline__links summary')
    await chip.click()
    for (const remove of await row(page, '2').locator('.link-fields__remove').all()) await remove.click({ trial: true })
    const box = await row(page, '2').locator('.outline__links > div').boundingBox()
    expect(box!.x, `${width}px`).toBeGreaterThanOrEqual(0)
    expect(box!.x + box!.width, `${width}px`).toBeLessThanOrEqual(width)
    await page.keyboard.press('Escape')
  }
})

test('print keeps the columns, and on a phone the chat keeps room and the file buttons stand apart', async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 } })
  let page = await context.newPage()
  await build(page)
  await page.emulateMedia({ media: 'print' })
  await page.setViewportSize({ width: 800, height: 1100 })
  expect((await title(page, '1').boundingBox())!.width).toBeGreaterThan(200)
  await context.close()

  const phone = await browser.newContext({ viewport: { width: 390, height: 667 }, hasTouch: true, isMobile: true })
  page = await phone.newPage()
  await newPlan(page)
  await page.getByRole('button', { name: 'Chat', exact: true }).click()
  expect(await page.locator('.write__chat').evaluate((e) => e.clientHeight)).toBeGreaterThan(200)
  await page.getByRole('button', { name: 'More' }).click()
  await page.getByRole('button', { name: 'Plans', exact: true }).click()
  await page.getByText('Import and export').click()
  const tops = await page.locator('.plan-files button').evaluateAll((all) => all.map((b) => Math.round(b.getBoundingClientRect().top)))
  expect(new Set(tops).size).toBe(tops.length)
  await phone.close()
})

test('an arrow picked in the graph brings its editor into sight', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 })
  await build(page)
  await title(page, '2').click()
  await page.getByRole('button', { name: 'Add to Depends on' }).click()
  await page.getByRole('button', { name: '1.1.1 Boxes', exact: true }).click()
  await view(page, 'Graph')
  await page.getByRole('region', { name: 'Dependency graph' }).getByRole('button', { name: /^2 Drive depends on/ }).press('Enter')
  await expect(page.getByRole('region', { name: 'Dependency', exact: true })).toBeInViewport()
})
