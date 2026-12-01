# @buildaharness/app-node

The Node.js half of the shared app parts. The parts that also run in a browser are in `@buildaharness/runtime`.

**No parts yet.** This is the package they will be added to: file system, config file, shell and network containment, data
paths, DNS resolution, and a command-line base for an app.

## Place in the stack

Above `runtime`, beside `nodes`. It may import `flow-spec`, `harness` and `runtime`, and Node's built-in modules.
`aielia` and `node-service` may import it. Browser code must not (`scripts/eslint-layers.mjs`).

## Development

```bash
npm run typecheck:app-node
npm run test:app-node
npm run build:app-node
```

The repository's root test run uses a browser-like environment, so a test file here starts with
`// @vitest-environment node`.
