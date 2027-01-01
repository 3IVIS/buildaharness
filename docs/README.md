# Documentation

## Start here

| Page | For |
|---|---|
| [getting-started.md](getting-started.md) | Run the assistant, or the full stack, from a fresh clone |
| [app-from-parts/README.md](app-from-parts/README.md) | Build an app from the shared parts, starting from a design file |
| [app-from-parts/parts.md](app-from-parts/parts.md) | Every shared part: inputs, outputs, failure behaviour, support (generated) |
| [architecture.md](architecture.md) | How the libraries, apps, canvas, adapters and harness fit together |

## The Studio and the platform

| Page | For |
|---|---|
| [platform/README.md](platform/README.md) | What a person can do in the Studio today (build, run, improve an app; bring an agent under the same controls), how it was checked, what is not done |
| [platform/templates.md](platform/templates.md) | The sample apps, and how to make one |
| [platform/project-format.md](platform/project-format.md) | The portable project (`.bah`) |
| [platform/bah.md](platform/bah.md) · [platform/gateway.md](platform/gateway.md) | The `bah` command and the gateway for an agent you did not build |
| [platform/capabilities.md](platform/capabilities.md) | What each part can do in the browser, locally and remotely |

## Packages

[runtime](../packages/runtime/README.md) · [harness](../packages/harness/README.md) ·
[app-node](../packages/app-node/README.md) · [app-generator](../packages/app-generator/README.md) ·
[app-exporter](../packages/app-exporter/README.md) · [react](../packages/react/README.md) ·
[canvas](../packages/canvas/README.md) · [proxy](../packages/proxy/README.md) ·
[compiler](../packages/compiler/README.md) · [node-service](../packages/node-service/README.md) ·
[memory](../packages/memory/README.md) · [memory-service](../packages/memory-service/README.md) · [nodes](../packages/nodes/README.md) ·
[aielia](../packages/aielia/README.md) · [chat-ui](../packages/chat-ui/README.md) ·
[desktop](../packages/desktop/README.md) · [flow-spec](../spec/README.md)

## FlowSpec, canvas and server

| Page | For |
|---|---|
| [flowspec.md](flowspec.md) | The FlowSpec reference |
| [nodes.md](nodes.md) | The node palette |
| [api.md](api.md) | The adapter REST API |
| [node-service-harness-api.md](node-service-harness-api.md) | The node service's harness API |
| [llm-setup.md](llm-setup.md) | Model providers |
| [env-vars.md](env-vars.md) | Environment variables |
| [deployment.md](deployment.md) | Docker, Helm, SSO/OIDC |
| [collab.md](collab.md) | Real-time collaboration |
| [qdrant.md](qdrant.md) | The vector store |
| [plan-visualization.md](plan-visualization.md) | The plan graph view |
| [troubleshooting.md](troubleshooting.md) | Common start-up errors |

## Security, tests and records

| Page | For |
|---|---|
| [threat-model.md](threat-model.md) · [../SECURITY.md](../SECURITY.md) | Trust boundaries; reporting a vulnerability |
| [tests-and-scripts.md](tests-and-scripts.md) | The test suites and scripts |
| [../CONTRIBUTING.md](../CONTRIBUTING.md) | How to contribute |
| [stats.md](stats.md) | Repository counts (generated) |

## History

Records of the move from Python to TypeScript, kept because code and CI still refer to them. They do not describe
the current system: [service-mode-differences.md](service-mode-differences.md),
[retire-local-mode-plan.md](retire-local-mode-plan.md),
[../HARNESS_PY_VS_TS_MISMATCHES.md](../HARNESS_PY_VS_TS_MISMATCHES.md),
[../scripts/harness-conformance/README.md](../scripts/harness-conformance/README.md),
[harness_benchmark_report.md](harness_benchmark_report.md) (figures for the deleted Python loop).
