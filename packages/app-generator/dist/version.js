// What the generator is, and the versions of the libraries a generated project depends on. A test holds the ranges to the
// versions in this repository, so a library release that moves a minor version is noticed here.
export const GENERATOR_NAME = '@buildaharness/app-generator';
export const GENERATOR_VERSION = '0.2.0';
/** The ranges written into a generated package.json. A minor version of a 0.x library is pinned (`^0.5.0` stays below 0.6). */
export const LIBRARIES = {
    '@buildaharness/runtime': '^0.5.0',
    '@buildaharness/app-node': '^0.3.0',
    zod: '^3.23.8',
    '@types/node': '^20.14.0',
    typescript: '^5.4.5',
    vitest: '^1.6.0',
};
