# Document triage: LangGraph export

Written by buildaharness-export 0.2.0 from `design/doc-triage.app.json`. The input was the design, never the app's code, **so hand edits to a generated app reach no export**. Export again after changing the design.

## Flows

One runnable flow per action. An action with a decision is two flows: the plan flow ends with the plan and its fingerprint; the apply flow takes both and runs no model, so a repeated run cannot change what was shown.

| Flow | Action | What it is | Code |
|---|---|---|---|
| `review` | `review` | the action | `langgraph/review.py` |
| `list` | `list` | the action | `langgraph/list.py` |
| `plan_move` | `move` | plans the decision and stages it | `langgraph/plan_move.py` |
| `apply_move` | `move` | applies the decision as shown, after approval | `langgraph/apply_move.py` |
| `plan_undo` | `undo` | plans the decision and stages it | `langgraph/plan_undo.py` |
| `apply_undo` | `undo` | applies the decision as shown, after approval | `langgraph/apply_undo.py` |

## Running it

The steps are TypeScript on the shared parts, and are not published. Export with `--bundle` (from a checkout of buildaharness with its packages built) to have `host/host.mjs`, `service/service.mjs` and the Python client written beside the flows; or bundle `host/host.ts` with esbuild and take the node service from `packages/node-service` yourself.

The generated Python calls the node service for every code step and asks the model itself. Run a flow inside the service, with the Python client importable:

```bash
export DOCTRIAGE_FOLDER=/path/to/the/folder
export OPENAI_API_KEY=...        # and OPENAI_BASE_URL for another endpoint
PYTHONPATH=service/python node service/service.mjs run --registry host/host.mjs --data .data -- \
  python langgraph/review.py
```

Settings the steps read from the environment:

| Variable | What |
|---|---|
| `DOCTRIAGE_FOLDER` | the folder of the port `docs` (required) |
| `DOCTRIAGE_DATA_DIR` | where records and pending decisions are kept (default `./.doc-triage-data`) |

## Approving a decision

Nothing moves until a person approves, and the person is the operator of the node service:

1. Run the plan flow. It stages the plan and returns `pendingId` and `fingerprint`.
2. Run the apply flow with both. Its step needs approval, so it fails the first time and records what is waiting.
3. `node service/service.mjs approvals` shows it; `approve <id>` (or `deny <id>`) decides.
4. Run the apply flow again with `BUILDAHARNESS_RUN_ID=<id from the error>`. A file that changed since the plan was shown is refused (`status: refused`), and nothing is moved.

## What is not carried over

- **There is no spending cap.** The app stops at `capUsd`; an exported flow with a model call has none, and nothing here counts what is spent.
- No stop, progress or resume around the model calls, no settings screen, no command line and no app interface.
- The model is reached the way the compiled code does it (one OpenAI-compatible endpoint, model `gpt-6-luna`, the design's temperature, 0 when it names none), not through the app's backends.
- Batches run one at a time, whatever `concurrency` says. A framework's own SDK may retry a failed call (not checked).
- Support is `partial` for every part: the parts are claimed only as far as the cases that pass in this repository.

## Warnings

- There is no spending cap in the export: the app stops at "capUsd", an exported flow does not.

