import { expect, test } from '@playwright/test'

/** What only a real browser shows: what is painted over what, and where the keyboard is after React has drawn. Served as e2e/planner.spec.ts is. */
const PAGE = process.env.PLAN_PAGE ?? 'http://127.0.0.1:4175/'

for (const width of [640, 768, 900]) {
  test(`at ${width}px the dependency box is not painted over by the chat`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(PAGE)
    await page.getByRole('button', { name: 'New plan' }).first().click()
    await page.getByRole('button', { name: 'or add the first task' }).click()
    await page.getByRole('textbox', { name: 'Title of task 1' }).fill('Pack')
    await page.getByRole('textbox', { name: 'Title of task 1' }).press('Enter')
    await page.getByRole('textbox', { name: 'Title of task 2' }).fill('Drive')
    await page.getByRole('textbox', { name: 'Title of task 2' }).click()
    await page.getByRole('button', { name: 'Add to Depends on' }).click()
    await page.getByRole('button', { name: '1 Pack' }).click()
    await page.getByRole('button', { name: 'Close details' }).click()
    await page.locator('.outline__chip', { hasText: 'after 1' }).click()
    const box = (await page.locator('details.outline__links[open] > div').boundingBox())!
    // Every point of the box is the box's own, not the chat's composer painted over it.
    const covered = await page.evaluate(([x, y, w, h]) => {
      const sheet = document.querySelector('details.outline__links[open] > div')!
      const out: string[] = []
      for (let i = 1; i < 40; i++) for (let j = 1; j < 16; j++) {
        const hit = document.elementFromPoint(x! + (w! * i) / 40, y! + (h! * j) / 16)
        if (hit && !sheet.contains(hit)) out.push(hit.className.toString())
      }
      return [...new Set(out)]
    }, [box.x, box.y, box.width, box.height])
    expect(covered).toEqual([])
  })
}

for (const width of [1280, 390]) {
  test(`at ${width}px "Add key" puts the keyboard in the key field`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.goto(`${PAGE}?nokey`)
    await page.getByRole('button', { name: 'New plan' }).first().click()
    if (width < 640) await page.getByRole('button', { name: 'Chat', exact: true }).click()
    await page.getByRole('textbox', { name: 'Message' }).fill('Venue is booked')
    await page.getByRole('button', { name: 'Send' }).click()
    await page.getByRole('button', { name: 'Add key' }).click()
    await expect(page.locator('input[aria-label="API key"]').first()).toBeFocused()
  })
}
