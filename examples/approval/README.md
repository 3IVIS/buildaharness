# Add approval to an agent you already have

Each folder is one script that runs without an API key or a real model: `npm install && npm start`. Each shows an action
held for a person, applied once on approval, and refused when the state behind it has changed.

| Framework | Folder |
|:--|:--|
| LangGraph.js (also undo) | [langgraph](langgraph/) |
| Vercel AI SDK (also a spending cap) | [ai-sdk](ai-sdk/) |
| Mastra | [mastra](mastra/) |
| An MCP server tool | [mcp-server](mcp-server/) |

[built-in](built-in/) shows the same situations with the frameworks' own approval and no library.

The fingerprint covers the action's kind, its payload, `basis` and what was shown, so anything else that could change between
the question and the answer must go into `basis`.
