# What built-in approval checks

Four scripts that use only the frameworks' own approval, with no Build A Harness code. They show why the other examples in
this folder bind an approval to the state behind it. No API key, no real model call.

```bash
npm install && npm start
```

| Script | What happens |
|:--|:--|
| `ai-sdk-state.mjs` | Signed approvals on. The order is refunded elsewhere while the person decides; the approved refund still runs |
| `ai-sdk-subagent.mjs` | The approval policy is on the parent. A subagent's tool runs without asking, unless the tool checks for itself |
| `langgraph-state.mjs` | The customer's plan changes while the graph waits at `interrupt()`; the approved write still runs |
| `mastra-state.mjs` | Approval bound to the tool name and arguments, as Mastra's guide shows. The files change; the approved delete still runs |

None of these is a bug. Each framework checks the call that was approved, and cannot know which of your data the answer
depended on. Checking that is the application's job: do it in the tool, by hand or with the library.

Run on 1 January 2027 with the versions in `package.json`.
