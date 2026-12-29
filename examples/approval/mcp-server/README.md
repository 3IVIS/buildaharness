# MCP server tool: ask the person, then run what was shown

The `set_price` tool stages the change and returns `inputRequired`, so the host asks the person. The pending id and fingerprint travel in signed `requestState`. There is no `approve` tool for a model to call. Built on `@modelcontextprotocol/server` 2.x.

**No API key, no real model call:** there is no model at all. A real MCP `Client` calls the tool in-process through `createMcpHandler`, and its elicitation handler answers "yes" in place of a person.

## Run

```bash
npm install && npm start
```

## Output

From a clean install (Node 22.16.0):

```
> start
> node index.mjs

1. Action held
   person is asked: Price of mug: 12 -> 15
   price meanwhile still: 12
2. Approval applies it once
   result: applied | price now: 15
   same approval again: refused unknown
3. A changed state is refused
   person is asked: Price of mug: 15 -> 18
   price meanwhile still: 15
   meanwhile currency -> USD
   result: refused: changed | price still: 15
```

## What this does not protect against

- **The host is trusted to ask a real person.** A host that auto-accepts elicitation, or is controlled by an attacker, approves everything. If you cannot trust the host, approve through a channel of your own instead.
- A host without elicitation support gets an error and nothing changes. A 2025-era client on stateless HTTP also gets that error. A 2025-era client on a persistent connection was asked and worked in a test with `InMemoryTransport`; a stdio process was not tested.
- The signing key is random per process. With several instances, use a shared key and a shared approval store.
- The fingerprint covers `kind`, `payload` and `basis` only, **not** the preview text. Any outside state that must not change belongs in `basis`. State you leave out can change without the approval being refused. (This describes 0.5.1, which the example pins; the next runtime release also covers the preview text.)
- There is a gap between the last check and the write. If other writers exist, make the write itself conditional (a version column, `If-Match`) and throw `NotAppliedError` when it fails.
- Everything here is in memory. After a restart, held actions are gone. `fileStore` keeps them on disk.
- Nothing checks who is approving. Authentication and authorisation are yours.
- A tool that is not routed through an approval kind is not held at all.
