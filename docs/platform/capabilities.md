# Capabilities: where a project can run

A project is designed once and opened in different places. This page explains how Build A Harness works out, from a design file, **what the project needs** and **which place can run it**, so the Studio can say so plainly ("Runs in your browser", "Needs the desktop or command-line runtime because it changes files on your computer"). It is plan section 5.3 (`plans/buildaharness_platform_plan.md`, private).

The model is code and data in `packages/nodes`:

| File | What it is |
|---|---|
| `packages/nodes/capabilities.json` | The vocabulary (12 capabilities), the three environments with a reason for every cell, the rules that read part descriptions, and the reviewed override table. |
| `packages/nodes/src/capabilities.ts` | `requiredCapabilities(design, catalogue)`, `environmentsFor(capabilities)`, `whereItRuns(verdicts, report?)`, `partCapabilities(part)`. Pure and browser-safe (no `node:*` import). |
| `packages/nodes/test/capabilities.test.ts` | Checks the data, every part, every override and the real example designs. |

```ts
import { parts, requiredCapabilities, environmentsFor, whereItRuns } from '@buildaharness/nodes'

const report = requiredCapabilities(design, parts) // { capabilities, details, parts, unchecked }
const verdicts = environmentsFor(report.capabilities) // { browser, local, remote }
whereItRuns(verdicts, report) // 'Needs the desktop or command-line runtime because it changes files on your computer'
```

A verdict is `{ status: 'runs', notes }` (the notes list what is limited there) or `{ status: 'needs', missing: [{ capability, because, reason, message }] }`. The remote environment is marked `planned: true`: it is not built, and its cells say what it is meant to provide.

## The three environments

- **Browser**: the Studio and the `chat-ui` web build. IndexedDB and `fetch`, subject to CORS; no folders, no processes, no sockets. The key lives for the session unless the user opts in (plan decision 15).
- **Local runtime**: the installable package like Aielia, the command line or the desktop app. A Node program: files, shell, mail, loopback services, the node service, the OS keychain on the desktop.
- **Remote (later)**: the hosted runtime of plan decision 11: always on, managed secrets, its own storage.

A cell is `yes`, `limited` or `no`. **`limited` counts as running**: the project runs there, and the limit is shown as a note (for example "documents you upload, not a folder", which is how plan decision 14 lets Document Intelligence work in a browser). Only `no` makes an environment unable to run a project.

## The table

Each cell carries its own reason in `capabilities.json`; this table is the same data.

| Capability | Id | Needed when | Browser | Local runtime | Remote (later) |
|---|---|---|---|---|---|
| Read files | `filesystem_read` | it reads your files | **limited**: A page cannot open a folder; it can read documents you upload and keep them in IndexedDB. | **yes**: Reads any folder the user names, through the Node file backend. | **limited**: A server has its own storage and what you upload, not your computer's folders. |
| Write files | `filesystem_write` | it changes files on your computer | **limited**: A page cannot write to your folders: an approved change is made to the copy of the files kept in the tab (IndexedDB), and the files can be downloaded. | **yes**: Writes files atomically, with a change log and undo where the app asks for one. | **limited**: A server writes to its own managed storage, not to your computer's folders. |
| Run commands | `shell` | it runs commands on your computer | **no**: A page cannot start other programs. | **yes**: Starts allowlisted programs with limits; a command the model proposes waits for approval. | **no**: A hosted runtime does not run shell commands for users. |
| Mail connection | `mail_transport` | it connects to a mail account | **no**: A page has no raw sockets for IMAP or SMTP, and no safe place for a mail account's sign-in. | **yes**: Opens IMAP and SMTP connections or calls the provider API; account tokens go to the keychain. | **yes**: A server can open IMAP and SMTP connections or call the provider API, with managed tokens. |
| Local network | `local_network` | it opens or uses a connection on this computer | **no**: A page cannot listen on a port or open raw sockets. | **yes**: Listens on loopback (the tool gate, the node service) and reaches local services. | **no**: A hosted runtime cannot reach a service on your computer or your home network. |
| Long-running work | `background` | it keeps working after you stop watching and can be resumed after a crash | **no**: A page stops when its tab closes; IndexedDB can hold a checkpoint, but nothing wakes the page to continue it. | **limited**: A long run continues and checkpoints while the program is open and can resume after a crash; nothing starts it again by itself, and it stops when the program closes. | **yes**: Always on: scheduling and resuming runs is the point of the hosted runtime. |
| Node service | `node_service` | it runs code steps in the node service | **no**: The node service is a separate local or hosted process; a page does not start it. | **yes**: The package starts the node service on loopback beside the app (node-service 'run'). | **yes**: The node service runs beside the runtime on a private network (docs/deployment.md). |
| Model call | `model_call` | it asks an AI model | **limited**: A page calls the provider directly with the user's key (the browser build sets the Anthropic direct-access header), or through a proxy the user controls; providers with no browser access need the proxy. | **yes**: Calls the provider directly, with no CORS limit; or runs the claude command. | **yes**: Calls the provider with the user's key, held as a managed secret. |
| Web access | `web_access` | it reads web pages or searches the web | **limited**: A page's fetch is limited by CORS and cannot check where a name resolves; web search and page reading need a proxy (webBackend 'proxy'). | **yes**: Fetches directly with a pinned address and a DNS check, with no CORS limit. | **yes**: Fetches directly, with the pinned address and DNS check. |
| Secret store | `secret_store` | it keeps a secret such as an API key | **limited**: The key lives for the session, or in localStorage if the user opts in, in plain text (docs/threat-model.md); a proxy keeps it off the page. | **yes**: The OS keychain on the desktop; a private file (owner only) on the command line. | **yes**: Managed server-side secrets. |
| Notifications | `notifications` | it tells you things when you are not looking | **no**: No shared part sends a notification, and a page can only notify while it is open. | **no**: Nothing shows system notifications yet; the command line only prints. | **no**: Not designed yet. |
| Node program | `node_host` | it uses code that only runs as a program on a computer | **no**: Parts of app-node import Node built-ins, which a web page does not have. | **yes**: It is a Node program. | **yes**: It runs Node programs. |

`node_host` is the one capability beyond the list in the plan: the parts of `app-node` import Node built-ins, so a design that uses one cannot run in a page whatever else it does. `notifications` is in the vocabulary so a future part can ask for it; no part does today and no environment provides it.

## How a part's capabilities are computed

From the existing description, with no reading of prose:

1. **Port types.** A port of type `FsBackend` means files; `ProcessRunner` and `ClaudeHost` mean a shell; `ToolGateHost` a loopback port; `ILLMClient`, `TextModel`, `VoiceModel` a model call; `DnsResolver` and `fetch` web access; `EmailProvider`, `ImapTransport`, `NetworkPort`, `TokenSource`, `SsoBroker` a mail connection.
2. **Effect level.** A part that takes `FsBackend` and has level `reversible` or `irreversible` also writes files.
3. **Declared network.** A part with any `effects.network` entry is web access unless an override says what the network is.
4. **Import.** A part imported from `@buildaharness/app-node` needs `node_host`.
5. **Reviewed overrides** (`overrides` in `capabilities.json`, each with a reason). The metadata cannot tell a model provider from a mail server from a web page: `effects.network` is text for people. So parts whose network is the model (`parts.model_client`, the mail model parts) say `model_call`, mail parts say `mail_transport`, `parts.network_containment` and `parts.tool_gate_client` say loopback, and parts that keep files through their own stores (`parts.file_app_stores`, `parts.node_fs`) say files.

Tests fail when a shared part has no computed set, when an override names no part, when an override changes nothing the rules already give, and when a part that declares network use ends with no capability and no override.

## From a design to a project's capabilities

A design names few parts, so `capabilities.ts` holds a small reviewed table (`USES`) from each design section to the parts it uses, and reads the rest from the design itself:

- `model`, `judgements`, `judges` or `loops`: a model call; a model backend list that is only `claude-cli`: the claude command (shell, loopback).
- A setting with `secret: true`: the secret store.
- A `folder` port, a tool with `folder`, the chat's `workspace_setting`: reads files. An `extractor` port: reads files.
- A `mailbox` port: a mail connection and long-running work (the sync part); the `apple_mail` route drives Apple Mail through a local program.
- A decision: the part it names, and what its operation needs (move, undo, rename and write change files; shell runs commands; email and the mail operations connect to mail).
- Actions whose flow has a registered node: the part that owns the operation (found in the catalogue by export name).
- `exports` together with a registered node: reported separately as `exportNeeds` (the node service, because exported flows call it for their code steps). Owner decision 2026-12-16: an export is a separate step and never decides where the app runs.
- A tool with `harness_class: network`: web access.

What the model cannot see is listed in `report.unchecked`: tools with hand-written bodies, actions written by hand, app modules and app steps. `whereItRuns(verdicts, report)` adds "(the design has hand-written code that was not checked)" so a verdict is never more certain than it is.

## Results on the example designs

| Design | Needs | Browser | Local |
|---|---|---|---|
| note-check | read files, model, secret | runs (documents uploaded); its export needs the node service | runs |
| note-editor, meeting-minutes | read files, model, secret | runs (documents uploaded) | runs |
| reading-list | read files, model, secret | runs (documents uploaded) | runs |
| ticket-desk | read and write files, model, secret | runs, on the tab's copy of the files | runs |
| doc-triage (reference) | read and write files, model, secret | runs, on the tab's copy of the files; its export needs the node service | runs |

Three results to read with care:

- **note-check and doc-triage ask for exports, which need the node service.** The app itself does not call it; the exported flows do. The report lists it under `exportNeeds`, so the Studio can say it at the export step. It does not stop the app running in a page (decision 2026-12-16: exports are a separate step).
- **note-editor, meeting-minutes and reading-list run in the browser** because reading files is `limited` there (uploaded documents) and their records are storage, not files. Both have hand-written code the model cannot see, which the sentence says.
- **ticket-desk and doc-triage move files**, and in a page an approved move changes the copy of the files kept in the tab. Writing is `limited` for that reason, and the Studio must say beside the Approve button that the real folder is not changed; `exportFiles` takes the result out. Changing the real folder needs the installed runtime.

## Changing the model

Edit `capabilities.json`, then `npm test -w packages/nodes`. A new capability needs a cell in all three environments and a rule or override that produces it. A new part with network use or a file backend is covered by the rules; add an override only where the rules are wrong, with the reason.
