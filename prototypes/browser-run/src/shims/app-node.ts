// Stands in for @buildaharness/app-node in the browser bundle. The generated app core imports that package in two places:
//  - render.ts uses `oneLine`, a pure string function (app-node/src/terminal.ts, no node: import), re-exported as it is;
//  - ports.ts holds `nodePlatform()`, which uses the three Node-only helpers below. The browser never calls it (Rollup drops it),
//    so these throw if something ever does.
// Library change that removes this shim: see docs/platform/browser-run-spike.md, section 5.
export { oneLine } from '../../../../packages/app-node/src/terminal'

const nodeOnly = (name: string) => (..._args: any[]): any => {
  throw new Error(`${name} needs Node and is not available in the browser`)
}
export const appPaths = nodeOnly('appPaths')
export const fileSettingsStore = nodeOnly('fileSettingsStore')
export const nodeFsBackend = nodeOnly('nodeFsBackend')
