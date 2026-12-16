// Updated for @typescript-eslint v8 + eslint-plugin-react-hooks v5 (ESLint 9 flat config).
//
// Breaking changes from v7→v8:
//   - tsPlugin.configs['recommended'] is now a flat-config object { name, plugins, rules }
//     rather than a legacy eslintrc object.  Spreading .rules still works but we now
//     pull the plugin registration from the config itself so it stays in sync.
//   - eslint-plugin-react-hooks v5 exports configs.recommended as a flat-config object
//     (previously it was { rules: {...} } only).  Use the recommended object directly.
import js           from '@eslint/js'
import tsPlugin     from '@typescript-eslint/eslint-plugin'
import tsParser     from '@typescript-eslint/parser'
import reactHooks   from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import layers       from './scripts/eslint-layers.mjs'

/** @type {import("eslint").Linter.Config[]} */
export default [
  {
    // `**/` so build output inside workspace packages (packages/*/dist, sea-build, dist-e2e) is skipped too, not just the root's.
    ignores: ['**/dist/', '**/node_modules/', '**/spec/dist/', '**/sea-build/', '**/dist-e2e/', '**/playwright-report/', '**/test-results/', '**/templates-generated/'],
  },
  {
    files: ['src/**/*.{ts,tsx}', 'packages/*/{src,eval,scripts,e2e,gate}/**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      // No `project`: none of the rules are type-aware, and a single tsconfig cannot describe every workspace package.
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      // v8: pull plugin reference from the recommended config object so it always
      // matches what the config declares — avoids version-skew between plugin
      // instance used for rules and the one registered here.
      '@typescript-eslint': tsPlugin,
      'react-hooks':        reactHooks,
      'react-refresh':      reactRefresh,
    },
    rules: {
      // @typescript-eslint v8: configs['recommended'].rules still a plain rules map
      ...tsPlugin.configs['recommended'].rules,
      '@typescript-eslint/no-explicit-any':       'off',
      '@typescript-eslint/no-unused-vars':         ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/no-non-null-assertion':  'off',

      // react-hooks v5: configs.recommended is a flat-config object { plugins, rules }
      ...reactHooks.configs.recommended.rules,

      // React Refresh (Vite HMR)
      'react-refresh/only-export-components': 'off',

      // General
      'no-console': ['warn', { allow: ['warn', 'error', 'info', 'debug'] }],
      'eqeqeq':     ['error', 'always', { null: 'ignore' }],
    },
  },
  {
    // aielia is a terminal app: console.* is its output channel, not leftover debugging.
    files: ['packages/aielia/**/*.{ts,tsx}'],
    rules: { 'no-console': 'off' },
  },
  {
    // Playwright fixtures take a `use` callback, which the hooks rule mistakes for React's `use` hook.
    files: ['packages/chat-ui/e2e/**/*.ts'],
    rules: { 'react-hooks/rules-of-hooks': 'off' },
  },
  {
    // The proxy and the local bridge are servers and the harness scripts are CLIs: console output there is the product, not leftover debugging.
    files: ['packages/proxy/**/*.ts', 'packages/local-claude-bridge/**/*.ts', 'packages/*/scripts/**/*.ts'],
    rules: { 'no-console': 'off' },
  },
  {
    // The dependency direction between packages (spec < harness < runtime < nodes < aielia < chat-ui). An upward
    // import is an error; the table is in scripts/eslint-layers.mjs.
    files: ['src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}', 'packages/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}', 'spec/**/*.{ts,mts,cts,js,mjs,cjs}'],
    plugins: { layers },
    rules: { 'layers/direction': 'error' },
  },
  {
    files: ['packages/**/*.{ts,tsx,mts,cts}', 'spec/**/*.{ts,mts,cts}'],
    languageOptions: { parser: tsParser },
  },
]
