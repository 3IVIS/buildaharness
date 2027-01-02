import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { resolve } from 'path'
// Root's blanket vitest run also picks up packages/chat-ui tests, which import the plan-graph
// viewer's `plan-viz-vendor/*?raw` bundles — resolve them the same way chat-ui's own configs do.
import { planVizVendorPlugin } from './packages/chat-ui/plan-viz-aliases'
import { appBox } from './scripts/vite-plugin-app-box.mjs'
import { pagePolicy } from './src/app-screen/page-rules'

export default defineConfig({
  plugins: [
    planVizVendorPlugin(),
    react(),
    // the shared-app page: the box's worker as one file, and the page's content rules
    appBox({ entry: resolve(__dirname, 'src/app-screen/box/entry.ts'), frameScript: resolve(__dirname, 'src/app-screen/box/frame-script.js'), pagePolicy }),
  ],
  resolve: {
    // Fix #14: tsconfig.json declares "@/*" → "src/*" paths but Vite requires its own alias.
    // Without this, any `import ... from '@/...'` compiles in TS but fails at build time.
    alias: {
      '@': resolve(__dirname, 'src'),
      // chat-ui's Word-file reader runs on mammoth's browser build in the page; the tests run in Node and are pointed at the same build.
      mammoth: 'mammoth/mammoth.browser.js',
      // Mirror packages/*/src/index.ts so vitest resolves packages from source
      // rather than requiring each package to be pre-built before running tests.
      // subpaths first: the plain runtime alias below also matches by prefix
      '@buildaharness/runtime/browser': resolve(__dirname, 'packages/runtime/src/browser.ts'),
      '@buildaharness/runtime/tool-args': resolve(__dirname, 'packages/runtime/src/tool-args.ts'),
      '@buildaharness/runtime/tool-server': resolve(__dirname, 'packages/runtime/src/tool-server.ts'),
      '@buildaharness/runtime/web': resolve(__dirname, 'packages/runtime/src/web.ts'),
      '@buildaharness/runtime/approval': resolve(__dirname, 'packages/runtime/src/approval.ts'),
      '@buildaharness/runtime/changes': resolve(__dirname, 'packages/runtime/src/changes.ts'),
      '@buildaharness/runtime/app': resolve(__dirname, 'packages/runtime/src/app.ts'),
      '@buildaharness/runtime/testkit': resolve(__dirname, 'packages/runtime/src/testkit.ts'),
      '@buildaharness/runtime/i18n-browser': resolve(__dirname, 'packages/runtime/src/i18n-browser.ts'),
      '@buildaharness/runtime/i18n': resolve(__dirname, 'packages/runtime/src/i18n.ts'),
      '@buildaharness/runtime/translations': resolve(__dirname, 'packages/runtime/translations'),
      '@buildaharness/runtime/mail/testkit': resolve(__dirname, 'packages/runtime/src/mail-testkit.ts'),
      '@buildaharness/runtime/plan-viewer/testkit': resolve(__dirname, 'packages/runtime/src/plan-viewer-testkit.ts'),
      '@buildaharness/runtime/mail': resolve(__dirname, 'packages/runtime/src/mail.ts'),
      '@buildaharness/memory/indexeddb': resolve(__dirname, 'packages/memory/src/indexeddb-store.ts'),
      '@buildaharness/memory/sqlite': resolve(__dirname, 'packages/memory/src/sqlite-store.ts'),
      '@buildaharness/memory': resolve(__dirname, 'packages/memory/src/index.ts'),
      '@buildaharness/app-node': resolve(__dirname, 'packages/app-node/src/index.ts'),
      '@buildaharness/runtime': resolve(__dirname, 'packages/runtime/src/index.ts'),
      '@buildaharness/aielia/translations': resolve(__dirname, 'packages/aielia/translations'),
      '@buildaharness/react': resolve(__dirname, 'packages/react/src/index.ts'),
      '@buildaharness/harness': resolve(__dirname, 'packages/harness/src/index.ts'),
      '@buildaharness/aielia': resolve(__dirname, 'packages/aielia/src/index.ts'),
      // exact: the package also has the subpaths ./testkit, ./manifest.json and ./parts.json
      '@buildaharness/nodes/testkit': resolve(__dirname, 'packages/nodes/src/testkit.ts'),
      '@buildaharness/nodes/manifest.json': resolve(__dirname, 'packages/nodes/manifest.json'),
      '@buildaharness/nodes/parts.json': resolve(__dirname, 'packages/nodes/parts.json'),
      '@buildaharness/nodes': resolve(__dirname, 'packages/nodes/src/index.ts'),
    },
  },
  server: { port: 3000 },
  test: {
    environment: 'jsdom',
    globals: true,
    // The blanket run uses every core and the jsdom App tests render whole screens: at the default 5 s they time out when the machine
    // is busy (several suites, the pre-push hook) although they pass alone. A longer limit changes no result, only the flake.
    testTimeout: 20_000,
    // packages/chat-ui's own tests need jest-dom matchers + a scrollIntoView
    // polyfill (jsdom doesn't implement it) — root's blanket test run picks up
    // that package's *.test.* files too, so it needs the same setup.
    setupFiles: ['./packages/chat-ui/src/test-setup.ts'],
    exclude: [
      // release conversation runs keep workspaces (copies of the repository) under their results
      '**/publishing/**',
      '**/node_modules/**',
      // local git worktrees hold copies of every test
      '.claude/**',
      '**/dist/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*',
      'templates/**',
      // packages/chat-ui/e2e/ holds Playwright specs (`*.spec.ts`) — `@playwright/test` is not a
      // Vitest runner, so the blanket root run must skip them just as chat-ui's own vitest.config.ts
      // does. They run via `npm run test:e2e` / phase B4's CI job. See the internal plan B2.
      'packages/*/e2e/**',
      // The exporter runs the built compiler, nodes, runtime and node service (the libraries as a user gets them); a root run
      // on a clean checkout has none of them built. It has its own job (`npm run test:app-exporter`) after the builds.
      'packages/app-exporter/**',
      // bah bundles the generated app with esbuild and runs its cases against the built libraries: its own job (`npm test -w packages/bah`).
      'packages/bah/**',
      // tui-input.test.tsx renders real `ink` components through ink's own React 19 reconciler.
      // ink/react are deliberately nested under packages/aielia only (root pins React
      // 18 for the rest of the repo — see ink-test-render.ts's header comment). Root's blanket run
      // goes through this file's own `@vitejs/plugin-react` + jsdom React-18 test environment, so
      // elements ink's reconciler receives come from a different React copy than the one it was
      // built against ("A React Element from an older version of React was rendered"). This file
      // is already covered, correctly isolated, by `npm run test:aielia`'s own
      // vitest.config.ts (no alias/shared React 18 environment).
      'packages/aielia/src/tui-input.test.tsx',
      // Same reason as tui-input.test.tsx immediately above — tui-app.test.tsx (Phase 3 of the
      // same plan) also mounts real `ink` components via ink-test-render.ts. Already covered by
      // `npm run test:aielia`'s own vitest.config.ts.
      'packages/aielia/src/tui-app.test.tsx',
      // Same reason — PlanGraphPane.test.tsx mounts the real `ink` PlanGraphPane via ink-test-render.ts.
      'packages/aielia/src/PlanGraphPane.test.tsx',
      // Same reason as tui-input.test.tsx immediately above — ink-select-prompt.test.tsx (Phase 7
      // of the same plan) also mounts a real `ink` component via ink-test-render.ts. Already
      // covered by `npm run test:aielia`'s own vitest.config.ts.
      'packages/aielia/src/ink-select-prompt.test.tsx',
      // Same reason as tui-input.test.tsx above — markdown-line.test.tsx (diff-line coloring,
      // Phase 5 follow-up) also mounts a real `ink` component via ink-test-render.ts. Already
      // covered by `npm run test:aielia`'s own vitest.config.ts.
      'packages/aielia/src/markdown-line.test.tsx',
    ],
  },
})
