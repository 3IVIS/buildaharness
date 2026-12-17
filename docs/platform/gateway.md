# bah gateway: governing an agent you did not build

`bah gateway` is a small local service an existing agent (or a thin wrapper around its tools) asks **before each tool call**. It decides allow or deny from a policy you write, asks you at the terminal when the policy says "ask", stops everything once a spending cap is reached, and writes one audit line per call.

```
bah gateway --policy policy.json --audit audit.jsonl
Gateway listening on http://127.0.0.1:8123
Bearer token: <printed once>
```

Policy (data):

```json
{ "default": "ask", "tools": { "read_file": "allow", "run_shell": "deny" }, "capUsd": 2 }
```

| Call | What it does |
|---|---|
| `POST /v1/tool-calls` `{agent, tool, input}` | Answers `{decision: "allow" \| "deny", reason, id}`. Waits for you when the verdict is `ask`; an unanswered question is denied after `--timeout` seconds (default 120). |
| `POST /v1/usage` `{costUsd}` | Adds to the spending total. Once the total reaches `capUsd`, every call is denied with that reason. |
| `GET /v1/status` | The total, the cap, and counts of calls, allowed and denied. |

Every request needs `Authorization: Bearer <token>`. It listens on 127.0.0.1 only. The audit line holds the time, agent, tool, a truncated input (withheld entirely if it looks like it holds a secret), the policy verdict, the decision and the reason.

## In front of an MCP server

```
bah gateway mcp --policy policy.json --audit audit.jsonl -- npx some-mcp-server
```

Point the agent at this command instead of the server. It starts the server and passes the MCP messages (stdio, one JSON message per line) through unchanged, except a `tools/call`: that is put to the gateway first. A denied call is answered to the agent as a tool error ("Not run: the gateway denied this tool call") and never reaches the server. Questions are asked on your terminal (`/dev/tty`), not on the MCP channel; with no terminal, a call the policy leaves to you is denied. Notes go to stderr. The spending cap is not fed in this mode (there is no usage report on the MCP channel); use the HTTP form for that.

## From Python

`packages/bah/python/bah_gateway.py` (standard library only) asks the gateway before a function runs:

```python
from bah_gateway import Gateway, Denied, governed
gateway = Gateway()                       # BAH_GATEWAY_URL and BAH_GATEWAY_TOKEN from the environment

@governed(gateway, tool="write_file")     # runs only if the gateway allows the call; otherwise raises Denied
def write_file(path, text): ...

gateway.report_cost(0.012)                # dollars spent on a model call; the gateway enforces the cap
```

A gateway that cannot be reached **denies** the call (fail closed), which is the opposite of the Aielia tool gate (defence in depth over real boundaries, fail open): here the gateway is the control, so a missing one must not mean "allowed".

**Reading the audit.** The Studio's `#audit` view opens the audit file from your disk (read in the tab, sent nowhere) and shows the totals, a table per tool and every call with its reason.

**What this is not.** It governs the calls routed through it. It cannot instrument arbitrary agent code, stop a tool the agent runs some other way, or undo a change (it records what was allowed; undo needs a reversible tool).  Whether an existing agent can be governed in under an hour is a measurement still to be made with a real agent.
