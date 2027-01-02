import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

export default defineConfig({
  // A subpath with no imports of its own is read from source, so a checkout with an older runtime dist still resolves it.
  resolve: {
    alias: {
      // the subpath first: the plain alias below also matches by prefix
      '@buildaharness/memory/sqlite': resolve(__dirname, '../memory/src/sqlite-store.ts'),
      '@buildaharness/memory': resolve(__dirname, '../memory/src/index.ts'),
      '@buildaharness/runtime/tool-args': resolve(__dirname, '../runtime/src/tool-args.ts'),
      '@buildaharness/app-node': resolve(__dirname, '../app-node/src/index.ts'),
      // the testkit first: the plain mail alias below also matches by prefix
      '@buildaharness/runtime/mail/testkit': resolve(__dirname, '../runtime/src/mail-testkit.ts'),
      '@buildaharness/runtime/plan-viewer/testkit': resolve(__dirname, '../runtime/src/plan-viewer-testkit.ts'),
      '@buildaharness/runtime/mail': resolve(__dirname, '../runtime/src/mail.ts'),
      '@buildaharness/runtime/tool-server': resolve(__dirname, '../runtime/src/tool-server.ts'),
      '@buildaharness/runtime/web': resolve(__dirname, '../runtime/src/web.ts'),
      '@buildaharness/runtime/i18n': resolve(__dirname, '../runtime/src/i18n.ts'),
    },
  },
  test: {
    environment: 'node',
    globals: true,
    // Rendering whole screens or a large suite on a busy machine passes the default 5 s although it passes alone. A longer limit changes no
    // result, only the flake (the same as the root config).
    testTimeout: 20_000,
    // The reply audit adds an LLM call per turn; scripted-LLM tests count calls, so it is off here and switched on per test (`replyAudit: true`).
    env: { AIELIA_REPLY_AUDIT: '0' },
  },
})
