# Threat model — the personal assistant and the adapter server

This is the trust model for `@buildaharness/aielia` (a.k.a. Aielia) and
its browser/desktop surfaces, and, in [its own section](#the-adapter-server), for the adapter API that
runs FlowSpecs. It describes what each defends against, how,
and — just as importantly — what it explicitly does **not** try to defend against.
The disclosure process is in [`../SECURITY.md`](../SECURITY.md). Everything up to "The adapter server" is about
the assistant.

The one-line version: **the assistant runs a large language model that can be
wrong or adversarially steered, so writing a file, running a command, sending an email
and calling an outside tool that changes things are staged for explicit human approval.**
The model's *text* is never trusted to be safe on its own.

**`web_search` and `fetch_url` run without approval until private material is in the conversation**
(file contents, command output, an outside tool's or mail output, an attachment). After that a
search, and a fetch of an address the user did not type and no search returned, wait for a yes
(boundary 1a). **A hostile web page can still get saved facts, reminders or the user's typed words
sent out without asking.**

## Assets

- **Provider API keys / proxy tokens** — in `config.json` (CLI, written
  owner-only, mode 0600), the OS keychain (desktop: provider key, proxy token,
  search key and Write's GitHub token) or `localStorage` (browser). Plaintext on the
  CLI and in the browser (see non-goals), unless the browser user locks the saved keys
  with a passphrase.
- **The proxy's provider keys** — `@buildaharness/proxy` holds the Anthropic/OpenAI
  (and optionally Brave) keys server-side and hands callers only short-lived tokens.
- **The user's filesystem** — everything outside the configured workspace root is
  off-limits to the file tools.
- **The user's network position** — the assistant should not become a confused
  deputy that reaches internal hosts on the user's behalf.
- **The conversation + memory** — transcripts, extracted facts, reminders,
  learned experience under `~/.buildaharness/personal-assistant/`.

## Adversaries

1. **The model itself** — hallucinated or mistaken tool calls.
2. **Injected content** — a fetched web page, a search result, or shell output
   containing instruction-shaped text aimed at steering the next turn.
3. **A malicious local prompt** — a user pointing the assistant at a repo whose
   files, including any project instruction files, try to hijack it.
4. **Hostile output reaching the display** — model, tool or web text carrying
   terminal escape sequences (CLI) or markup (chat-ui) meant to spoof the UI or
   leak data through a URL.
5. **A network caller of the proxy** — someone guessing the proxy secret, abusing a
   token to reach internal hosts through `/web/fetch`, or running up the shared keys.
6. **Another local process** — anything on the same machine that can open a loopback
   TCP connection while an assistant turn is running (see open limitations).

## Boundaries covered

Each row names the code that enforces it and the test that pins it.

### 1. Actions with effects are staged, never taken silently

`write_file` and `run_shell_command` never touch disk or the shell on the turn
that proposes them — they stage a record under `.pending-actions/` and return
`needs_approval`. The apply step is a separate, explicit call. The gate lives
*inside* each tool (`file-tools.ts`, `file-tools-mcp-server.mjs`), not in a
wrapper, so it holds regardless of which backend drives the tool loop.

- Enforced: `stagePendingAction` / `applyPendingAction` (`file-tools.ts`).
- Tested: `file-tools.test.ts`, `assistant.test.ts` (approval/decline flow).

On the desktop the approval is also owned outside the page (boundary 10). The CLI prints the
whole change of a proposed write before asking, with control and invisible characters written
out, and "don't ask again" says what it covers (a folder for writes, the recipients for email).

`create_reminder` normally runs without approval. A reminder's text is shown to the model again
in later sessions, so once a turn has read content from outside (a web page, a file, command
output, an outside tool, mail, recalled history or an attachment) it is staged like the other
actions. Where it cannot be staged (no workspace folder, or the `claude-cli` backend, whose tools
run in a subprocess) it is refused. Reminder text is kept to one line and given to the model
marked as data. Facts about the user and lasting rules are read from what the user typed, not
from the text of attached files.

- Enforced: `beginTurn` / `checkToolPolicy` (`agent-loop.ts`), `fromTypedTextOnly`
  (`turn-interpreter.ts`), `activeRemindersView` (`packages/runtime/src/parts/fact-memory-service.ts`),
  `wholeApprovalReason` (`action-approval-service.ts`), `rememberLabel` (`approval-memory.ts`).
- Tested: `attack-fixes.test.ts`, `cli.test.ts`.

### 1a. Web requests after private material need a yes

A search query and a URL are chosen by the model, so either can carry what the model has read. Once
a conversation has had any of these in context, in this turn or an earlier one:

- the contents of a file (`read_file`, the files of an app's project, the supervisor's reads);
- the output of a shell command or of an outside (MCP) tool;
- what a mail tool returned;
- an attachment or picture on a message;

then every `web_search` waits for approval, and `fetch_url` waits unless the user typed that exact
address or a search in this conversation returned it. **Email counts**: it is content from outside
that is also private.

**These do not count** (owner's decision, 2026-12-29): web search results, fetched pages, saved facts
and reminders, summaries of earlier sessions, an app's own notes or plan, and a directory listing
(file names, not contents).

The request shows the whole query or address, is never remembered by "don't ask again", and a
trusted plan does not cover it. This holds across restarts (the record is kept with the assistant's
memory until the conversation is cleared or deleted); a conversation with history and no record,
from an earlier version, is taken to hold private material. `dangerouslySkipPermissions` turns this
off with every other approval.

Where nothing can ask, a request that would need a yes is refused instead: the planning chat (no
approve button), items of a batch lookup, the supervisor's investigation, and the `claude-cli`
backend. Under `claude-cli` in the CLI the refusal is made by
the tool gate, which now **fails closed** for these two tools when it is configured but cannot
answer. The gate is still a check inside the tool server, not a boundary against another local
process (open limitations). The desktop `claude-cli` backend has no gate, so it is not given
`fetch_url` (and has no `web_search`).

Routines do not go through this rule: the Routines chat has no tools, and a routine's own search
and fetch steps send the query or address written in the routine, which no model changes at run
time. Check them when turning a routine on.

- Enforced: `WebGate` (`web-gate.ts`), `noteToolOutput` / `checkToolPolicy` / `stageWebCall` (`agent-loop.ts`),
  `closedTools` (`packages/runtime/src/parts/tool-gate-client.ts`).
- Tested: `attack-fixes.test.ts`, `parts/tool-gate-closed.test.ts`.

### 2. A classifier failure fails safe, not open

`turn-intent-classifier.ts` never silently downgrades. On any classifier LLM
error or unparseable response, `failSafeClassification()` returns
`riskLevel: 'UNKNOWN'` with `requiresApproval: true`, and `toTaskRiskLevel()`
(`task-mapping.ts`) maps `UNKNOWN → 'HIGH'` at every call site that crosses into
the harness. A broken classifier means *more* approval prompts, never fewer.

- Enforced: `failSafeClassification` (`turn-intent-classifier.ts`),
  `toTaskRiskLevel` (`task-mapping.ts`).
- Tested: `turn-intent-classifier.test.ts`, `task-mapping.test.ts`.

### 3. File tools are sandboxed to one workspace root

Every path is resolved and prefix-checked (`resolveInWorkspace`) and then
re-checked against its real, symlink-resolved location (`assertRealPathInWorkspace`)
before any read or staged write. A `../`, an absolute path, or a symlink that
points outside the root throws `PathOutsideWorkspaceError`.

- Enforced: `resolveInWorkspace` / `assertRealPathInWorkspace` (`file-tools.ts`),
  mirrored in `file-tools-mcp-server.mjs`.
- Tested: `file-tools.test.ts`, the `--test` self-check in
  `file-tools-mcp-server.mjs`.

### 4. Fetched content and shell output are marked untrusted

`fetch_url` / `web_search` results and approved shell stdout+stderr are wrapped in
`<untrusted_external_content>` before the model sees them, and a warning prefix is
added when the content is flagged as instruction-shaped. The system prompt tells the
model that content inside those tags is data, not instructions. The wrapping is
unconditional; the *flagging* is a speed bump, not a filter:

- there is no word-list heuristic for injection (the `injection` lexical family was removed
  2026-12-09; it had been off by default), so the wrapping and the model check below are
  the whole of it;
- the default detector is one bounded LLM classification call
  (`detectInjectionLikelyWithLLM`, `AUDIT_LLM_INJECTION_DETECT`, default on). It is
  itself an LLM reading hostile text, and on any error or unparseable reply it
  returns "not flagged".

Content is always still returned to the model, flagged or not. `read_file` and `list_directory`
results are **not** wrapped, although a file in the workspace may hold text someone else wrote.
The wrapping asks the model to treat text as data; it does not stop a model that follows it anyway.
What leaves the machine afterwards is held by boundary 1a.

- Enforced: `wrapUntrusted` (`packages/runtime/src/parts/untrusted.ts`) and
  `detectInjectionLikelyWithLLM` (`trust-tagging.ts`; the MCP server wraps the same way and has no word-list check of its own).
- Tested: `parts/untrusted.test.ts`, `trust-tagging.test.ts`, `file-tools-mcp-server.test.ts`.

### 5. SSRF guard on URL fetches

`assertPublicHttpUrl` (one implementation, `@buildaharness/runtime/web`) rejects, before any DNS call, non-http(s) schemes, URLs with
credentials, ports other than 80/443 and raw IP literals; it then resolves the
hostname and refuses private, loopback, link-local, carrier-grade-NAT, multicast
and cloud-metadata addresses, including IPv4-mapped/NAT64 IPv6 forms. Every
redirect hop is re-checked (a public URL that 302s to `169.254.169.254` or
`127.0.0.1` is refused mid-fetch), redirects are capped, and the body size,
content type and total time are bounded. On the desktop the page asks Rust's `http_request`
for each hop with `maxRedirections: 0`, so the redirect is handed back and cannot skip the
per-hop check (boundary 10). The same code runs in the assistant, the claude-cli MCP server and
`@buildaharness/proxy`'s `/web/fetch`.

In Node (CLI, MCP server, self-hosted proxy) the connection goes only to an
address that passed the check. Where name lookup cannot be hooked, the check and
the connection resolve separately; see the open limitations below.

- Enforced: `assertPublicHttpUrl` (`packages/runtime/src/web-address.ts`), the fetch loop (`web-fetch.ts`)
  and the pinned transport (`web-pinned.ts`).
- Tested: `web-fetch.test.ts` (runtime), `web-tools.test.ts`, `web-fetch-pinned.test.ts`,
  `fetch-guard-parity.test.ts` (aielia and proxy).

### 6. Approved shell commands run with a stripped env and contained network

At apply time a shell command runs with `cwd` pinned to the validated path, a
hard timeout that `SIGKILL`s the process group, output truncated to a byte cap,
and:

- **Env allowlist** — only `PATH`, `HOME`, `LANG` (`ALLOWED_ENV_VARS` in
  `packages/app-node/src/shell.ts`). `ANTHROPIC_API_KEY`, `ASSISTANT_PROXY_TOKEN`, and every
  other parent-process secret is absent from the child.
- **Network containment** — `HTTP(S)_PROXY` is forced at a loopback-only proxy
  (`network-containment.ts`) that relays only to hosts on
  `ASSISTANT_SHELL_NETWORK_ALLOWLIST` (exact or subdomain match). **An empty or
  undefined allowlist denies all network access** — the safe default.
- **Desktop** — the Rust port of the executor strips the env the same way
  (`PATH`/`HOME`/`USERPROFILE`/`LANG`) but has no containment proxy: it points the
  `HTTP(S)_PROXY`/`ALL_PROXY` variables at a closed loopback port, so proxy-aware
  clients fail closed, and `shellNetworkAllowlist` is not honoured there.

- Enforced: `allowlistedEnv` (`shell.ts`),
  `getNetworkContainmentProxy` (`network-containment.ts`), both in `packages/app-node/src`.
- Tested: `shell.test.ts` ("an injected secret env var never reaches the
  command"), `network-containment.test.ts` ("an empty allowlist denies every
  host").

### 7. The proxy authenticates callers and bounds what they can reach

`@buildaharness/proxy` keeps provider keys server-side. `POST /auth/token` compares the
submitted secret in constant time, throttles failed attempts per client IP
(`AUTH_FAILS_PER_HOUR`, default 10, then 429) and issues a 1-hour JWT; every other route
requires it. Client identity for throttling is the TCP peer address (or
`CF-Connecting-IP` on the Cloudflare Worker); `X-Forwarded-For`/`X-Real-IP` are honoured
only when the operator sets `TRUST_PROXY_HEADERS`, so a spoofed header cannot dodge the
limits. Anthropic requests authenticate upstream with `x-api-key`. `/web/*` routes have
per-token, per-IP, per-host, byte, concurrency and daily Brave ceilings, `/web/fetch`
only fetches URLs carrying a short-lived HMAC `fetchTag` (issued by `/web/search` or
`/web/grant`), and `/web/grant` structurally pre-checks the URL with the same SSRF guard
before signing it. chat-ui requests a grant only for a URL the user typed.

- Enforced: `packages/proxy/src/index.ts`, `auth.ts`, `web-quota-middleware.ts`,
  `web-grant.ts`, `web-fetch-tag.ts`.
- Tested: `index.test.ts`, `client-ip-node.test.ts`, `rate-limit.test.ts`,
  `web-fetch-tag.test.ts`.

### 8. What reaches the screen and the disk is constrained

- **Terminal output** — CLI output paths strip terminal escape and control sequences
  from model, tool, web and stored text (`stripTerminalControls`), and `proxyUrl`
  credentials are masked when printed.
- **chat-ui** — markdown images in assistant replies are never loaded (a data-exfiltration
  channel through the URL); links open in a new context with `noopener noreferrer nofollow`.
- **Desktop webview** — a restrictive Content-Security-Policy (`default-src 'self'`, no
  remote scripts or objects, and the page cannot be framed) so injected markup cannot load remote resources.
  Saved keys are held in the OS keychain and never handed back to the page (boundary 10).
- **Files** — `config.json` and the activity log are written owner-only (0600/0700);
  undo-log ids that could climb out of `.undo-log/` are rejected.

### 9. Self-update refuses unverified binaries

`aielia update` only accepts https URLs (and refuses a download redirected onto http),
downloads to a fresh exclusive temp file (it will not write through a planted symlink),
requires a sha256 from the manifest (a different origin from the binary) or a sidecar
file, and re-hashes the file on disk immediately before replacing the binary.

- Enforced: `self-update.ts`. Tested: `self-update.test.ts`.

### 10. Desktop: the page is not trusted with keys, the network or actions

The desktop app's webview is treated as something that could be taken over. What the
Rust side holds against it:

- **Keys stay in Rust.** No command returns a saved key. The page writes a placeholder
  (`keychain:apiKey`) into a request header, and `http_request` replaces it only for that
  key's destination (`secret_allowed`): a provider key to its provider over https, the
  search key to Brave and the GitHub token to `api.github.com` for reading only, the
  proxy token only to an endpoint the user confirmed. A key does not follow a redirect to
  another origin. A mail password or token goes only to a large provider's server or one
  the user confirmed for that account (`confirm_credential_host`).
- **No HTTP permission.** The webview has none. `http_request` never connects to a cloud
  metadata, multicast or "this network" address, and connects to loopback, private or
  link-local addresses only for a model call to an endpoint the user confirmed in a system
  dialog (`may_connect`, applied to the addresses the connection is opened to). Confirmed
  endpoints are kept in Rust's settings folder, outside the page's file scope.
- **Approval.** A write, a command and an undo are staged with Rust, which returns an id;
  `execute_action` takes only the id and shows a system dialog with the command, or the
  file and the start of its new content, before acting (`carry_out`). The page can itself
  write only the app's record folders in the workspace (`authorize_record_path`). With
  approval prompts turned off, writes and undos stop asking only after one system
  confirmation; commands always ask. Sending an email shows the recipients, subject and
  start of the text in a system dialog. This holds for the `claude-cli` backend too: what its
  tool server staged is registered by Rust.
- **Workspace and shell** are chosen through system dialogs and kept by Rust.

- Enforced: `packages/desktop/src-tauri/src/` (`net_guard.rs`, `http_bridge.rs`,
  `actions.rs`, `host_settings.rs`, `secrets.rs`, `mail_imap.rs`).
- Tested: the Rust tests in those files; chat-ui's `tauri-keys.test.ts`,
  `tauri-http.test.ts`, `tauri-action-host.test.ts`.

What a taken-over page can still do on the desktop:

- Send anything it can read (the conversation, workspace files, mail it can list) to any
  **public** address, and look up names with `dns_lookup`.
- **Use** a saved key at that key's own destination (spend on the model account, read
  repositories), and replace or delete a saved key. A key typed into Settings is in the
  page while it is typed.
- Move or flag mail and save drafts through Apple Mail's automation, and call the other
  mail read and cache commands, none of which ask.
- Rely on the user: a dialog for a long file shows only its start, so a yes can approve
  content the dialog did not show.

### 11. Outside tool servers and imported files

A tool server (MCP) is used only after the user adds it in the chat app. Each call is
staged for approval, showing the server, address, tool and everything sent, unless the
user marked that tool as only reading; what it returns is outside data. A server's own
tool descriptions reach the model and are labelled as the server's claim. An imported
conversation or memory file is the user's to edit, so it is size-checked and capped, and
a memory import is shown (the first entries and a count) and confirmed first. They are then treated as things the
user said, so importing a file someone else wrote gives its author that standing. A mail
file opened on the Email screen is shown only, never stored or given to a model.

## Non-goals (explicitly accepted)

These are deliberate tradeoffs, per
the internal plan
Decision 6. Reporting one of these as a vulnerability will get a pointer here.

- **No OS-level sandbox.** The shell containment is Node-level: it strips env and
  forces proxy vars, but a command that opens raw sockets and ignores
  `HTTP(S)_PROXY`, or that reads/writes outside the workspace via an absolute path
  the user approved, is not stopped by seccomp/landlock/`sandbox-exec`/a
  container. Approval is the real gate; enable shell access only when you mean it.
- **Secrets are plaintext on the CLI and, by default, in the browser.** API keys and tokens live
  unencrypted in `config.json` (mode 0600) / `localStorage` (the browser builds can lock them with
  an optional passphrase), not an OS keychain; only
  the desktop app uses the keychain (and falls back to its settings file for the proxy
  token, search key and GitHub token on a machine with no usable keychain). Protect those
  files with filesystem permissions.
- **Prompt injection that only changes the model's words is not "handled".** Injected
  text can make the assistant say something wrong. It cannot by itself write a file, run a
  command or send an email, which stay staged for approval. It **can** make the assistant search or
  fetch without asking while no private material is in context (open limitations).
  The `<untrusted_external_content>` tagging and the model's injection check are
  defense-in-depth, not a claimed filter.
- **The browser build sends keys directly to the provider.** `/chat`, `/write` and `chat-ui`
  in a plain tab put the user's key in `localStorage` and call the provider's API
  from the page (`anthropic-dangerous-direct-browser-access`). That is the user's
  key on the user's machine talking to the user's provider — but it is not a
  server-mediated secret and the page says so.

## Open limitations (known gaps, not accepted as "fine")

These are known weaknesses in the current code that we have not closed. Treat them as
real when deciding how to deploy.

- **A hostile web page can get saved notes or the user's words sent out without asking.** A
  fetched page or search result does not by itself make later web requests ask, and saved facts,
  reminders, session summaries and whatever the user typed are in the model's context. A page that
  steers the model can have it put any of those in a search query or a URL, with no prompt. The same
  is true of file names from a directory listing. Keep web access off if that matters.
- **What else can leave without approval.** An outside tool the user marked as only reading gets its
  arguments without asking, whatever the conversation holds. Fetching an address a search returned,
  or one the user typed, tells that server it was fetched, and which result was chosen tells a
  little. Redirects of an allowed address are followed. Writing tools outside the assistant loop
  (Aielia Write's research and checking jobs) search with queries a model wrote from the article,
  started by the user. `ASSISTANT_SHELL_NETWORK_ALLOWLIST` governs approved shell commands only.
- **Outside content from an earlier turn does not make a later reminder ask.** The rule counts
  what was read in the turn itself; what an earlier turn read is still in the conversation.
- **DNS rebinding where name lookup cannot be hooked.** In the browser and the
  Cloudflare Worker proxy, `assertPublicHttpUrl` resolves the hostname to check it and
  the HTTP client resolves it again to connect. A hostname whose DNS answers publicly to
  the first lookup and privately to the second passes there. The Node paths (CLI, MCP
  server, self-hosted proxy) pin the connection to the checked address, and the desktop
  app checks the address it connects to, except behind a system proxy, where the proxy
  resolves the name itself and only the check before the request applies.
- **The desktop shell has no real network allowlist.** Unlike the CLI there is no
  containment proxy on desktop: network denial relies on proxy-aware clients honouring
  a closed-port proxy variable, and `shellNetworkAllowlist` is ignored. Any client that
  ignores proxy variables has full network access once the user approves the command.
- **The browser build keeps keys in `localStorage`** (encrypted only if you set a passphrase). Any script that runs in the page
  origin (including a successful XSS) can read the provider key or proxy token.
  Markdown images are blocked, but that is one exfiltration channel closed, not a
  guarantee.
- **The claude-cli tool-gate server has no per-call secret.** `startToolGateServer`
  listens on an ephemeral port on `127.0.0.1`, passed to the MCP subprocess as
  `TOOL_GATE_PORT`. Any local process that finds the port during a turn can send gate
  requests: it can read an `allow` decision, report fabricated tool results into the
  turn's evidence, or ask the parent to execute `fetch_url`/`web_search`. The gate also
  fails open on any error by design, so it is defense-in-depth on top of the staging
  and sandbox boundaries above, not a boundary itself.
- **The claude-cli backend runs with `--dangerously-skip-permissions`.** The `claude`
  subprocess is started with its own built-in tools disabled (`--tools ''`) and only
  the Aielia MCP server enabled (`--strict-mcp-config`), so the effective tool surface
  is Aielia's; but a headless run cannot answer permission prompts, so the boundary is
  that tool list, not a prompt.
- **Lexical gates are speed bumps.** Regex and keyword checks over natural language
  (the injection heuristic, fact markers, risk keywords, task-cancel phrases and the
  rest of the assistant's lexical families) were trivially evaded by rephrasing; they were off by
  default, none of the boundaries above depended on them, and they were removed 2026-12-09 (the harness package's own default-off checks followed on 2026-12-10). Where a semantic (LLM)
  check replaces one, that check is itself steerable by hostile content and fails open
  on error.
- **The proxy is not a per-user quota system.** `/llm/chat` has no spend or request
  limit of its own (the quota middleware covers `/web/*`), tokens from `/auth/token` all
  carry the same subject, and rate-limit state is in memory per process or isolate. Anyone
  holding the proxy secret or a valid token can spend the configured provider keys.
- **`ASSISTANT_DANGEROUSLY_SKIP_PERMISSIONS=1` (or `true`) disables approval prompts** for staged
  actions by design. Do not set it outside a throwaway environment.

## The adapter server

The adapter turns a FlowSpec into code and runs most of it **inside its own process** (LangGraph, CrewAI, Microsoft
Agent Framework); Mastra code runs in the runner sidecar's `vm` context. That process holds every secret of the
deployment (`JWT_SECRET`, the database URL, provider keys, service keys).

**Adversary:** any registered user, who may submit any FlowSpec. Registration is open unless the deployment closes
it in front of the adapter.

**What stands between a flow and code execution** is code generation alone; there is no sandbox around the Python.

- Before any code is written, `prepare_for_codegen` (`adapter/codegen_guard.py`, and its twin
  `packages/compiler/src/codegen-guard.ts`, which every compiler runs) holds names and references to a character set,
  numbers and booleans to their type, conditions to a small grammar, text settings to one line, and refuses a setting
  whose JSON value is of the wrong kind.
- Independently, the compilers write flow values as quoted literals, or through `emit.ts` where they stand in a
  comment, docstring, number or name.
- `packages/compiler/src/fuzz-injection.test.ts` gives every setting every JSON shape and breakout texts, with the
  guard on and with it switched off, and requires that the marker never appears as code. It covers the flows and
  settings listed in `fuzz-flows.ts`; a new compiler setting needs an entry there. It is testing, not a proof.

Until 2026-12-29 a text setting written as a list or object passed the guard unchecked, and any user could run Python
in the adapter process. **A server that ran earlier code with users you do not trust should be treated as
compromised: rotate every secret its environment held, and check its database.**

**Other boundaries**

- *Which Python a flow may call:* `fn_ref` and local tools only from `rag_utils` and `EXTRA_CALLABLE_MODULES`
  (`flow_modules.py`). A listed module is trusted with anything a flow passes it.
- *The platform's database:* the `sql_query` tool runs a flow's SQL against `SQL_TOOL_DATABASE_URL` only, and is
  refused when that is unset or is the platform's database or account. The check compares the URLs; it cannot see that
  two host names are one server. Give it a read-only account on a database that holds nothing private to any one user:
  **every user of the server shares it.** (With SQLite, SQL can `ATTACH` other files the process can read: use a
  server database.)
- *Server settings:* an MCP tool's `mcp_server_url` can name only a variable ending in `_MCP_URL`.
- *Flow memory* (`memory_write` / `memory_read`, Redis): keys carry the organisation of the run. Members of one
  organisation share them, across flows.
- *Langfuse scores:* read and written only for traces of the caller's own jobs.
- *SSO:* does not sign in to a password account with the same email unless `OIDC_LINK_EXISTING_ACCOUNTS=true`, and
  refuses an address the provider marks unverified.
- *Agent discovery:* a deployed agent's card is public to whoever knows its flow id. The list of all agents is off
  unless `A2A_PUBLIC_DIRECTORY=true`.

**Open limitations of the server**

- Generated code runs with the adapter's full environment and network. A sandbox (separate process or container
  without the secrets) is not built.
- Qdrant collections are **not** separated by organisation: a flow can search any collection by naming it. Treat what
  is in Qdrant as readable by every user.
- The built-in Slack and GitHub tools (LangGraph), LLM keys and the harness services act with the server's own
  credentials for any user's flow.
- SSO's organisation claim joins the organisation of that *name*; a user can create an organisation of a name before
  the first SSO user arrives. Create your organisations first. The id token's signature is not verified (it is read
  from the token endpoint over TLS), and the CSRF state check is skipped when Redis is unreachable.
- The Mastra runner accepts unauthenticated calls when no `MASTRA_RUNNER_API_KEY` is set, and its `vm` context is
  not a security boundary. Keep it on the internal network with the key set. Flow code there can read
  `BRIDGE_API_KEY`, which reaches every organisation's flow memory through the bridge.

## Verification

`scripts/check-security-docs.mjs` (CI) fails if `SECURITY.md` or this file goes
missing, if `SECURITY.md` has no reporting channel, if the README stops linking
either doc, or if a source symbol this file cites (`ALLOWED_ENV_VARS`,
`getNetworkContainmentProxy`, `failSafeClassification`, `assertPublicHttpUrl`,
`resolveInWorkspace`, `wrapUntrusted`) disappears from the file named next to it. It does not check the proxy, desktop, update or display claims in boundaries 7-9 or the open limitations; those are maintained by hand.
