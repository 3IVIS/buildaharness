# Add approval to an agent you already have

Each folder is one script that runs without an API key or a real model: `npm install && npm start`. Each shows an action
held for a person, applied once on approval, and refused when the state behind it has changed.

| Framework | Folder |
|:--|:--|
| LangGraph.js (also undo) | [langgraph](langgraph/) |
| Vercel AI SDK (also a spending cap) | [ai-sdk](ai-sdk/) |
| Mastra | [mastra](mastra/) |
| An MCP server tool | [mcp-server](mcp-server/) |

The fingerprint covers the action's kind, its payload and `basis`, so anything outside that could change between the
question and the answer must go into `basis`. From the runtime release after 0.5.x (these examples pin 0.5.1) it also
covers what was shown, so a changed preview is refused too.

`npm install` currently reports a high-severity advisory for `zod` 3, which `@buildaharness/runtime` depends on
([GHSA-mrhx-c7xc-m3w5](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5)).
