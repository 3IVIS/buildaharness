# Note check: Mastra export

Written by buildaharness-export 0.4.0 from `design/note-check.app.json`. The input was the design, never the app's code, **so hand edits to a generated app reach no export**. Export again after changing the design.

## Flows

One runnable flow per action. An action with a decision is two flows: the plan flow ends with the plan and its fingerprint; the apply flow takes both and runs no model, so a repeated run cannot change what was shown.

| Flow | Action | What it is | Code |
|---|---|---|---|
| `check` | `check` | the action | `mastra/check.mjs` |
| `notes` | `notes` | the action | `mastra/notes.mjs` |

## Running it

The code steps are imported, not called over HTTP: there is no node service. They are TypeScript on the shared parts and are not published, so export with `--bundle` (from a checkout of buildaharness with its packages built) to have `host/mastra-steps.mjs` written beside the flows. Then, in the export folder:

```bash
npm install
export NOTECHECK_FOLDER=/path/to/the/folder
export OPENAI_API_KEY=...        # and OPENAI_BASE_URL for another endpoint
```

Each `mastra/<flow>.mjs` exports its workflow; register it with a `Mastra` instance and run it with `createRunAsync()`. A step that is missing from the steps module fails the flow.

Settings the steps read from the environment:

| Variable | What |
|---|---|
| `NOTECHECK_FOLDER` | the folder of the port `notes` (required) |
| `NOTECHECK_DATA_DIR` | where records are kept (default `./.note-check-data`) |

## Approving a decision

This design has no decision, so nothing in this export changes a file.

## What is not carried over

- **There is no spending cap.** The app stops at `budgetUsd`; an exported flow with a model call has none, and nothing here counts what is spent.
- No stop, progress or resume around the model calls, no settings screen, no command line and no app interface.
- The model is reached the way the compiled code does it (one OpenAI-compatible endpoint, model `gpt-6-luna`, the design's temperature, 0 when it names none), not through the app's backends.
- Batches run one at a time, whatever `concurrency` says. A framework's own SDK may retry a failed call (not checked).
- Support is `partial` for every part: the parts are claimed only as far as the cases that pass in this repository.

## Warnings

- There is no spending cap in the export: the app stops at "budgetUsd", an exported flow does not.
- The design lists exports ["langgraph"], which does not include mastra.

