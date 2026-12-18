# The platform

A browser-first way to **build** a small AI app from parts that are safe by default, **run** it, and **improve** it with evidence. A second path brings an agent you did not build under the same controls. This page says what a person can do today, how each part was checked, and what is not done. Nothing here is released: the Studio runs from this repository (`npm run dev`), and `bah` is not published.

## What you can do today

**The canvas is the home screen.** The Studio opens on the canvas with the whole app on it: each action is a lane, each step is drawn by the flow editor's own boxes, and marks show where a model is asked, an approval is waited for, or something changes. One row of controls sits above it (an action menu, Build, Ready-made apps, Cases, Compare, Import, Settings, Save). Everything else opens as a popup over the canvas, with a Close button and Escape, so the canvas is still there behind it: Build, Ready-made apps (a running app keeps going when its popup is closed), Cases (with Ask for a change and the export check), Compare, Import and the audit reader, and Settings (the design form and the parts list). Clicking a box opens that step's plain-words settings. The addresses named below (`#build`, `#compare`, `#import`, `#audit`, `#canvas`, `#run`) open the canvas with that popup showing, so each can be bookmarked or linked. **You edit the app on the canvas.** A parts palette on the left lists the app's own parts: drag one onto an action to add a step at the end of it, or press it to add it to the chosen action. Drag a step past its neighbour to reorder it. Draw an arrow from one step to another and the second runs right after the first. Select a step and press Delete to remove it. A design's flow is a line of steps (with if/else branches), not a free graph, so joining two steps puts one after the other; a step that sits inside a branch is edited in Settings. Every edit goes through the design's own operations, and the design checker runs on the result.

### Build

| You want to | Where | Notes |
|---|---|---|
| Describe an app in words | Studio `#build` "Describe an app" | A model drafts a design from parts; the design checker and a repair loop vet it; the plain-language summary says what it can do, what it asks first and what leaves your machine. Parts the model had to leave out are listed. Your key is held for the tab only. Nothing is applied or run until you say so. |
| Choose how careful it is | Same view | Safety levels are data: "Ask me first" is the default; the least careful level needs an explicit tick. |
| Read or edit a design | Studio `#design` | The design as parts, with the checker's messages. |
| See the design as a map | Studio `#design`, the "App map" at the top | One lane per action: boxes for the start, each step, each yes/no decision and the finish, with marks where a control acts (asks a model, waits for your approval, reads a folder, changes things and whether anything asks first), the spending cap and the providers above. Click a box for a plain-words inspector: what it does, what it is set to (changeable there), move or remove it. After the cases are run, an action with failing cases says so on its lane. "Add a step to <action>" takes you to the parts list. It is drawn from the design; the form below edits the same design. |
| Ask for a change in words | Studio `#design` "Ask for a change" | A model drafts the changed design from the current one, the design check tests it, and the differences are listed. Nothing is applied until you say so, and the previous design can be put back. Checked once live with a real model (rename the app and change its cap: exactly those two differences). |
| Draw or edit a flow on a canvas, with no account | Studio `#canvas` | Open a flow file, edit it, save it as a file or copy it as JSON; the work is kept in this browser. It is joined to an app's design one action at a time ("Edit this action's flow on the canvas" in the design view, then "Put it back in the design"), and Run, Deploy and Publish (they need a server) are not on this page. |
| Start from a template | Studio `#run` | Three ship: Document Intelligence, Note Check, Support Triage. |

### Run

| You want to | Where |
|---|---|
| Run an app in the tab with your own key; approve every change it wants to make (it changes the tab's copy of your files, never your folder) | Studio `#run` |
| See the trace, the spend against your cap, and what the app asks first | Studio `#run` |
| Keep a project in this browser, export it as one `.bah` file, open it again | Studio `#run`; the format is in [project-format.md](project-format.md) |
| Open a project someone shared as a link | Studio `#run` "Open from a link" | The `.bah` is fetched in the tab (https only, 32 MB at most, no credentials sent) and read, never run on opening; the server must allow other sites to read it, otherwise download it and use "Open a project". A project that is not a template opens in the design view, where its cases run in the tab. No accounts are involved. |
| Run it on your machine, on real folders | `bah run <project>` ([bah.md](bah.md)); not published yet |

### Improve

| You want to | Where | Notes |
|---|---|---|
| See what could go wrong, step by step | Studio `#run` "What could go wrong" | Read from each part's own description: what it changes, whether it asks first, how it fails. |
| Run a design's cases with a pretend model | Studio (Run all cases; the design view) and `bah test` | The design is compiled in the tab and run in a sandboxed worker with no network and a time limit. Designs with hand-written code are refused in the tab. |
| Compare two versions by what a change does to the cases | Studio `#compare` and `bah compare` | The first version's cases run on both; the view lists the cases a change breaks or fixes. Two versions of one app, not two different apps. |
| Get more cases | Studio design view "Suggest cases" | A model proposes scenarios only; the design is run on each and what it did is recorded for you to keep or drop. A kept case records today's behaviour: it catches a later change, it does not prove the behaviour right. |
| See how a real model does on the cases | `bah measure <project>` | Runs the cases with a real model (the `claude` command on your machine: your own login, no key) several times each and reports how often its decisions and outcomes match the recorded ones and each other, with intervals, calls and cost. See [bah.md](bah.md). |

### Bring an agent you did not build

`bah gateway` (HTTP) and `bah gateway mcp` (in front of an MCP server) put your approval, a spending limit and an audit file in front of an existing agent's tool calls; there is a Python client. The Studio's `#audit` view reads the audit file from your disk. See [gateway.md](gateway.md). It governs only the calls that pass through it.

## How it was checked

- Unit and integration tests in CI, including a real-browser Studio script (50+ checks in Chromium, run in CI as `studio-e2e`, also run by hand in Firefox and WebKit): `node scripts/build-templates.mjs && npx vite build --outDir /tmp/studio-dist && node scripts/studio-evidence.mjs /tmp/studio-dist` (`BROWSER=firefox` or `webkit` for the others). Screenshots are in [evidence/](evidence/).
- Real-model checks through the `claude` command (no key, cents): the architect drafts valid designs (and failed without an example design, which is fixed), a model proposes valid scenarios, `bah measure` ran on Support Triage (15 runs, $0.019, all equal to the recorded ones), and Claude Code ran as the existing agent behind the gateway (allow, deny and ask with no terminal, which found and fixed a crash).
- The third template, Support Triage, was made with the platform's own pieces: its design was drafted by the architect from one sentence and read by a person; its five cases were proposed by a model, run on the app and read and kept.

## What is not done

- **Not hands-on in Safari**, and no other provider (OpenAI, OpenRouter, DeepSeek) has been tried live; cost per proposal is not measured.
- **`bah` is not installable** yet (no installer, no update check, no desktop shell, no OS keychain: it reads keys from the environment).
- **Chat apps' cases run (in the tab, `bah test`, `bah measure`) but you cannot talk to a chat app in the Studio**: it has no chat view yet, so the chat examples are not templates. A design that leaves files for a person to write (a chat app's hooks, a custom step) is run with stand-ins for them; when a case fails, the Studio and `bah test` say that the stand-ins may be the reason (the ticket-desk example is such a design).
- **Hand-written steps are not run in the tab.** The sandbox is a guard, not a proof of containment.
- **The gateway** has been tried with one agent and one tool server set up by its author; spend control there is an estimate you give per tool, not the agent's real cost.
- **No accounts, sharing, sync or hosted runs.** The Studio stays account-free for now.
- **Measurements are small samples** and the report says so; no reliability figure is claimed for any app.

## The documents

| Document | What it covers |
|---|---|
| [project-format.md](project-format.md) | The portable project: a folder, also one `.bah` file; safety levels as data |
| [capabilities.md](capabilities.md) | What each part can do in the browser, locally and remotely, and why |
| [bah.md](bah.md) | `bah`: inspect, test, run, compare, measure, pack, unpack, doctor, gateway |
| [gateway.md](gateway.md) | The gateway: policy, approval, limits, audit; HTTP, MCP and Python; the real-agent run |
| [browser-run-spike.md](browser-run-spike.md) | The spike that showed a generated app runs in a tab |
| [in-browser-compile-spike.md](in-browser-compile-spike.md) | The spike that showed a design can be compiled and its cases run in the tab |
| [templates.md](templates.md) | What a template must be, how to make one, the checks before it is added |
| [evidence/](evidence/) | Screenshots from the real-browser runs of the Studio |
