import { test, expect } from './fixtures'

// After a few messages the whole frame scrolled up and out of view: the header and the chat title were gone and the wheel could not bring them back.
for (const [width, height] of [[1280, 700], [768, 700], [390, 700]] as const) {
  test(`a long chat keeps the header and the frame in place at ${width}`, async ({ chat }) => {
    test.setTimeout(60_000)
    const c = await chat({ script: { responses: Array.from({ length: 60 }, () => 'A long reply. '.repeat(30)) } })
    await c.page.setViewportSize({ width, height })
    for (let i = 0; i < 6; i++) {
      await c.sendMessage(`message ${i + 1}`)
      await expect(c.page.locator('.bubble__content--markdown')).toHaveCount(i + 1, { timeout: 15_000 })
    }
    await c.page.waitForTimeout(800)
    const scrolled = await c.page.evaluate(() => [...document.querySelectorAll('.write--shell, .write__main')].map((el) => el.scrollTop).concat(document.documentElement.scrollTop))
    expect(scrolled.every((top) => top === 0)).toBe(true)
    await expect(c.page.locator('.write__bar')).toBeInViewport()
  })
}
