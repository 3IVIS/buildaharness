import { defineConfig } from 'vite'
import dts from 'vite-plugin-dts'
import { resolve, dirname, relative } from 'path'
import { existsSync } from 'fs'

/**
 * Declarations are written with the source's extensionless imports, which `moduleResolution: nodenext` does not follow: every
 * type behind them was lost to such a consumer. Each relative specifier gets the file it means (`.js`, or `/index.js`).
 */
function withExtensions(declaration: string, content: string): string {
  const sourceDir = dirname(resolve(__dirname, 'src', relative(resolve(__dirname, 'dist'), declaration)))
  return content.replace(/(\bfrom\s+|\bimport\(\s*|\bimport\s+)(['"])(\.\.?(?:\/[^'"]*)?)\2/g, (all, lead, quote, spec: string) => {
    const target = resolve(sourceDir, spec)
    const isFile = ['.ts', '.tsx', '.d.ts'].some((ext) => existsSync(target + ext))
    const suffix = isFile ? '.js' : existsSync(resolve(target, 'index.ts')) ? '/index.js' : ''
    return suffix ? `${lead}${quote}${spec.replace(/\/$/, '')}${suffix}${quote}` : all
  })
}

export default defineConfig({
  plugins: [
    dts({
      include: ['src'],
      exclude: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
      // Pin the declaration root to this package's own src/ — the
      // @buildaharness/harness source alias below otherwise drags the dts
      // plugin's computed entryRoot up to packages/, emitting a broken
      // `export * from './runtime/src/index'` stub as dist/index.d.ts.
      entryRoot: resolve(__dirname, 'src'),
      insertTypesEntry: true,
      // keep `@buildaharness/harness` as written in the declarations: rewritten to its source path they only work in this repository
      pathsToAliases: false,
      aliasesExclude: [/^@buildaharness\//],
      tsconfigPath: resolve(__dirname, 'tsconfig.json'),
      beforeWriteFile: (filePath, content) => ({ filePath, content: withExtensions(filePath, content) }),
    }),
  ],

  resolve: {
    alias: {
      '@buildaharness/harness': resolve(__dirname, '../harness/src/index.ts'),
    },
  },

  build: {
    lib: {
      // one entry per `exports` subpath in package.json
      entry: {
        index: resolve(__dirname, 'src/index.ts'),
        browser: resolve(__dirname, 'src/browser.ts'),
        'tool-args': resolve(__dirname, 'src/tool-args.ts'),
        web: resolve(__dirname, 'src/web.ts'),
        mail: resolve(__dirname, 'src/mail.ts'),
        'mail-testkit': resolve(__dirname, 'src/mail-testkit.ts'),
        'plan-viewer-testkit': resolve(__dirname, 'src/plan-viewer-testkit.ts'),
        approval: resolve(__dirname, 'src/approval.ts'),
        changes: resolve(__dirname, 'src/changes.ts'),
        'tool-server': resolve(__dirname, 'src/tool-server.ts'),
        app: resolve(__dirname, 'src/app.ts'),
        i18n: resolve(__dirname, 'src/i18n.ts'),
        'i18n-browser': resolve(__dirname, 'src/i18n-browser.ts'),
        'ai-sdk': resolve(__dirname, 'src/ai-sdk.ts'),
        testkit: resolve(__dirname, 'src/testkit.ts'),
      },
      formats: ['es'],
    },
    // Keep @buildaharness/harness a real runtime dependency rather than bundling
    // a second copy into this package's dist (class identity / instanceof would
    // break against a consumer that also imports @buildaharness/harness).
    rollupOptions: {
      external: [/^@buildaharness\//],
    },
    minify: false,
    sourcemap: true,
  },
})
