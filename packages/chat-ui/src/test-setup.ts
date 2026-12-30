import '@testing-library/jest-dom/vitest'

// jsdom doesn't implement scrollIntoView; App.tsx calls it to keep the latest message in view.
// Guarded because this file is also picked up by root's shared vitest config, which runs some
// test files (e.g. packages/proxy's) in a non-jsdom environment with no `window` global at all.
if (typeof window !== 'undefined' && !window.HTMLElement.prototype.scrollIntoView) {
  window.HTMLElement.prototype.scrollIntoView = () => {}
}

// jsdom has no Web Locks; approvals are refused without them (every browser the app runs in has them).
if (typeof navigator !== 'undefined' && !('locks' in navigator)) {
  const held = new Set<string>()
  Object.defineProperty(navigator, 'locks', {
    value: {
      // Both forms: `request(name, callback)` waits its turn; `ifAvailable` answers null when held.
      async request(name: string, options: unknown, last?: (lock: unknown) => unknown) {
        const callback = (last ?? options) as (lock: unknown) => unknown
        if ((options as { ifAvailable?: boolean }).ifAvailable && held.has(name)) return callback(null)
        while (held.has(name)) await new Promise((r) => setTimeout(r, 1))
        held.add(name)
        try {
          return await callback({ name })
        } finally {
          held.delete(name)
        }
      },
    },
  })
}

// Typed text is kept outside the screens (shared-ui/drafts.ts); one test's must not be another's. Loaded after a test, and only for
// this package's: the root run shares this file, and loading the app's modules up front would load Dexie before a test can fake IndexedDB.
if (typeof window !== 'undefined') {
  const { afterEach, beforeEach, expect } = await import('vitest')
  // `waitFor` and `findBy*` give up after 1 s by default, which a busy machine takes to draw a screen. A test that passes is no slower.
  // Set before each test: the test's path is not known before one is running.
  beforeEach(async () => {
    if (!expect.getState().testPath?.includes('packages/chat-ui/')) return
    const { configure } = await import('@testing-library/dom')
    configure({ asyncUtilTimeout: 5_000 })
  })
  afterEach(async () => {
    if (!expect.getState().testPath?.includes('packages/chat-ui/')) return
    const { resetChatSessions } = await import('./shared-ui/useChatColumn')
    const { dropDrafts } = await import('./shared-ui/drafts')
    resetChatSessions()
    const { resetEmailSession } = await import('./email/session')
    resetEmailSession()
    dropDrafts()
    // What one page of a tab put off must not carry into the next test's page.
    globalThis.sessionStorage?.clear()
  })
}
