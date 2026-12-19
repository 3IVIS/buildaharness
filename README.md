<div align="center">

# Build A Harness

**Open-source parts for reliable AI agents, proven by three apps built from them.**

Approval bound to what was shown, undo, spend caps, untrusted-content handling, memory and verification.
Install the ones you need.

[![License](https://img.shields.io/badge/License-Apache%202.0-blue.svg)](https://opensource.org/licenses/Apache-2.0)
[![Version](https://img.shields.io/badge/version-v0.8.0-brightgreen.svg)](https://github.com/3IVIS/buildaharness/releases)
[![Status](https://img.shields.io/badge/status-public%20alpha-orange.svg)](https://github.com/3IVIS/buildaharness)
[![Tests](https://img.shields.io/badge/tests-13%2C665%20passing-brightgreen.svg)](#)
[![GitHub Stars](https://img.shields.io/github/stars/3IVIS/buildaharness?style=social)](https://github.com/3IVIS/buildaharness/stargazers)
[![PRs Welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)
[![Node.js](https://img.shields.io/badge/Node.js-18+-339933.svg?logo=node.js&logoColor=white)](https://nodejs.org/)

[English](README.md) · [中文](README_CN.md)

</div>

---

A harness is the **control layer** around an agent: the agent proposes, the harness decides what is allowed
to happen next, and evidence decides whether the result is accepted. This repository holds that layer as
libraries you can use one at a time, three apps built from them, and a visual canvas for drawing a harness
and compiling it to an agent framework.

| If you want to | Start here |
|:--|:--|
| Add approval, undo or a spend cap to your own agent | [The libraries](#1--the-libraries) |
| Use an assistant built this way | [The apps](#2--three-apps-built-from-the-libraries) |
| Describe an app and generate its code | [Build an app from shared parts](docs/app-from-parts/README.md) |
| Draw a harness and compile it to LangGraph, CrewAI, Mastra or MS Agent Framework | [The canvas](#3--draw-a-harness) |
| Build, run and check a small AI app in your browser, with your own key and no account | [The Studio](https://buildaharness.com/studio/) · [what it does today](docs/platform/README.md) |
| Put your approval, a spending limit and an audit record in front of an agent you did not build | [`bah gateway`](docs/platform/gateway.md) (the `bah` command is not released yet; it runs from this repository) |

Sites: [buildaharness.com](https://buildaharness.com) (libraries and developer docs) ·
[myaielia.com](https://myaielia.com) (the apps).

---

## 1 · The libraries

```bash
npm install @buildaharness/runtime
```

Hold an action until a person approves exactly what they were shown:

```ts
import { createApprovals, memoryStore } from '@buildaharness/runtime/approval'

const approvals = createApprovals({
  store: memoryStore(),
  kinds: {
    send_email: {
      parse: (raw) => raw,
      preview: async (p) => ({ shown: { summary: `Send to ${p.to}`, details: p.body, reversible: false }, basis: null }),
      apply: async (p) => send(p),
    },
  },
})

const pending = await approvals.stage('send_email', { to: 'a@example.com', body: 'Hello' })
// show pending.shown to the person, then:
await approvals.approve(pending.id, pending.fingerprint)   // runs once; a changed or stale fingerprint is refused
```

Record changes so they can be undone, without overwriting later edits:

```ts
import { createChangeLog, adapterLogStore } from '@buildaharness/runtime/changes'
import { InMemoryAdapter } from '@buildaharness/runtime'

const log = createChangeLog({ kind: 'edit', subject, store: adapterLogStore(new InMemoryAdapter(), { prefix: 'changes', retain: 50 }) })
const preview = await log.preview([{ id: 'notes.md', next: () => 'rewritten by the agent' }])
const { record } = await log.apply(preview, { label: 'agent edit' })
await log.undo(record.actionId)   // `subject` is your read / write / compare over files, rows or documents
```

| Package | What it holds |
|:--|:--|
| [`@buildaharness/runtime`](packages/runtime/README.md) | The shared parts that run in a browser or Node: approval, undo, spend cap, outside-text wrapping, web, mail, tool server, LLM clients, test kit |
| [`@buildaharness/harness`](packages/harness/README.md) | The 11-layer control loop: world model, control state, verification, recovery, experience store |
| [`@buildaharness/app-node`](packages/app-node/README.md) | The Node side of an app: settings, files, shell, command line |
| [`@buildaharness/app-generator`](packages/app-generator/README.md) | Writes a standalone TypeScript app from a design file |
| [`@buildaharness/app-exporter`](packages/app-exporter/README.md) | Writes a LangGraph, CrewAI or MS Agent Framework project from a design file (not every action can be exported) |
| [`@buildaharness/flow-spec`](spec/README.md) | The FlowSpec and design schemas |
| `@buildaharness/react` | A `useHarness()` hook over the runtime |
| [`@buildaharness/canvas`](packages/canvas/README.md) | The embeddable flow canvas |

Every shared part, with its inputs, outputs and failure behaviour, is listed in the
[part catalogue](docs/app-from-parts/parts.md) (or browse it at [buildaharness.com/parts](https://buildaharness.com/parts)).
The packages are at 0.x: a minor release can change behaviour.

---

## 2 · Three apps built from the libraries

| App | State | What it is |
|:--|:--|:--|
| **Aielia Chat** | available | A general assistant for multi-step work, in a terminal, a browser or a desktop app |
| **Aielia Write** | alpha | Write an article with the assistant beside it; claims are tracked against their sources and edits arrive as suggestions |
| **Aielia Email** | in development | Catch-up, to-dos, rules and filing for a mailbox, in the desktop app |

```bash
npx @buildaharness/aielia
```

First run walks you through picking a provider (OpenRouter, Anthropic or OpenAI) and pasting an API key,
which it checks before saving. Already logged in to the `claude` CLI? Skip the key with
`ASSISTANT_LLM_BACKEND=claude-cli npx @buildaharness/aielia`.

```ts
import { LLMClient } from '@buildaharness/runtime'
import { PersonalAssistant } from '@buildaharness/aielia'

const aielia = new PersonalAssistant({ llmClient: new LLMClient({ proxyUrl, authToken }) })

await aielia.turn('What time zone is Tokyo in?')
// { status: 'ok', reply: '…', riskLevel: 'LOW', stepsUsed: 1 }

await aielia.turn('Send an email to my boss saying I quit.')
// { status: 'needs_approval', reason: '…', riskLevel: 'HIGH' }  — nothing sent, no reply generated

await aielia.turn('Send an email to my boss saying I quit.', { approved: true })
// approved — proceeds and runs the harness normally
```

**[Try it in your browser → myaielia.com/try](https://myaielia.com/try)**: bring your own key (stored only
in your browser), or see the approval gate fire before you add one. **[Aielia Write →
myaielia.com/write](https://myaielia.com/write)** ([details](packages/chat-ui/README.md#aielia-write-write)).

### What the harness controls in Aielia

Anything that can't be undone (writing a file, running a command, sending an email) is staged for your
approval first. These are enforced in code, not asked for in a prompt:

- **Live per-tool-call ControlState gate** — every read-only tool call is checked against a per-turn
  `ControlState` *before* it runs (ALLOW / DENY / REQUIRE_APPROVAL), so a developing failure pattern can
  trip a real deny mid-turn.
- **Bounded jobs** (off by default; turn on the `batch_research` layer) — for an explicit list of items, each gets its own bounded sub-search, three dead ends
  in a row stop that item, a large batch asks for confirmation before it runs, and a hard per-turn ceiling
  caps total tool calls. Every item ends `found`, `not_found`, or `truncated_while_productive`.
- **Fail-safe risk classification** — a classifier error or unparseable response requires approval, never a
  silent default to low-risk.
- **Reviewer Pass** — a 3-lens review and output-contract validation run in the harness; the reviewer's
  findings revise a reply only when the opt-in reviewer-revision layer is on.
- **Typed fact provenance** — facts you state become durable memory; model-inferred facts are promoted only
  at high confidence, medium ones wait for `/memory confirm`, low ones stay in the session.
- **AnswerClaim** — replies distinguish "verified against evidence" from "could not be confirmed"; ask with `/why`.
- **Crash-safe mid-turn resume** — a turn that dies resumes from its last checkpoint.
- **Untrusted-content boundary** — web results and shell output are wrapped as data, not instructions.

Full write-up: [`packages/aielia/README.md`](packages/aielia/README.md). How it compares with other agents:
[myaielia.com/harness-comparison](https://myaielia.com/harness-comparison).

---

## 3 · Draw a harness

A workflow routes prompts from node to node. A **harness** governs belief,
permission, self-correction, and learning. Build A Harness delivers the complete
11-layer architecture as a visual builder. Compiled flows run through the Python adapter API; the harness nodes run in the TypeScript node service.

```
Canvas  →  flow.json  →  LangGraph · CrewAI · Mastra · MS Agent Framework  →  Langfuse
```

> The spec is the contract. The canvas is the editor. The adapters are the compilers.

| Simple Agent Loop | Full Harness — Implemented |
|:--|:--|
| Input / Caller | **Caller State** — constraints · clarification |
| ↓ | **World Model** — beliefs · contradictions · generation_id |
| LLM Call | **Reasoning** — evidence · hypotheses (4 sources) · VOI |
| ↓ | **Control** ← *key* — 5-tier resolver · ALLOW/DENY permission · NORMAL/CAUTIOUS/RECOVERY mode |
| Tool Call ↺ loop | **Planning** — task graph (6-state) · parallel concurrency |
| ↓ | **Execution** + **Verification** — VOI gate · 9 layers |
| Output | **Recovery** + **Memory** — 6 strategies · compression |
| | **Learning** — experience store · warm start *(optional)* |
| | **Output & Reviewer Pass** — contract · 3-lens review |
| *prompt in → answer out* | *29 nodes · 11 layers* |

<table>
<tr valign="top">
<td width="50%">

**Canvas & execution layer**
- ✅ Canvas with 29 node types (16 execution + 13 harness)
- ✅ 4 framework adapters — LangGraph, CrewAI, Mastra, MAF
- ✅ Langfuse observability — harness traces across all runtimes
- ✅ HITL pause/resume · REST / MCP / A2A deploy
- ✅ FlowSpec v1.0.0 — open, portable JSON format
- ✅ Process concepts — pre-seeded task graph scaffolds

</td>
<td width="50%">

**Reasoning & control layer**
- ✅ World model · typed beliefs · contradiction detection
- ✅ 5-tier control state resolver · deadlock detection
- ✅ Pre-execution review gate · 9-layer verification
- ✅ 6 named recovery strategies · typed failure library
- ✅ Experience store — cross-run structural reuse
- ✅ Adversarial reviewer pass · output contract validation

</td>
</tr>
</table>

The full node palette and schema-sync mechanics live in
[docs/nodes.md](docs/nodes.md); the field-level FlowSpec reference is
[docs/flowspec.md](docs/flowspec.md).

### Frameworks

All four runtimes compile from the same `flow.json` — no rewriting. `/compile`
checks the target runtime's actual capabilities first: a FlowSpec requiring
something the runtime doesn't support (durable checkpointing, token streaming)
fails fast with a clear error instead of silently degrading.

| Runtime | Language | HITL | Key integration |
|:--|:--|:--|:--|
| **LangGraph** | Python | `interrupt()` | `@observe` · harness child spans |
| **CrewAI** | Python | — | `context_from → Task.context` · tier-aware memory |
| **Mastra** | TypeScript | `suspend()/resume()` | Node.js sidecar |
| **MS Agent Framework** | Python | `_HitlPause` | `AgentGroupChat` native · OTel → Langfuse |

Compile: `POST /compile?runtime=langgraph`. Deploy as a **REST endpoint**,
**MCP tool**, or **A2A agent** in one step.

### Observability

Self-hosted **Langfuse** starts with `docker compose up` — no extra config.
Per-node child spans across all four runtimes, token/latency/cost per node via
LiteLLM, a live **View trace →** link in the canvas after each run, and managed
prompts via the Langfuse prompt API (`prompt_ref` on any `llm_call` node).

---

## Quick start

**Just want to try Aielia?** Nothing to clone:

```bash
npx @buildaharness/aielia          # terminal
# or open https://myaielia.com/try         # browser, bring your own key
```

**Drawing and compiling harnesses** needs the full stack (canvas, adapter API, node service
and Langfuse):

```bash
./scripts/setup-env.sh   # generate secrets, write .env
docker compose up        # start all 13 services
```

| Service | URL |
|:--|:--|
| Canvas | http://localhost:3000 |
| Adapter API | http://localhost:8000/health |
| Langfuse | http://localhost:3001 |

<details>
<summary>Without Docker</summary>

```bash
./scripts/setup-env.sh && source adapter/.venv/bin/activate
npm install && npm run dev        # canvas → localhost:3000
cd adapter && python main.py      # adapter → localhost:8000
```

Flows with harness nodes also need the node service (`NODE_SERVICE_URL` and `NODE_SERVICE_SECRET` on the adapter), and
`/memory/*` needs the memory service (`MEMORY_SERVICE_URL` and `MEMORY_SERVICE_KEY`): see
[docs/node-service-harness-api.md](docs/node-service-harness-api.md) and [docs/deployment.md](docs/deployment.md).

</details>

<details>
<summary>Running tests</summary>

```bash
npm test                                         # Vitest — schema, canvas store and every package
pytest adapter/tests/ -v                         # adapter unit + integration
pytest adapter/tests/test_maf_adapter.py -v     # MAF suite (43 tests)
```

</details>

> **New here?** Start with [docs/getting-started.md](docs/getting-started.md) · **Startup errors?** [docs/troubleshooting.md](docs/troubleshooting.md) · Real-time collaboration: [docs/collab.md](docs/collab.md) · On-prem / Kubernetes: [docs/deployment.md](docs/deployment.md)

---

## LLM providers

The assistant reaches a model directly (Anthropic, OpenAI, OpenRouter, or a
`claude` CLI login). The full stack routes every call through **LiteLLM** — add
the key to `.env`:

| Provider | Env var | Example models |
|:--|:--|:--|
| OpenAI | `OPENAI_API_KEY` | `gpt-4o`, `gpt-4o-mini` |
| Anthropic | `ANTHROPIC_API_KEY` | `claude-sonnet`, `claude-opus` |
| Ollama (local) | — | `mistral`, `qwen3`, `qwen2.5-coder` |

> **No API key?** Install [Ollama](https://ollama.com), run `ollama pull mistral`, then `./scripts/setup-ollama.sh` — tests all four frameworks with no paid account.

Full setup: [docs/llm-setup.md](docs/llm-setup.md)

---

## Embed the canvas

```bash
npm install @buildaharness/canvas
```

```tsx
import { BuildAHarnessCanvas } from '@buildaharness/canvas'
import '@buildaharness/canvas/styles.css'

<BuildAHarnessCanvas
  initialSpec={mySpec}
  onSpecChange={(updated) => save(updated)}
  execStats={runState.nodeStats}
  theme="dark"
/>
```

Full props reference: [`packages/canvas/README.md`](packages/canvas/README.md)

---

## Documentation

| | |
|:--|:--|
| [docs/README.md](docs/README.md) | Index of all documentation |
| [docs/getting-started.md](docs/getting-started.md) | Fresh clone → secrets → LLM → first run |
| [docs/app-from-parts/README.md](docs/app-from-parts/README.md) | Build an app from shared parts |
| [docs/nodes.md](docs/nodes.md) | The 29-node palette + schema-sync mechanics |
| [docs/flowspec.md](docs/flowspec.md) | FlowSpec v1.0.0 — all 29 node types, edges, fields |
| [docs/architecture.md](docs/architecture.md) | System design, service interactions, data flows — the 11 layers as implementations of 5 primitives (State, Evidence, Policy, Effect, Recovery) |
| [docs/api.md](docs/api.md) | REST API reference — compile, execute, deploy, HITL resume, memory |
| [docs/node-service-harness-api.md](docs/node-service-harness-api.md) | The node service that runs harness nodes for compiled flows |
| [docs/llm-setup.md](docs/llm-setup.md) | LLM provider setup — OpenAI, Anthropic, Ollama, custom |
| [docs/qdrant.md](docs/qdrant.md) | Qdrant vector store — seeding, collections, production |
| [docs/env-vars.md](docs/env-vars.md) | All environment variables across all services |
| [docs/collab.md](docs/collab.md) | Real-time collaboration — Yjs setup and internals |
| [docs/deployment.md](docs/deployment.md) | Docker, Helm, node and memory services, SSO/OIDC |
| [docs/troubleshooting.md](docs/troubleshooting.md) | Common startup errors |
| [docs/threat-model.md](docs/threat-model.md) | The assistant's trust boundaries + accepted non-goals |
| [SECURITY.md](SECURITY.md) | Supported versions + how to report a vulnerability |
| [CONTRIBUTING.md](CONTRIBUTING.md) | How to contribute |

---

<div align="center">

Apache 2.0 — see [LICENSE](LICENSE).

The Aielia apps and the myaielia.com site are covered by the [Terms of Use](https://myaielia.com/terms.html) and the [Privacy Policy](https://myaielia.com/privacy.html).

</div>
