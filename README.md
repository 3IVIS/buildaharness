<div align="center">

# Build A Harness

**Build, run and check small AI apps in your browser, with controls you can see: approval before changes, undo, spending caps.**

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Version](https://img.shields.io/badge/version-v0.8.0-brightgreen.svg)](https://github.com/3IVIS/buildaharness/releases)
[![Status](https://img.shields.io/badge/status-public%20alpha-orange.svg)](https://github.com/3IVIS/buildaharness)
[![Tests](https://img.shields.io/badge/tests-15%2C000%2B-brightgreen.svg)](#)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

**[Open the Studio →](https://buildaharness.com/studio/)** · **[Use the Aielia apps →](https://myaielia.com)** · [English](README.md) · [中文](README_CN.md)

</div>

---

An AI app that can act (move files, send mail, spend money) needs a layer around the model that decides what is
allowed to happen next. That layer is a **harness**. Here it is a set of shared, tested parts: approval bound to
the action a person was shown, undo, spend caps, untrusted-text handling, memory and verification. [What they guarantee and where they stop](packages/runtime/README.md#what-the-safety-parts-guarantee-and-where-they-stop). You can use
them in a browser Studio, as libraries, or in front of an agent you already have.

## An approval that notices the facts changed

Most approval steps check that the tool and its arguments are the ones approved. This one also checks that the facts behind
the question still hold. From the [Vercel AI SDK example](examples/approval/ai-sdk/), which runs without a key:

```
3. A changed state is refused
   shown: Refund 10 on o2 (already refunded: 0)
   meanwhile refunded elsewhere: 85
   result: refused changed | refunded: 85
```

With the SDK's own approval and no library, [the same refund goes through](examples/approval/built-in/).
Examples for [LangGraph.js, Vercel AI SDK, Mastra and MCP](examples/approval/); `npm install @buildaharness/runtime` to
[use it in your own code](#use-the-libraries).

[![Aielia Chat asks before it sets three reminders, then lists what it did, each with Undo](docs/assets/chat-approval.gif)](https://myaielia.com/chat/)

<sub>Aielia Chat, built from these parts: a recorded sample you can click through <a href="https://myaielia.com/chat/">without a key</a>.</sub>

## Try it now: no install, no account

Open the **[Studio](https://buildaharness.com/studio/)**. It opens on a sample app drawn as a canvas: one lane per
thing the app can do, a marker wherever it asks a model, waits for your approval or changes something.

[![The Studio: a sample app drawn as a canvas, one lane per action](docs/platform/studio-home.png)](https://buildaharness.com/studio/)

1. **Look around.** Switch sample apps, click a step, press **Check** to see what could go wrong, in plain words.
2. **Add your model key** (OpenRouter, Anthropic, OpenAI or DeepSeek; [how to get one](https://buildaharness.com/get-a-key/openrouter)). It stays in the tab's memory: never stored, never in the address.
3. **Run it on your own documents.** It asks before it changes anything, starts no new model call once your spending cap is reached, and shows what happened.
4. **Change it.** Describe an app or a change in words, or drag parts onto the canvas. Save it as one `.bah` file.

Runs entirely in your browser tab. No accounts, sharing or hosted runs yet. [What works today and what does not](docs/platform/README.md).

## Which part is for me?

| You want to | Go to |
|:--|:--|
| Build and check a small AI app without installing anything | [The Studio](https://buildaharness.com/studio/) |
| Add approval, undo or a spend cap to your own agent code | [Libraries](#use-the-libraries) · [examples for LangGraph.js, Vercel AI SDK, Mastra and MCP](examples/approval/) |
| Put approval, a spending limit and an audit record in front of an agent you did not build | [`bah gateway`](docs/platform/gateway.md) (the `bah` command is not released yet; it runs from this repository) |
| Generate a standalone app from a design file, or export it to LangGraph / CrewAI / MS Agent Framework | [Build an app from shared parts](docs/app-from-parts/README.md) |
| Draw a flow and compile it for LangGraph, CrewAI, Mastra or MS Agent Framework | [Getting started](docs/getting-started.md) (needs the full stack: `docker compose up`) |
| Give your agent memory that shows where each memory came from | [`@buildaharness/memory`](packages/memory/README.md) (early release): a library, an MCP server and a REST server |
| Use an assistant built this way | `npx @buildaharness/aielia` ([Aielia](https://myaielia.com)) |

## Memory on its own

[`@buildaharness/memory`](packages/memory/README.md) can be used separately: add it to any agent or app without adopting
anything else here. It remembers what was said and done, shows where each memory came from, and forgets on request. Use it
as a library, an MCP server or a REST server.

```bash
npm install @buildaharness/memory
```

## Use the libraries

```bash
npm install @buildaharness/runtime
```

Hold an action until a person approves it, and refuse the approval if the action changes afterwards:

```ts
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'

type Email = { to: string; body: string }
const send = async (email: Email) => console.log('sent to', email.to) // your own function

const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    send_email: {
      parse: (raw: unknown) => raw as Email, // check it for real in your app
      preview: async (p: Email) => ({ shown: { summary: `Send to ${p.to}`, details: p.body, reversible: false }, basis: null }),
      apply: async (p: Email) => send(p),
    },
  },
})

const pending = await approvals.stage('send_email', { to: 'a@example.com', body: 'Hello' })
console.log('show the person:', pending.shown.summary)
const result = await approvals.approve(pending.id, pending.fingerprint) // runs once; a changed or stale fingerprint is refused
console.log(result.status)
```

The fingerprint covers the action's kind, its payload, `basis` and what was shown (summary, details, warnings,
reversibility and items). Put state that must not change into `basis`, and keep the preview's words stable: a preview with a
clock or a random id in it can never be approved.

| Package | What it holds |
|:--|:--|
| [`@buildaharness/runtime`](packages/runtime/README.md) | The shared parts, in a browser or Node: approval, undo, spend cap, outside-text wrapping, web, mail, LLM clients, test kit |
| [`@buildaharness/harness`](packages/harness/README.md) | The 11-layer control loop: world model, control state, verification, recovery |
| [`@buildaharness/app-generator`](packages/app-generator/README.md) · [`app-exporter`](packages/app-exporter/README.md) | A standalone TypeScript app, or a LangGraph / CrewAI / MS Agent Framework project, from a design file |
| [`@buildaharness/canvas`](packages/canvas/README.md) | The embeddable flow canvas |
| [`@buildaharness/memory`](packages/memory/README.md) | Agent memory: a record of what was said and done, and memories worked out from it, with approval, history and forgetting. [Usable on its own](#memory-on-its-own). 0.3, early |
| [`@buildaharness/aielia`](packages/aielia/README.md) | The assistant, as a library |

Every shared part, with inputs, outputs and failure behaviour, is in the [part catalogue](https://buildaharness.com/parts).
Packages are at 0.x: a minor release can change behaviour.

## Documentation

[All documentation](docs/README.md) · [The Studio today](docs/platform/README.md) · [Getting started](docs/getting-started.md) ·
[Architecture](docs/architecture.md) · [Troubleshooting](docs/troubleshooting.md) · [Threat model](docs/threat-model.md) · [Security](SECURITY.md) ·
[Contributing](CONTRIBUTING.md)

Sites: [buildaharness.com](https://buildaharness.com) · [myaielia.com](https://myaielia.com) (the Aielia apps).

---

<div align="center">

Apache 2.0 — see [LICENSE](LICENSE).

The Aielia apps and the myaielia.com site are covered by the [Terms of Use](https://myaielia.com/terms.html) and the [Privacy Policy](https://myaielia.com/privacy.html).

</div>
