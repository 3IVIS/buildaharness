// What the generator is, and the versions of the libraries a generated project depends on. A test holds the ranges to the
// versions in this repository, so a library release that moves a minor version is noticed here.
export const GENERATOR_NAME = '@buildaharness/app-generator'
export const GENERATOR_VERSION = '0.2.2'

/** The ranges written into a generated package.json. A minor version of a 0.x library is pinned (`^0.5.0` stays below 0.6). */
export const LIBRARIES = {
  '@buildaharness/runtime': '^0.5.4',
  '@buildaharness/app-node': '^0.3.3',
  // the zod the published runtime above is built on (zod 3 for 0.5.x): move it with the runtime, not before (a test holds this)
  zod: '^3.23.8',
  '@types/node': '^20.14.0',
  typescript: '^5.4.5',
  vitest: '^4.1.12',
} as const

/**
 * Written as `overrides`. Without it npm resolves the test runner's `vite` to 8, and npm 10 (the one Node 22 ships with) then stops
 * a fresh install with "Cannot read properties of null (reading 'edgesOut')". Try an install with npm 10 before removing it.
 */
export const OVERRIDES = { vite: '^7.3.5' } as const
