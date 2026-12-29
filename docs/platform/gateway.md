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

Any other key is refused, so a misspelled limit cannot be dropped without a word. A call waiting for your answer counts
towards both limits, one answer decides one question, and anything typed before a question is shown is ignored.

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

The proxy sends the server only what it could read and judge: a line that is not JSON, a batch, or a tool call without an
id and a name is refused and not sent.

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

## Tried with a real agent (2026-12-18)

Claude Code (`claude -p`, the person's own login) was run as the existing agent, with a small MCP server of two tools (`read_note`, `write_note`) behind `bah gateway mcp`. The agent's MCP config:

```json
{"mcpServers":{"notes":{"command":"node","args":["<bah>/cli.js","gateway","mcp","--policy","policy.json","--audit","audit.jsonl","--","node","notes-server.mjs"]}}}
```

with `claude -p --mcp-config mcp.json --strict-mcp-config --allowedTools mcp__notes__read_note,mcp__notes__write_note "..."`.

- Policy `read_note: allow, write_note: deny`: the read ran, the write never reached the server, the agent told the person the gateway denied it, and `audit.jsonl` holds both decisions.
- Policy `write_note: ask` with no terminal to ask on (the run had no `/dev/tty`): the call is denied as "declined by the person, or not answered". **This found a defect**: the proxy used to die with an unhandled terminal error, and the agent saw "Connection closed" with nothing in the audit. Fixed (`askOnTerminal`: any failure to ask is a no; tested).

What this does not show: the run took minutes, not an hour of setup for a stranger; it was one agent, one tool server, two tools; spend control is not in this path (an MCP call carries no cost, so the cap applies to costs reported over the HTTP endpoint only). The exit test of the plan (an agent the owner chooses, set up by someone who did not build the gateway, in under an hour) is still open.

## Limits for calls that carry no cost

A tool call (an MCP call in particular) says nothing about money, so the cap in the policy could only be reached by an agent that reports its own spending over HTTP. Two policy fields give the MCP path a limit of its own:

```json
{"default": "ask", "tools": {"search": "allow"}, "capUsd": 1, "callCostUsd": {"search": 0.02}, "maxCalls": 50}
```

- `callCostUsd`: what each allowed call of a tool is **assumed** to cost, in dollars. It is your estimate, not a measurement; it is added to the total when the call is allowed and written in the audit as `chargedUsd`. A call that would take the total past `capUsd` is denied before it runs.
- `maxCalls`: at most this many allowed calls in all; the next is denied ("the limit of n calls is reached"). Denied calls do not count.

Tried with Claude Code over MCP (2026-12-18, `maxCalls: 1`, `read_note` assumed at $0.05): the read was allowed and charged, the write was denied with the limit as the reason, the audit holds both, and the agent told the person why the write did not happen. These limits govern only calls that pass through the gateway; the real cost of the agent's own model calls is not seen by it.
