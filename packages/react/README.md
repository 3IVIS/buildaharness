# @buildaharness/react

A `useHarness()` hook that runs a FlowSpec in a React app, on top of
[`@buildaharness/runtime`](../runtime/README.md).

```bash
npm install @buildaharness/react @buildaharness/runtime react
```

Version note: `@buildaharness/react` 0.2.0 depends on `@buildaharness/runtime` ^0.2.0, so the install above gives your app a second, older copy of the runtime unless you ask for the same range. It does not pass `harnessNodes` (see the runtime README); harness canvas nodes are pass-through here.

```tsx
import { useHarness } from '@buildaharness/react'

function Run({ spec }) {
  const { run, resume, abort, status, state, nodeStats, hitlPrompt } = useHarness(spec, { proxyUrl, authToken })
  // run({ topic: 'vector databases' }) starts a run; `status` is idle | running | paused | complete | error
}
```

## Options

| Option | Meaning |
|---|---|
| `proxyUrl`, `authToken` | The model proxy (`@buildaharness/proxy`), so no API key reaches the browser |
| `llmClient` | Replaces the client altogether (also useful in tests); takes precedence over the two above |
| `tools` | Tool definitions available to the flow |
| `memoryAdapters` | Storage for the flow's memory stores, by `store_id` |
| `functions` | Functions the flow's nodes may call |

## What it returns

| Field | Meaning |
|---|---|
| `run(triggerData?)` | Starts a run, aborting one in progress |
| `resume(nodeId, payload)` | Answers a human-in-the-loop breakpoint; the payload is validated against `hitlResumeSchema` |
| `abort()`, `reset()` | Stop the run (status `error`); return to `idle` |
| `status`, `state`, `error` | Where the run is, the latest flow state, and the failure |
| `nodeStats` | Per-node status, time and tokens; pass it to the canvas's `execStats` |
| `streamingTokens` | Text streamed so far, by node |
| `hitlPrompt`, `hitlResumeSchema` | What a paused run is asking |
| `events` | The run's `EventBus` (`null` before the first run) |
