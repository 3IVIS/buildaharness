# The platform

A browser-first way to **build** a small AI app from parts that are safe by default, **run** it, and **improve** it with evidence. A second path brings an agent you did not build under the same controls. This page says what a person can do today, how each part was checked, and what is not done. The Studio is in alpha at [buildaharness.com/studio](https://buildaharness.com/studio/) (or runs from this repository with `npm run dev`); `bah` is not published.

## What you can do today

**The canvas is the home screen.** The Studio opens on the canvas with the whole app on it: the app's name and how many actions it has at the top, then each action as a lane, each step drawn by the flow editor's own boxes, with marks showing where a model is asked, an approval is waited for, or something changes. A parts palette sits beside it (drag a part onto an action, or press it; each part is described at [buildaharness.com/parts](https://buildaharness.com/parts)). One row of controls sits above it: the **app menu** (the app's name: New app, Sample apps, Describe an app in words, Open the flow editor, Open a design file, Save, Compare versions, Import an agent), the **action menu**, **Check** (the problems, the cases, Ask for a change and the export check, with the number of problems on it), **Model key** (reads "Model key: set" once a key is held) and **Settings** (the design form). **Sample apps** opens a popup that puts another sample on the canvas at once and asks for nothing. What an app needs before it can run (a model key, documents) is one line above the canvas ("Not set up yet: …", only what blocks a run) that opens the app's own popup, **Set up and run <app>** (model, documents, run, cases, code). **Model key** takes a provider (Anthropic, OpenAI, OpenRouter or DeepSeek), says how to get a key for it, can test the key, and holds it in memory for the tab only: it is never written to storage or put in an address. Everything else opens as a popup over the canvas, with a Close button and Escape, so the canvas is still there behind it; a running app keeps going when its popup is closed. Clicking a box opens that step's plain-words settings. The addresses named below (`#apps`, `#key`, `#build`, `#compare`, `#import`, `#audit`, `#canvas`, `#run`, `#run/<app>`) open the canvas with that popup showing, so each can be bookmarked or linked; `#run/<app>` also puts that sample on the canvas.

### Build

| You want to | Where | Notes |
|---|---|---|
| Describe an app in words | Studio `#build` "Describe an app" | A model drafts a design from parts; the design checker and a repair loop vet it; the plain-language summary says what it can do, what it asks first and what leaves your machine. Parts the model had to leave out are listed. Your key is held for the tab only. Nothing is applied or run until you say so. |
| Choose how careful it is | Same view | Safety levels are data: "Ask me first" is the default; the least careful level needs an explicit tick. |
| Read or edit a design | Studio `#design` | The design as parts, with the checker's messages. |
| See the design as a picture | The Studio's home screen, the canvas | One lane per action: the canvas's own boxes for the start, each step and the finish, with marks where a control acts (asks a model, waits for your approval, reads a folder, changes things and whether anything asks first), the spending cap and the providers above. Click a box for a plain-words inspector: what it does, what it is set to (changeable there), move or remove it. After the cases are run, an action with failing cases says so on its lane. "Add a step to <action>" takes you to the parts list. It is drawn from the design; the form below edits the same design. |
| Ask for a change in words | Studio `#design` "Ask for a change" | A model drafts the changed design from the current one, the design check tests it, and the differences are listed. Nothing is applied until you say so, and the previous design can be put back. Checked once live with a real model (rename the app and change its cap: exactly those two differences). |
| Draw or edit one flow as a file (the flow editor), with no account | Studio `#canvas`, or the app menu's "Open the flow editor…" | Open a flow file, edit it, save it as a file or copy it as JSON; the work is kept in this browser. It is joined to an app's design one action at a time ("Edit this action's flow in the flow editor" in Settings, then "Put it back in the design"), and Run, Deploy and Publish (they need a server) are not on this page. |
| Start from a sample app | Studio app menu, "Sample apps…" (`#apps`) | Three ship: Document Intelligence, Note Check, Support Triage. |

### Run

| You want to | Where |
|---|---|
| Run an app in the tab with your own key; approve every change it wants to make (it changes the tab's copy of your files, never your folder) | Studio, the app's popup (`#run`) |
| See the trace, the spend against your cap, and what the app asks first | Studio, the app's popup (`#run`) |
| Keep a project in this browser, export it as one `.bah` file, open it again | Studio, the app's popup (`#run`); the format is in [project-format.md](project-format.md) |
| Open a project someone shared as a link | Studio, the app's popup (`#run`), "Open from a link" | The `.bah` is fetched in the tab (https only, 32 MB at most, no credentials sent) and read, never run on opening; the server must allow other sites to read it, otherwise download it and use "Open a project". A project that is not a template opens in the design view, where its cases run in the tab. No accounts are involved. |
| Run it on your machine, on real folders | `bah run <project>` ([bah.md](bah.md)); not published yet |

### Improve

| You want to | Where | Notes |
|---|---|---|
| See what could go wrong, step by step | Studio, the app's popup (`#run`), "What could go wrong" | Read from each part's own description: what it changes, whether it asks first, how it fails. |
| Run a design's cases with a pretend model | Studio (Run all cases; the design view) and `bah test` | The design is compiled in the tab and run in a sandboxed worker with no network and a time limit. Designs with hand-written code are refused in the tab. |
| Compare two versions by what a change does to the cases | Studio `#compare` and `bah compare` | The first version's cases run on both; the view lists the cases a change breaks or fixes. Two versions of one app, not two different apps. |
| Get more cases | Studio design view "Suggest cases" | A model proposes scenarios only; the design is run on each and what it did is recorded for you to keep or drop. A kept case records today's behaviour: it catches a later change, it does not prove the behaviour right. |
| See how a real model does on the cases | `bah measure <project>` | Runs the cases with a real model (the `claude` command on your machine: your own login, no key) several times each and reports how often its decisions and outcomes match the recorded ones and each other, with intervals, calls and cost. See [bah.md](bah.md). |

### Bring an agent you did not build

`bah gateway` (HTTP) and `bah gateway mcp` (in front of an MCP server) put your approval, a spending limit and an audit file in front of an existing agent's tool calls; there is a Python client. The Studio's `#audit` view reads the audit file from your disk. See [gateway.md](gateway.md). It governs only the calls that pass through it.

## How it was checked

- Unit and integration tests in CI, including a real-browser Studio script (about 125 checks, run in CI in Chromium and Firefox as `studio-e2e`, and by hand in WebKit on a Mac): `node scripts/build-templates.mjs && npx vite build --outDir /tmp/studio-dist && node scripts/studio-evidence.mjs /tmp/studio-dist` (`BROWSER=firefox` or `webkit` for the others). Screenshots are in [evidence/](evidence/).
- Real-model checks through the `claude` command (no key, cents): the architect drafts valid designs (and failed without an example design, which is fixed), a model proposes valid scenarios, `bah measure` ran on Support Triage (15 runs, $0.019, all equal to the recorded ones), and Claude Code ran as the existing agent behind the gateway (allow, deny and ask with no terminal, which found and fixed a crash).
- The third template, Support Triage, was made with the platform's own pieces: its design was drafted by the architect from one sentence and read by a person; its five cases were proposed by a model, run on the app and read and kept.

## What is not done

- **Not hands-on in Safari** (the browser script passes in WebKit, but no person has tried it by eye on a phone or in Safari), and no provider other than Anthropic's has been tried live by us (OpenAI, OpenRouter and DeepSeek are offered and their keys can be tested, but no real run); cost per proposal is not measured.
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
