# Part catalogue

Generated from `packages/nodes/parts.json` by `scripts/gen-part-catalogue.mjs`; do not edit.

Every part is an ordinary function in a published library. `import` says which. **Support** is the state of the part in the four framework exports (LangGraph, CrewAI, Mastra, Microsoft Agent Framework): `supported` only where a test runs it there.

| Part | Role | What it does |
|---|---|---|
| [`parts.activity_log`](#partsactivity_log) | code / wiring | A record of jobs without content (kind, end, time, cost), its summary and the usual duration. |
| [`parts.advisor_surfaces`](#partsadvisor_surfaces) | code / helper | The checks that keep an advisor suggestion inside the surface it names: a change may use only the scopes the surface declares, a value must fit the surface's schema (boolean, bounded number, enum, string), a path on the kernel list is never a surface (directory prefix, suffix or exact path; no regular expressions), and only listed keys of a core file are open. The registry, the kernel list and the allowed keys are the app's data. |
| [`parts.anchored_proposals`](#partsanchored_proposals) | code / wiring | Proposed replacements of quoted text. Nothing changes the text until a proposal is accepted; one whose quoted text is no longer where it was cannot be accepted as it stands. Accept (with the person's own wording when given), reject, edit and accept as the two steps, refresh, expire, and a fingerprint of what the person was shown. |
| [`parts.answer_claim`](#partsanswer_claim) | code / helper | The honesty signal attached to a reply that went through the harness: evidence, confidence, freshness, source, and a verification status (verified, unverified_attempted, contradicted, no_evidence) built only from signals the layers computed, never from the reply's words. `verified` needs a passed layer with no critical failure and, when the reply-vs-results check is on, a grounded verdict. |
| [`parts.answer_reading`](#partsanswer_reading) | code / wiring | Reading a model's JSON answer into the list a step works on: the array at one key, or the whole object when that array is there; anything else is not usable. Also a model's string, trimmed, or a fallback when blank. |
| [`parts.app_assembly`](#partsapp_assembly) | code / wiring | The generic half of assembling an app: the options it is created with come from a base the surface always passes, plus options added only when the surface's feature preset has the feature on, with undefined keys left out so the app's own defaults apply. Also the names an app derives from its identity (data folder, storage keys, variable names, earlier names) and the loading of prompt files by name. The option, config and platform types are the app's. |
| [`parts.app_identity`](#partsapp_identity) | code / wiring | Who an app is, as data: id, name, version, environment prefix and earlier storage names. |
| [`parts.app_paths`](#partsapp_paths) | code / wiring | Where an app keeps its data and settings in the user's home. |
| [`parts.app_session`](#partsapp_session) | code / wiring | The app-to-screen interface: an app declares named actions with typed input; a screen or command line starts them, follows their events and answers their decisions and questions. |
| [`parts.approval`](#partsapproval) | code / wiring | Approval bound to what was shown: an action is staged and previewed, and applied only against the fingerprint of that preview. |
| [`parts.approval_gate`](#partsapproval_gate) | code / wiring | The deterministic gate that decides whether a turn's message-level risk needs a person's approval: a risk that could not be assessed asks, high asks, a bulk reminder asks, the rest is allowed. The decision is recomputed from the signals, never read from a boolean the model supplied. Abandoning a plan takes effect only when a plan really is active. The words of each reason are the app's. |
| [`parts.approval_kinds`](#partsapproval_kinds) | code / wiring | Ready kinds of action for approval: write a file in a workspace, run a shell command in it. |
| [`parts.approval_resolution`](#partsapproval_resolution) | code / helper | What an app keeps while it resolves staged actions by id after a yes in the conversation: a guard that refuses a second overlapping resolution of one id, the record of what was carried out (so a reply claiming an action can be checked against it), where the request now being approved began, the output of recent commands (a long one cut in the middle), the sessions where network containment refused a command, and the wording of a decline, a chain summary, the prompt for the next action of a chain, the containment note and a batch decline. Also the replies to a carried-out write, undo or email (what was done, never a diff), the status line of a command, the debug-log name of any applied action, the running token total and whether an earlier message of a paused loop proposed a staged tool. |
| [`parts.article_flow_ports`](#partsarticle_flow_ports) | code / wiring | The ports objects of the verification flows of an article service, built over its accessors: the repositories attached per article and the index kept per reader (one reader gives itself, several are searched as one), and the ports of the repository search, of recording one search result and of verifying one claim on the web, with the article id bound once. |
| [`parts.article_judges`](#partsarticle_judges) | code / helper | The model-judged steps over an article record and the issue batches: proposing dependencies between sections (each checked for existence, self reference, duplicates and circles), proposing which claims a stored source bears on, judging which sections a change affects, judging whether a changed source matters to the claims that cite it, suggesting new ideas, and grouping everything that needs the writer into batches. Each model step builds the question from the record, asks once, checks the shape and applies every item with the record's own rules; the prompts and the record rules come in as parameters. |
| [`parts.article_ops`](#partsarticle_ops) | code / helper | Operations that load a record by id, compute a change from it and (usually) save it, declared as a table and turned into methods: the loading, the saving and the order (load, compute, save only when the operation says so, give the result) are written once, and each entry says only what it computes. |
| [`parts.ask_and_apply`](#partsask_and_apply) | model / step | Asks a model one structured question, checks the shape of the answer, then applies it or returns a failed result. Generic over the app's answer type and result type: the prompt, the schema, the shape check and the step that writes are the app's; the call (counted under its own call type), the tolerant JSON reading and the failure handling are shared. A failed call, a reply with no JSON and an answer of the wrong shape all give the failed result with a reason; nothing is thrown by the call. askForChanges asks for typed operations instead: an operation batch checks them, a refusal is sent back to the model once, then they are previewed or applied all or none, with a result line made from the applied operations; questions the model has are returned first, for the caller to stage. |
| [`parts.ask_answers`](#partsask_answers) | code / helper | Answering structured questions (the ask-question mechanism): the in-progress answer of one question, the order of its options (recommended first, stable otherwise), how a draft becomes the answer that is sent (selected, selected with a note, or free text; nothing while unanswered), and how questions and answers read as text. Generic over the app's question and answer types. |
| [`parts.ask_clarification`](#partsask_clarification) | code / wiring | Staged structured questions, resolved by id. The questions and what is needed to carry on are stored under one id; the answer must validate against exactly the staged questions (none or a bad one leaves the turn waiting, never coerced), is folded into the paused run through a one-shot channel, and the run resumes; a follow-up question raised while resuming is staged the same way. Only the session that staged a batch can resolve it. The answer can instead be handed to the ordinary turn and the paused run dropped. |
| [`parts.ask_model`](#partsask_model) | model / step | Asks a model one structured question, reads the JSON tolerantly, checks its shape and returns a value. The caller says what happens with no usable answer. |
| [`parts.assistant_assembly_support`](#partsassistant_assembly_support) | code / step | Two decisions the assistant's wiring needs that carry no model call. A write over an existing file is allowed only when the session read the file or wrote it itself, matched by workspace-relative path against entries like `read_file: <path>` and `wrote <path>`; a file that was only listed or run does not count. A memory consolidation run that did not happen (disabled, no audit log, failed) says why and changes nothing without counting; a run that finished is counted, and says either that nothing was proposed or how many proposals wait for the user. |
| [`parts.batch_confirmation`](#partsbatch_confirmation) | code / helper | The stored confirmation of a batch turn: when the projection is large, the probed results wait under a key while the person decides, so approving resumes without probing again and declining can still show what was found. Stored unversioned as it always was, or through a versioned format when one is given. |
| [`parts.brief_profile`](#partsbrief_profile) | code / wiring | A brief and a writing profile given to a model whenever it writes: fields trimmed and cut, empty ones dropped, terms de-duplicated and capped, the guide as plain lines in the order of the labels, and saved profiles in one settings key that skip unreadable entries and replace by id. |
| [`parts.build_model_input`](#partsbuild_model_input) | code / helper | The one way an item becomes model input: the permission gate is asked, then the item is rendered and wrapped. |
| [`parts.call_support`](#partscall_support) | code / wiring | Small mechanics around the model calls and page reads of a service: a model client that remembers the message of the last error it raised, a wait that ends at once when a stop is signalled, reading the pages a message pointed to with each failure kept with its reason, and a saved text setting with a fallback. |
| [`parts.capped_client`](#partscapped_client) | code / wiring | A model client with a spending cap in dollars and a record of what each type of call cost. |
| [`parts.capture_turn`](#partscapture_turn) | code / wiring | One turn of chat-held state: what a message adds (comments, decisions, corrections) is read by the app's own step and stored per text; a message that cannot be placed is held until the person says which text; the system prompt gets the record, the text (clipped, wrapped as outside content when asked), the ideas, the style, the sources and what is still open, in a fixed order. A failure of any kind gives the not-captured note, so an assistant cannot claim something was saved that was not. Also a port backed by a key-value memory. |
| [`parts.change_log`](#partschange_log) | code / step | Makes a change, logs it first, and undoes it. Undo never overwrites an item that changed since. |
| [`parts.chat_action_tools`](#partschat_action_tools) | code / helper | The executors of a workspace assistant's tools: read_file, list_directory, write_file (only staged; the file's final newline is kept), run_shell_command (cwd resolved and checked; only staged) and send_email (arguments checked; only staged). Every check runs on the call's own concrete arguments, whatever the person's message said. A read that finds nothing is a typed not-found answer, not a tool fault. |
| [`parts.chat_app_state`](#partschat_app_state) | code / helper | The state decisions of a chat screen: the live turn as a reducer (start, progress, token, tool step, end), which entries an undo removes, how an approval or plan card is marked resolved, what a typed message does (ignore, ask for setup, steer a running turn, send), whether a saved setting waits for the running turn, what a declined request does, what to release when a turn ends, the entry a finished turn leaves (reply, stop marker, cards, escalation), the usage total and the order of the health checks. |
| [`parts.chat_edit_flow`](#partschat_edit_flow) | model / wiring | The skeleton of a chat edit: the present text is saved as a version first, the model is asked (the listener hears asking), the answer is dropped when the person stopped the run, a failed answer ends with the app's failed result, else it is applied (applying, with a short note). |
| [`parts.chat_history`](#partschat_history) | code / wiring | The conversation so far as the earlier messages of a model call that changes a document, so an instruction like "add the rest of those" can be followed: the newest turns, each clipped, runs by one side joined, the oldest dropped to fit, starting with the person and ending with the assistant. Put before the document so what stays the same from one request to the next stays at the start. |
| [`parts.chat_mode`](#partschat_mode) | code / step | The chat modes Auto, Just answer, Suggest and Change, and where a message goes under each: apply, propose, draft, review or answer. In Auto the app's own reading of the message decides; a forced mode makes no reading call, and anything failed or unclear is an answer, which changes nothing. Also the options of a mode box, from the app's wording. |
| [`parts.chat_session_actions`](#partschat_session_actions) | code / helper | The header and panel actions of a chat screen around the assistant, over ports: undo the last exchange (the notice clears itself after five seconds; the lines that go are the screen's), clear the conversation and reset what was derived from it, export the transcript when it has something in it, delete everything the browser keeps after a yes, open a panel as loading and then with data, and run one memory-panel action with a busy flag and a reload; what Send does with the composer's text (a command the screen answers, the setup prompt, a steering message while a turn runs, or a turn); and what a declined approval does (resume a staged action, or record the decline now or when the running turn ends). None does anything while the assistant is still starting. |
| [`parts.chat_staged_actions`](#partschat_staged_actions) | code / helper | Actions a model proposes (write a file, run a command, send an email, undo) kept as files in Chat's record format until the person says yes in the conversation, then applied by id through the shared approve: stage, load, discard, sweep the abandoned (older than 24 hours), and apply, which leaves the record in place when the work throws and refuses an unknown id, another kind, an overlapping apply or a payload edited since staging. New records are version 1 bytes or the version 2 superset while the app's switch says so; both are always read. |
| [`parts.chat_staged_apply`](#partschat_staged_apply) | code / helper | Carries out one staged action after a yes: a write (path checked again, what was there recorded for undo, then written), a command (cwd checked, workspace snapshots before and after, an undo entry from the difference), an undo (restore and remove; never itself logged) and an email (the outgoing-text check repeated, then the injected transport). A failure to record the undo entry after the action landed is logged and never fails the action, so a second approval cannot repeat it. |
| [`parts.chat_turn_run`](#partschat_turn_run) | code / helper | What a chat screen does around one model turn, over ports: say there is no assistant (with the fields Retry needs), start the live turn, call the assistant with callbacks that feed the live state, the tool steps and the plan tasks, show what the shared presentation made of the result, refresh the plan views, turn a failure into a retryable error entry, and at the end release what was held back while it ran (messages sent mid-turn, declined approvals, settings saved mid-turn, the steering queue), in that order. |
| [`parts.chat_undo_log`](#partschat_undo_log) | code / helper | The undo log of an app that applies writes and commands after a yes: one flat entry per applied action in Chat's `.undo-log` shape (newest 20 kept across kinds), what a write target holds before it is overwritten (a binary file is not undoable), the entry of a command from its before and after workspace snapshots (only a truncated walk makes it not undoable), and the revert plan of an entry. |
| [`parts.claim_check`](#partsclaim_check) | code / wiring | Checking a claim against the passages stored for it: one bounded model question, a verdict (supported, partly supported, not supported, contradicted) with a reason, and what the verdict ran on (the claim text and each passage's fingerprint) so a later reader can refuse a verdict that no longer applies. A check that could not run is never a pass, and a claim backed only by the person's own say-so is never fully supported. Passages are shown to the model wrapped as untrusted. |
| [`parts.claim_reconcile`](#partsclaim_reconcile) | code / wiring | Matching the claims a model found in a text with the claims already stored, by rules that keep a person's work safe: a sure match keeps the id, an unsure one is kept and marked for a check, a confirmed claim the model no longer finds is kept and marked, an unconfirmed one that is gone is dropped but reported, a confirmed claim never changes kind, a quote that is not in the text is reported and not stored, and the same stretch of text is never one claim twice. Also reading the model's list of claims, grouping sections so one call stays within a size, and taking out links to records that no longer exist. |
| [`parts.claim_verify_flow`](#partsclaim_verify_flow) | code / wiring | The order of work when claims are verified, over the app's own steps as ports: a repository is searched first and a claim it does not settle goes on to the web (unless only the repository was asked for, no web is available or a stop was signalled); otherwise claim by claim with a stop honoured between claims and progress reported. A claim with a stored passage is checked against it; one without is searched for, the first pages are read and kept as proposed sources, one check says whether they back it, and if none does they are dropped and the lookup recorded. |
| [`parts.claude_cli_client`](#partsclaude_cli_client) | code / wiring | A model client over the local `claude -p` command: plain calls, and calls where the command runs its own tool loop against a tool server (an MCP server the app names). The process and the loopback socket are ports, so it runs wherever the ports do (Node, or a desktop shell). Before a read-only tool runs, the tool server asks the client's caller through a gate on a loopback port; the gate fails open exactly as the protocol part says. The CLI's own tools stay off, the process runs in a folder with no project files, an abort kills the process, and the call can return an action the tool server staged. For developer testing only: a subscription login may not be used for a product. |
| [`parts.claude_cli_host_client`](#partsclaude_cli_host_client) | code / wiring | A model client over the local `claude -p` command for a desktop shell whose native side starts the command, builds its arguments and keeps the tool server: the client asks the host for a plain call or a call with tools, ends a call the person stops, turns an action the tool server staged into the app's own response, and uses the same prompt, reply reading, fence stripping and usage as the other command client. Calls with tools are refused unless the app allows them. For developer testing only: a subscription login may not be used for a product. |
| [`parts.claude_cli_node`](#partsclaude_cli_node) | code / wiring | The Node ports of the claude command client: a process runner over node:child_process (no input, piped output, UTF-8 per chunk) and the loopback TCP host of the tool gate (newline-delimited requests, one reply each, a peer that resets is ignored). |
| [`parts.claude_cli_protocol`](#partsclaude_cli_protocol) | code / helper | The protocol of the local `claude -p` command, as pure functions: a transcript as a system prompt and one prompt (earlier turns framed as really said), the argument lists (no built-in tools, only the given MCP server, the prompt after `--`), reading the result (reply, usage with cache tokens counted in, the main model of several), stream-json read a chunk at a time with tool steps reported, the failure message, a code fence taken off a JSON reply, and the answers to the one-line requests of the read-only tool gate. The gate fails open: anything unreadable, missing or thrown is an allow. |
| [`parts.cli_app_render`](#partscli_app_render) | code / wiring | An app session on a terminal: progress while an action runs, and each decision it staged shown and answered, with the changed-meanwhile case handled. |
| [`parts.cli_args`](#partscli_args) | code / helper | Parses `app [command] [options] words` strictly, with built-in --help and --version, and writes the help text. |
| [`parts.cli_commands`](#partscli_commands) | code / helper | A slash-command list: lookup key, help text and the quit words. |
| [`parts.cli_handlers`](#partscli_handlers) | code / wiring | The slash-command table of a line-based surface over ports: `/why /layers /sources /steps /plan /help /clear /status /export /undo /undo-action /memory /search /goals /model /project /email /cost /doctor /config /checkpoint`. It decides the route of `/plan` (graph pane or static render, sketch, pending approval, goal tasks), which probes `/doctor` runs for the backend in use, the order of the reads behind `/status`, `/cost` and `/memory`, one confirmation for a staged revert, and that a failed export is reported and not thrown. |
| [`parts.cli_host`](#partscli_host) | code / wiring | The command-line front end of an app: safe output, fail-closed prompts, slash commands, and a loop that handles one input line at a time. |
| [`parts.cli_line_queue`](#partscli_line_queue) | code / helper | Handles input lines one at a time, in arrival order. |
| [`parts.cli_non_interactive`](#partscli_non_interactive) | code / helper | Reads whether a run may wait for a person: decline every approval, or refuse to start without a terminal. |
| [`parts.cli_prompter`](#partscli_prompter) | code / wiring | Yes/no, free-text and choice prompts over a readline interface that fail closed: no answer means no. |
| [`parts.cli_render`](#partscli_render) | code / wiring | Shows a runtime job and a staged approval in a terminal, and applies an approval only on a yes to the preview just shown. |
| [`parts.cli_terminal`](#partscli_terminal) | code / helper | Makes untrusted text safe to show in a terminal or a page: control sequences removed, one line, indented block. |
| [`parts.command_handlers`](#partscommand_handlers) | code / wiring | The slash commands that change settings, decided as view data: `/config` (list, set with a pin and a check, reset after a confirmation that cannot leave settings which will not start), `/layers` (list, switch, reset, pin and cautions), and the typed request for `/memory`, `/model`, `/project` and the program's own arguments. A surface reads the line and draws the returned blocks. |
| [`parts.command_outcome`](#partscommand_outcome) | code / helper | What a chat screen does with a typed slash command and with its first mount, over ports: /why and its siblings, /project, /email and /undo-action are answered on the screen from shared text and never sent to the model (each says whether the message was one, the first that takes it ends it; /plan asks for the goal graph only when no plan is drafted; /project shows its answer, then saves the choice; /undo-action lists or stages a revert for the ordinary approval card), and the mount sequence loads the saved settings, reads the host environment, shows a configuration problem or builds the assistant, brings the stored conversation and a saved plan back, stopping when the screen has gone. |
| [`parts.command_table`](#partscommand_table) | code / wiring | The commands of an app in one table: name, usage, description, aliases, and whether each is on every surface (`both`) or on one (`<surface>-only`, with a reason). A surface's command list, its dispatch keys and the command a typed line runs come from the table, and a check finds repeated names, colliding aliases and missing reasons. |
| [`parts.comment_ops`](#partscomment_ops) | code / wiring | The comments, decisions and corrections a person states in chat, per text: a comment is found by id or by the person's label (the latest wins); a decision ends the conflicts its comment was in on both sides; a conflict is always mutual; an op that cannot be applied is reported, never dropped. The merge keeps a change made to the same text in between. |
| [`parts.connection_sharing`](#partsconnection_sharing) | code / wiring | Two screens of one app served from the same origin (a chat and a writer) keep their model connections apart. This copies a connection from one to the other once, so a person who set up one is not asked again: the chat page's settings (provider, key or model proxy with its token, page-reading proxy, search key, repository token) into the other screen's own connection, and back. A page that already has its own connection is never touched; a copy is made once (a marker records it, also when the other screen was cleared on purpose). The storage is a key-value port that may throw; nothing here throws into the caller. |
| [`parts.consent_gate`](#partsconsent_gate) | code / wiring | A gate that shows a notice until the user has accepted this version of it, records the accepted version through a store, and asks again for a new version. A session that cannot be asked (piped input, a browser tab) is never shown it. |
| [`parts.design_menus`](#partsdesign_menus) | code / wiring | Menus of adjustments a person can ask for in a chat: categories holding aspects with options, offered as "Aspect: option" suggestions, a typed suggestion keeping its aspect (or its aspect with a value of the person's own) and any other words taken as the request, each turned into an ordinary chat message. The menu data and the wording of the message are the app's. |
| [`parts.doctor`](#partsdoctor) | code / wiring | The doctor: a list of checks run in order over ports, each giving pass, warn or fail with a label and a reason, and the plain-text report. Ready checks: an HTTP health endpoint, a command that must run, a folder that must exist, a folder that must be writable. A check that throws becomes a failure. |
| [`parts.documents`](#partsdocuments) | code / step | The documents of a folder as items a judgement can be run over: a walk with limits, text of plain text, markdown and HTML, and a gate that is asked before a document is read. |
| [`parts.env_flags`](#partsenv_flags) | code / helper | Reads an on/off setting from an environment variable the way every AUDIT_* switch does: on unless switched off (0, false, off, no, disabled), or off unless switched on (1, true, on, yes, enabled). A typo keeps the default. |
| [`parts.error_classes`](#partserror_classes) | code / helper | What a thrown turn error means to a person: the words to show and whether trying again is worth offering. Patterns are ordered most specific first. A failure to start the model command, a runtime FlowExecutionError (a 401 or 403 means a wrong key on a direct backend and a wrong token on the proxy; a 5xx means unavailable), a host that cannot be reached, and a retryable fallback that carries the underlying message cut to 300 characters. |
| [`parts.execution_mode`](#partsexecution_mode) | code / wiring | The mode a turn runs at, named and decided from four facts: a plan cancel handled in place (PLAN), a batch research list (RESEARCH), an approval gate (CONSEQUENTIAL), a trivial turn (FAST), anything else (TOOL), in that order. Each mode has a one-line statement of what it guarantees. A tracing form also reports the mode. |
| [`parts.fact_memory`](#partsfact_memory) | code / helper | The rules of a memory of facts about the user, without the storage: the write gate that redacts secrets and holds instruction-shaped claims, the route a candidate takes (durable, pending or session) by mode, a keyed fact replacing the one before it, rendering under a character budget, and an audit log with pre-images that can be undone; then a handoff digest of each conversation with a read-only recall tool over the digests, and a reviewer that, after a turn, proposes what held across turns, has it verified and hands it to the app to stage; then consolidation, one bounded model pass that proposes merges, supersessions and tightenings of the stored facts, plus a rule that proposes archiving a fact whose last sign of use is older than a retention window (it reads timestamps, never text). Proposals are only staged for the user; applying one is the app's write, through the one durable writer and its audit log. Also here: the repository over a key-value store with the transaction that lands several lists at once and the one-writer-at-a-time lock, the transition events (built from the audit entries, scrubbed when a fact is forgotten, replayed to check the log), the undo of one audit entry and the application of one accepted proposal as pure list changes, and the structural reading of a fact (tier it lands in, reliability, status label, migration of an old record). The app supplies the store, the clock and what a fact is made of, and reads the flag that turns consolidation on (it ships off). |
| [`parts.fact_memory_facade`](#partsfact_memory_facade) | code / wiring | The public face of a fact-memory service: the methods an app's memory class would repeat as one-liners over the shared service, the event and audit wiring and the session-edge digests (record facts, stage reviewer operations, load, forget, undo, consolidate and its proposals, the archive, confirm and reject pending entries singly or by category, the status, the event and audit readers and the digest calls). An app extends it with its own types and binds the three parts once. It also gives the read-only snapshots: the archive list, the memory summary (experience lists cut to a preview limit, newest first) and the full export (uncut, with digests, archive, audit log without forgotten pre-images and the governance state), over snapshot ports the app supplies. |
| [`parts.fact_memory_wiring`](#partsfact_memory_wiring) | code / wiring | The plumbing around a fact-memory service. Transactions: one writer at a time, all writes of an operation land together with the audit log first, events handed to extra sinks only after the commit and only for changes that were stored. Events: numbered (continuing the stored log or the last number handed out, so sinks keep counting when the stored log is off) and kept in a bounded stored log when on. Audit log: appended with consecutive numbers and rotated, keeping every entry newer than the consolidation watermark (read only when the log is long enough to rotate). Readers of both logs. Session-edge digests: one bounded fail-open call at a session end and one before a compaction (a compaction's own summary message is not read again), skipped without a user message and when memory is off, the cost of those calls counted. |
| [`parts.failure_hint`](#partsfailure_hint) | code / wiring | What to try after a model call failed, chosen by the backend and never by the wording of the error: the backend that fails when the person is not signed in gets the sign-in hint, every other backend the check-your-key hint. The words are the app's. |
| [`parts.features`](#partsfeatures) | code / wiring | Feature switches of an app: on/off switches, modes with named choices and bounded numbers, each with a default, who may change it, what it requires and a caution. The value is the operator's environment variable, else the user's saved choice, else the default; a change that is not allowed is refused with a reason. |
| [`parts.file_app_stores`](#partsfile_app_stores) | code / wiring | The four on-disk stores a file-backed assistant keeps under one data folder, one sub-folder each (transcripts, experience, checkpoints, reminders). The folder names are the stored layout that existing installs read, so they are fixed in one place. The file backend is a port. |
| [`parts.file_changes`](#partsfile_changes) | code / wiring | Text files as a change-log subject, and snapshots of a workspace to see what a command changed, what undoing it needs (nothing when the walk was truncated; otherwise what to restore and remove, with the paths it could not capture listed), and the revert plan of a flat undo-log entry. |
| [`parts.file_consent_store`](#partsfile_consent_store) | code / wiring | A consent store kept in one JSON file: `{ version, acceptedAt }`. A missing, garbled or versionless file reads as none; the folder is made when missing. |
| [`parts.file_move`](#partsfile_move) | code / step | Moves files inside a folder: staged, shown exactly, applied against the fingerprint of what was shown, logged first, and undone only while each file is as the move left it. |
| [`parts.file_settings_store`](#partsfile_settings_store) | code / wiring | A settings store kept in one JSON file: owner-only, written through a temp file and a rename, writes applied one after the other. |
| [`parts.fill_empty`](#partsfill_empty) | code / wiring | Drawing a first version of a sheet of settings from what a model read in a text: only the fields the person has not set are filled, the names filled are returned so they can be shown as drawn, and a sheet is drawn only when nothing is set yet and the text is long enough to describe. |
| [`parts.first_run`](#partsfirst_run) | code / wiring | The first-run flow as a state machine: list the providers, take a choice, show how to get a key, take the key (cleaned, shape-checked, optionally tested live, three attempts), and give the patch to save. A terminal runs it over a prompt port; a form feeds the same steps. |
| [`parts.gesture_log`](#partsgesture_log) | code / helper | State for a touch layout, as plain values: where a dragged sheet settles (closed, half, full), what a horizontal swipe does (archive, later, or nothing under a threshold), a swipe log that undoes the latest swipe, and an approve, edit and skip queue that holds the current item while it is edited. |
| [`parts.git_exclude`](#partsgit_exclude) | code / wiring | Keeps an app's own folders out of a workspace's git repository. |
| [`parts.goal_thread_record`](#partsgoal_thread_record) | code / helper | The record of a new goal thread for the goal tree to mint: the goal text as success criteria and rationale, no tasks, not executing, in the stored key order. An app whose thread has more required fields spreads it and adds them. |
| [`parts.goal_tree`](#partsgoal_tree) | code / helper | Goals kept as threads with a status, a mode, tasks and links to their siblings, and one focus pointer: the scheduler that gives one thread focus (at most one is ACTIVE), the read view over the record, what a message that arrives mid-task does to the goals (note, later, new goal, cancel), and which goal a message belongs to. The app's goal record type is a parameter; a classifier judges a message's scope and urgency in one model call (an unusable answer queues the message instead of switching tasks, and a correction to the task in flight is always immediate), and its answer is what the steering function takes; when a goal is done, or a turn ends, one model call proposes up to three next steps, each with a confidence that decides whether it is kept, asked about or only shown, built from a bounded summary of the earlier conversation, the steps taken and every other goal. Whether suggestions are on is the app's flag. |
| [`parts.grounded_sketch`](#partsgrounded_sketch) | code / step | One lightweight plan sketch for a request, as advice and never a commitment: an optional bounded read-only investigation becomes a grounding text, one model call makes the sketch, the listener hears that one was made, and the result (or the lack of one) becomes the app's reply. It stores no plan and stages nothing for approval. |
| [`parts.harness_checks`](#partsharness_checks) | code / wiring | The semantic checks of one harness run, by name: a contradiction check, a change reviewer, a failure matcher, a criterion-coverage check, a constraint judge, a task-completion check, competing hypotheses with their judge, a reviewer revision, standing constraints and a token budget. Each check is one port, typed from the harness's own options, with one gate; a check whose gate is off is never read and leaves its key present with undefined, a group of keys exists only while its gate holds. Returns the entries by name for the options builder, so the app keeps the order of the keys. |
| [`parts.harness_options`](#partsharness_options) | code / wiring | Puts the options of one harness run together. The harness takes one object with dozens of hooks and switches that an app wires from its own flags; the part holds how the object is built: a switch that is off leaves its key present with undefined (the harness reads that as not wired), a hook is built only when its condition holds, a group of keys exists only while its condition holds, entries apply in order, and the harness's layer reports and the supervisor's lines are forwarded as layer-activity events to the app's one event channel (a line cut to 200 characters). Typed over the options type the caller gives, so each key must be given what the harness expects. |
| [`parts.harness_proposer`](#partsharness_proposer) | code / step | The tool executor a one-loop harness run drives: once per main-loop iteration it runs one step of the tool loop and answers the harness with continue, complete (the answer) or failed (the iteration budget, kind exhausted); a pause for approval is a thrown error the app builds, which the harness rethrows unexamined, so it is never taken for a tool failure. The flat proposer holds the per-attempt iteration budget (reset per plan step), the one answer decomposed subtasks share, step instructions sent once per task, supervisor findings and mid-turn notes put in front of the model, the fold of the harness's control state into the turn's (the more restrictive wins), and one re-answer after a source-weighing note. The batch proposer runs probe, calibrate, confirm, resolve and synthesize, one phase per iteration. Also the traced tool policy: the policy and one trace event per decision. |
| [`parts.harness_run_assembly`](#partsharness_run_assembly) | code / helper | The options of one harness run in one table: the app's model-backed checks by name with the gates that decide which are wired, its switches, the supervisor's decider and question channel (each decision reported as one event), the layer policy and the hook that asks which plan a layer reads, and the hooks it wants told. A switch or check that is off leaves its key present with undefined; the keys come in a fixed order. |
| [`parts.harness_stage_ports`](#partsharness_stage_ports) | code / wiring | The inputs of the harness stage of a turn over its reads and ports: what a harness-driven proposer gathered (its sources, its batch budget) is read back after the run, each result builder (paused, finished) is given those reads, the usage so far and the usage sink, the review notice is added only when a note was never drained, an escalation with questions is staged only when asking is on, the tool loop stopping for approval does its first step and then builds its result, and the cleanup runs last in every case. |
| [`parts.harness_turn`](#partsharness_turn) | code / step | Runs one turn through the 11-layer harness and returns it structured: completed with the harness result, or paused with its checkpoint. Keeps the checkpoint at every iteration, resumes the run a crash or a pause left behind, counts resume attempts before each try and discards a checkpoint that has failed twice, and cleans up checkpoint and counter when the turn ends for good. Collects the layer reports and the last verification result. |
| [`parts.harness_turn_context`](#partsharness_turn_context) | code / wiring | What one harness turn needs around its options. Escalation plans: resolved once from the opening state, the failure-matcher layer judged as it stands after one failure and first in the call budget (adaptive), the adaptive decision recorded next to a shadow run, a live plan re-resolved with fresh failure counts. Fact seeding: prior eligible facts re-seeded once (the last N, not new), then only this turn's facts (new), plus the deduplicated list a change is held against. Telemetry: one outcome row per turn under a unique id, a shadow row, a feedback row against the previous turn, never throwing. Per-layer model-use counting and the notes of tasks the completion check refused. |
| [`parts.harness_turn_signals`](#partsharness_turn_signals) | code / wiring | The per-turn pieces of a harness run that read the turn's classification and the session, in no app's own types. The complexity signal: risk (mapped by the app), task count, durable plan, which tools are consequential (write, execute or unknown effect), the tools exercised, the classifier's verdicts and the run state. The filter that keeps a conflict already surfaced this session from being surfaced again (its signature is its beliefs' statements, sorted). The live progress record of a checkpoint: steps used, the node just run and, with a durable plan, its position and each task's status. |
| [`parts.id_migration`](#partsid_migration) | code / wiring | Giving stored ids of an old form the new form inside one format version: a list's ids that are a prefix and a number (`wc3`, which repeated from text to text) become the form that names their text (`wc3@<text id>`), and every field that refers to them follows. Safe to run again: an id already in the new form stays, a new id that is already taken keeps the old one, and a record with nothing to rename comes back as it was. Meant for the settle step of the versioned format part. |
| [`parts.idea_list`](#partsidea_list) | code / wiring | A record's list of ideas: an idea needs text, may be tied to a known section, may not repeat one that is not dropped; setting the state to open forgets where it was used; an edit may clear the section. Generic over the idea type; words and state names are passed in. |
| [`parts.impact_resolution`](#partsimpact_resolution) | code / wiring | What else a change touches, around the model's judgement: where to look first (the items linked to a changed one), how much of each section is shown, and applying the answer: invented ids are skipped and reported, an item is flagged for review but never cleared, a changed item is never flagged itself, a proposed link is added only when both ends exist and it is new; a changed source's per-claim judgement marks a claim for a re-check and flags its section when likely wrong. |
| [`parts.injected_failure`](#partsinjected_failure) | code / helper | A proposer wrapper for benchmarks that makes a stall on purpose: it seeds recurring same-class failure records and an observation on the first call, reports failed executions for the first iterations, lets the real proposer run a bounded number of times, then replays its last answer as completed. Eval support only. |
| [`parts.input_editor`](#partsinput_editor) | code / helper | The state and key handling of a multi-line input box with history: one state value (draft, cursor, sent lines, recall position, the draft kept while recalling), and `applyKey` giving the next state and, when Enter sent the draft, the line to send. Enter after a backslash makes a newline; Up and Down move between wrapped rows first and recall earlier lines only at the first or last row; while a question is asked there is no recall and the answer is not kept. Typing, paste (line ends normalised) and dropping the draft when a question appears or goes away. |
| [`parts.instruction_fragments`](#partsinstruction_fragments) | code / helper | Four size-capped slots of instruction text, one per phase (plan step, verification, failure recovery, tool use), loaded once at session start through the app's loader. A protected base paragraph follows every non-empty block and no fragment can remove it. With every slot empty the prompt is returned untouched, the same string. Judge and classifier prompts get no slot. |
| [`parts.intent_classifier`](#partsintent_classifier) | code / step | Reads what a user message asks for with one model call whose answer has many fields. The app gives the prompt, the answer schema, how its fields are read and the safe answer; the part makes the call and, when anything goes wrong (the call, the reply, the shape), gives the safe answer, which names the risk as unknown and asks for approval, never one that looks safe. It also holds the risk vocabulary (an unknown risk counts as high for a task graph) and the readers every such classifier needs: index lists, enums, trimmed strings, and a task list made safe for a task graph. A design can also declare the other judgements of the answer as data (flags, choices, string lists, index lists, a name from a list, a task list, each with the conditions under which it counts) and the notes that tell the classifier what the session already holds (a plan is active, constraints in force, keys of stored facts); the part builds the schema, reads the answer by one set of rules and gives the careful answer on failure. |
| [`parts.issue_batches`](#partsissue_batches) | code / wiring | What needs the person's attention in batches: count them, say them as plain lines for the answering model (a few per group, how many more are open, then those that need the person's choice), test whether a span touches a stretch of text, shorten a label, and pick the next claims to check (factual ones no check backs yet in text order up to a limit; named ones even when backed). |
| [`parts.job`](#partsjob) | code / wiring | Runs work as a job with progress, soft and hard stop, cost and time, and notices a job that never ended. |
| [`parts.json_config_store`](#partsjson_config_store) | code / wiring | Settings kept in one JSON file: merged on save, written whole and owner-only. |
| [`parts.jsonl_log`](#partsjsonl_log) | code / helper | An append-only log of events, one JSON object per line (`at`, `sessionId`, `kind`, `content`), in a file only its owner can read. The content is not scrubbed, so a caller turns it on deliberately. The folder is made and a file left by an older version is restricted on the first write. A logging problem is given to the app's error hook and never reaches what is being logged. |
| [`parts.judge`](#partsjudge) | model / step | One fixed question to a model as a definition: prompt, answer shape, how to read it and the verdict when there is no usable answer, with a marker phrase for side-call policy. |
| [`parts.judge_batch`](#partsjudge_batch) | code / step | Judges many items, one model call per batch, writing a record per answered item. Running again skips what is already judged. |
| [`parts.judge_injection`](#partsjudge_injection) | model / step | Asks a model whether outside text tries to steer an assistant. It only reports. |
| [`parts.keyed_queue`](#partskeyed_queue) | code / wiring | Runs operations one after another per key and together across keys, so two steps on one record (read, wait for a model, save) cannot save over each other. A wrapper queues every method of an object by a key taken from the call; reads can be left out; the number of waiting operations can be asked. |
| [`parts.keyed_record`](#partskeyed_record) | code / wiring | Records of one kind kept as JSON files in a folder, by key: each written through a temporary file and a rename, read back through a check and an upgrade of older formats, listed, deleted. A record that does not read is reported and left as it is. |
| [`parts.keyword_pick`](#partskeyword_pick) | code / helper | The safe lookup of a name that may come from model output: an own property of a table only, so a name such as `constructor` is not found. |
| [`parts.layer_policy`](#partslayer_policy) | code / wiring | Routes the harness's optional layers through its layer policy: the five semantic escalations, the opt-in layers and the model's injection check. An explicit environment value for a layer always wins, then the policy's decision (adaptive mode only), then the default (on). A plan only restricts: it never switches a layer on, and the injection check can be skipped only on a proof that no untrusted content or no tool-capable next step exists. Any error gives the static behaviour. |
| [`parts.layer_switches`](#partslayer_switches) | code / helper | The user-facing on/off surface for a set of reasoning layers (or checks), over rows of data with one environment flag each: the saved choices are written into the environment the layers already read, an operator's own value wins and shows as pinned, a layer without a flag is locked, a follower is on exactly when its leader is, and a layer whose requirement is off is reported, not changed. Also the change of one choice (refusing an unknown, locked or following id), the cleaning of a saved value and the grouped listing. |
| [`parts.layer_telemetry`](#partslayer_telemetry) | code / helper | Writes the outcome row of a reasoning layer (enums, counts, ids and costs only, built by the harness) to the local experience store under a key. Observational: no row, an unavailable store or a store that throws changes nothing. |
| [`parts.link_graph`](#partslink_graph) | code / wiring | Typed links between the items of a record, generic over the app's link type: drawing a link by hand (origin drawn, never changed by a model; drawing a proposed one confirms it; a duplicate and a circle over the kind named acyclic are refused), the circle check, the next link id, a confidence clamped to 0..1, and the one place a model's proposed link is built. |
| [`parts.list_view`](#partslist_view) | code / helper | A list a screen draws, over any item type: rows with group headers, the window of rows to draw for a scroll position, the scroll that keeps a row in view, keyboard movement that skips headers, and the keys of a shift-selected range. |
| [`parts.log_redaction`](#partslog_redaction) | code / helper | Redaction of secrets in text that is logged or shown. URL credentials and query values are masked; the app adds its own patterns as data (a regular expression and what replaces it, optionally only a named group). |
| [`parts.loop_notes`](#partsloop_notes) | code / helper | The wording of the notes put in front of the model during a tool turn (a pre-check conflict, a failed attempt, a message the user sent mid-turn, investigation findings) as a table of headers, and the one rule that lays the items under a header. |
| [`parts.loop_pause`](#partsloop_pause) | code / wiring | What a tool loop that stopped becomes, and how a loop resumed after an approval hands a further pause back: a staged action waits for approval, or is applied at once under the skip switch or for the running step of a trust-approved plan (never for a batch confirmation), or the loop gave up and the turn escalates; a pause reached while resuming is read under a high-risk classification and its user message was already recorded. |
| [`parts.mail_accounts`](#partsmail_accounts) | code / step | The list of connected mail accounts kept in a settings store (one record per account: route, address, privacy switches, permissions, review window), with a refusal to store anything secret, and the one sign-in state machine every route shares. Also what the Email screens keep about accounts (the accounts chosen from the computer's own mail program, their privacy defaults, the review window of each) and the connect-and-settings app over it (`createMailAccountsApp`: accounts, sign in, reopen, privacy, window, switches, disconnect, delete everything, as one list of named actions); the surface gives the settings store and the platform that reaches an IMAP account and keeps its password, and a sign-in never puts the password in a result. |
| [`parts.mail_app`](#partsmail_app) | code / wiring | Email behind the shared app-to-screen interface: one list of action names and inputs (catch up, senders, filing, spam, rules, to-do, ask, draft, reply, locate, search, move filed mail, undo moves, organise, undo change) for screens, the command line and the offline sample. Moving and organising are approval kinds: an action only puts them up, and only the surface's resolve, called for a person, runs them; no action and no model tool holds resolve. Prompts and model answers are never events here. Without a workbench (no model) only search is there. |
| [`parts.mail_change`](#partsmail_change) | code / step | Organising mail as a decision: a change (move, label, archive, read, star) is previewed row by row (subject, folders and marks before and after), shown to a person, applied only for exactly the messages and change that were shown, logged with the state before, and put back through that log. A message that changed since is reported on undo, never touched. More than one message needs a confirmation; no more than 200 in a request. The log is in memory for the session. |
| [`parts.mail_command`](#partsmail_command) | code / step | The `/email <subcommand>` line for every surface: review, catchup, spam, todo, reply, file, rules, undo. It parses the line against the fixed subcommand list only (never against mail text), words the usage and the one-line summary of each, and says that no account is connected when none is. The surface runs the action through the shared mail code and shows what comes back. |
| [`parts.mail_credentials`](#partsmail_credentials) | code / step | Sign-in for mail accounts: the OAuth authorisation-code flow with PKCE (consent address, state check, code exchange through a network port), token sources that keep a refresh or short-lived token in a secret store and renew it, single sign-on through an operating-system broker, and secret stores (in memory, session-only fallback, encrypted browser storage). Tokens and codes never appear in an error message. |
| [`parts.mail_data`](#partsmail_data) | code / step | Data controls for mail: what may be done on its own, the spending cap, disconnecting one account (token, cache, settings, host extras; with the steps to revoke the grant at the provider) and deleting all mail data. |
| [`parts.mail_draft`](#partsmail_draft) | code / step | Reply drafting with marked gaps and a facts check: a reply in the owner's voice that states only facts from the thread, memory or what the owner said, with a marked gap (the shared gap marker) where it lacks one. The thread is the only source for the facts check, which runs by default only for a draft the model reports as stating a date, price or commitment, is behind the spend cap, and marks claims the thread does not back with the shared unverified mark; a check that could not run says so. The article model and the claim check are ports. Saved to Drafts, never sent. |
| [`parts.mail_first_run`](#partsmail_first_run) | code / step | Which step of a mail app's first run comes next: the mail account first, then the AI connection, then the app. Pure; with no mail account an app opens a sample mailbox instead. |
| [`parts.mail_html_rules`](#partsmail_html_rules) | code / wiring | The string rules of the safe mail HTML reader: the allow-list of elements, the formatting that is harmless (colour, weight, alignment, sized text, padding, each against a strict pattern; no url(), position or negative margin), when text is hidden from a person (display none, zero size, text colour equal to its background), which link targets are kept (http, https, mailto, tel), a link whose text names another host than its destination, the sandboxed frame's document (a CSP that loads nothing) and a display name that shows another address. Everything is a function of strings; the DOM walk that reads elements stays the app's. |
| [`parts.mail_imap_sign_in`](#partsmail_imap_sign_in) | code / wiring | Connecting an IMAP account with an app password: the typed input is checked and resolved to a server (a preset, or a plain host name; no scheme, no port), the hosts are registered and the password handed to the platform's keychain, the login is tested by listing the folders, and only then is the account record saved; any failure after the password was stored removes it again, so a wrong try leaves nothing behind. Failures come back as one error with a code (invalid_input, wrong_password, host_unreachable, host_rejected, server_error, duplicate) and a sentence for the screen, specific to the provider where that helps. Also: the provider for a saved account behind the permission switches, reopening after a restart, signing out, and turning an Apple Mail account description into form values (never a password). |
| [`parts.mail_junk`](#partsmail_junk) | code / step | Layered junk judgement. Exact signals first, with no model: senders and domains that fill the owner's Junk folder and that the owner never wrote to, and senders whose mail the owner kept. Then the sender profile (person, business, newsletter, notification, cold outreach, suspicious, unknown: only the deceptive kinds can be spam) and one model call per sender for the rest, shown a few of the owner's own examples. Then guards that only ever lower a verdict: mail from anyone the owner wrote to is never spam, and a thread with no triage record, or one that needs a reply, is never spam. Doubt is unsure, and unsure leaves the mail where it is. Learning counts only mail the privacy gate lets a model read. |
| [`parts.mail_local`](#partsmail_local) | code / step | Mail already downloaded to this computer by a desktop mail program, as an account behind the one provider interface: read-only access through a source port (accounts, mailboxes, message rows, recipients, raw bodies, a cheap change mark), listing, reading and searching by subject and sender, changes (move, read, flag, save a draft) only through an optional actions port, and never sending or deleting. Also the folder kinds from names (and, for names in another language, one model question that sees folder names only), the owner's own address inferred from the Sent folder, and recent inbox counts per account. Apple Mail's scripted actions are one adapter: a named, allow-listed action with plain arguments, never script text built from mail. |
| [`parts.mail_offline_session`](#partsmail_offline_session) | code / step | The /email commands over the fake provider and an invented sample mailbox, with no network and no model, so the whole read, triage, to-do and draft path runs through the same shared code a connected account uses and can be driven by piped input. Models are injectable; the defaults are fixed stand-ins that answer from the generator's own labels. Sending is never done without an explicit approve of the fingerprint shown. The reply drafter, the read-only tool runner, the organising call and the send coordinator are ports. |
| [`parts.mail_organise`](#partsmail_organise) | code / step | Reversible organising tools a chat model may call (move, label, archive, mark read, flag, snooze) on top of the action log: one message runs with an undo, several become a pending preview that only the surface can confirm, a second change in a turn previews, and a call proposed after reading mail text is staged. The tool policy is a required port. |
| [`parts.mail_providers`](#partsmail_providers) | code / step | The three mail backends behind the one provider interface: Gmail and Microsoft Graph over a fetch-like network port and a token source, and IMAP over a transport port, with their pure protocol helpers (MIME header and body coding, IMAP wire parsing, provider presets). Credentials never enter the part: the token source and the transport are ports the host writes over its secret store and its sockets. |
| [`parts.mail_read_tools`](#partsmail_read_tools) | code / step | The read-only mail tools a chat model may call: search, read a thread, list folders, summarise, list the to-do items, count with grouping, and catch up. Each runs behind the host's read-only gate before it does anything, reads mail only through the privacy gate (excluded mail contributes a count, never text), wraps what it returns as outside text, and reports whether mail text reached the result so the turn can be marked untrusted. The gate, the search and the context chips are ports. |
| [`parts.mail_rule_gate`](#partsmail_rule_gate) | code / step | The eligibility gate for filing rules, decided in code from records and never from a prompt, at three moments: when a rule is proposed (every example behind it must be eligible), when it matches mail, and after the mail is filed (a reply that arrives later pulls the thread back). A thread is eligible only when it has a triage record that says no reply is needed, no deadline, nobody to wait on, a no-action category (newsletter, receipt, notification, promotion), the owner has never written in the thread, and no sender or recipient in it is someone the owner has written to. Everything fails closed: a thread with no triage record is not eligible. |
| [`parts.mail_rules`](#partsmail_rules) | code / step | Filing rules: learned from how mail is already filed (senders, domains and list ids that fill a folder), or described in plain words and judged by a model, or stated by the owner. A rule starts proposed and acts only after the owner approves it; two corrections pause it. Matching exact rules runs in code; described ones in one model call. A host gate has the last word after every match: mail that may need action is left where it is. Applying a rule goes through the host's organising path, so it is not in this part. |
| [`parts.mail_rules_apply`](#partsmail_rules_apply) | code / step | Filing rules meeting mail. New mail meets the active rules through the organising path, so the policy gate, the per-turn ceiling and the action log all apply: one message is filed at once and logged (and recorded as filed by the rule, for the correction path), several become a preview a person confirms. A rule on mail already in the mailbox is only ever a preview. After filing, every message a rule filed is checked against the rule gate again; mail that no longer passes is a leak: the filing is undone when it still can be, the leak recorded and the rule paused. The organising call (and so the tool policy in front of it) is a port. |
| [`parts.mail_send`](#partsmail_send) | code / step | Sending mail as a decision: the message is staged and shown with every recipient (Cc and Bcc included) and a warning for one who is not on the thread; nothing leaves until a person approves exactly what was shown. Text with a marked gap or an unverified mark is refused. A send is claimed once; one that failed part way needs a new approval that says it may have gone. An optional delay holds an approved message as a draft, and undo inside the delay deletes it. The account's send switch stays the owner's. |
| [`parts.mail_source`](#partsmail_source) | code / wiring | The threads of a mailbox as items a judgement can read, behind the privacy gate: nothing is listed or returned while the account is not switched on for a model to read, or for a folder, sender or domain that is excluded. The read side of a mail provider carries nothing that changes mail. |
| [`parts.mail_sync`](#partsmail_sync) | code / step | Incremental sync from a mail provider into a cache, resumable after an interruption, with a per-account review window (how far back to sync, with backfill when the window widens). The sync token doubles as the resume marker. |
| [`parts.mail_testkit`](#partsmail_testkit) | code / step | Test and demo material for mail code, not part of a shipped app: a seeded synthetic mailbox, an in-memory provider over it, a local-mail fixture source, fixture servers that speak the Gmail and Graph APIs (over a network port) and IMAP (over a transport), the conformance suites a provider or a mailbox cache must pass, and the labelled, hostile and question corpora with their baselines. |
| [`parts.mail_todo`](#partsmail_todo) | code / step | The scored to-do list built from triage records: threads that need a reply plus threads the owner waits on. Priority and urgency are two scores from named signals, four groups come from the scores, every item has a readable reason. A drag or "not urgent" is a correction that wins; items complete when the reply is sent and reappear when the other person writes again. Pure functions, no model. |
| [`parts.mail_todo_view`](#partsmail_todo_view) | code / step | The to-do list as views: the smart folders (To do, Needs reply, Waiting on others) with their counts and threads, the four groups for a chosen folder, the reason strip text for an open thread, and the correction a drag to another group records (dropping on the same group records nothing). Pure functions over the scored to-do items. |
| [`parts.mail_triage`](#partsmail_triage) | code / step | Mail triage: one batched model call per set of new threads gives each thread a record (category, needs-reply, priority, urgency, who the owner waits on, a stated deadline, one sentence of reason), and the catch-up review runs it over a review window, resumable and cancellable, then lists what needs a response. All mail text reaches the model through the privacy gate and wrapped as outside text, with structural flags (sender or reply-to mismatch, link mismatch, delimiter tags, oversize). A record the owner corrected is never overwritten; a failed call leaves every record alone. |
| [`parts.mail_workbench`](#partsmail_workbench) | code / wiring | The mail capabilities as one object a screen can drive, read-only by construction: catch up on a window of mail, sort senders, judge spam, propose a folder for mail that needs nothing, propose filing rules through the rule gate, build the to-do list, answer a question with the read-only mail tools, and draft a reply. Spam, filing and rule results are proposals; the two moves it can make (a confirmed filing move and its undo) are called only by a person's approval and run through the logged change path, in batches under the ceiling, stopping at the first failure. Every model call and tool call is reported to a listener with its prompt and answer. Mail text reaches a model only through the shared wrapping. The read-only tool runner (which tools exist and the gate in front of them) and the reply drafter (the record a draft is kept in, and the facts check) are ports; the draft type is generic. |
| [`parts.mail_writer`](#partsmail_writer) | code / wiring | The write side of a mail provider behind the account's switches: moving, labelling, starring, marking read and saving a draft are allowed by default; sending and permanent deletion are off until the owner turns them on. A refused action never reaches the server, and the switches are read on every call. |
| [`parts.mailbox_assembly`](#partsmailbox_assembly) | code / wiring | The live mailbox an Email screen shows, from synced providers and caches: the folders of every account (with a suffix when there are several), the inbox newest first, one folder's messages, the app with its capabilities and the chat (the answer with the subjects it cites; a plain not-connected reply when no model is connected). Two routes end in it: mail already on this computer (one provider per chosen account, folder names the name table does not know resolved once with the names only, the owner's address inferred from Sent, the account's read switch decides whether the model is used at all) and a signed-in account (the review window synced into a cache; the account's read switch decides whether the model sees the mailbox). |
| [`parts.map_list`](#partsmap_list) | code / helper | Runs a function over a list with bounded concurrency, per-item failure, stop, budget and partial results. |
| [`parts.markdown_outline`](#partsmarkdown_outline) | code / wiring | The outline of a Markdown text as it is now: the headings with their numbers (the title left unnumbered), a heading renamed in place, the outline as editable text and that text applied back to the article (renames, moves, additions and removals of headings, with the section bodies carried along), and the selection grown to a heading or a section of the outline. |
| [`parts.memory_command`](#partsmemory_command) | code / wiring | The `/memory` command over ports: routes the words, asks the memory for what the request needs (confirm or reject a pending guess, forget a fact or the digests, history and events, the archive and its restore, the on/off switch, undo, consolidation proposals listed but not applied) and returns the text to show. The usage lines, the note that the audit log still holds a forgotten fact, and the proposal listing are worded here. |
| [`parts.memory_panel_actions`](#partsmemory_panel_actions) | code / helper | The sequencing behind a memory panel and a diagnostics section: the reads that load together (status, summary, history, archive, proposals, digests, writers), what each panel action calls and the line it says (confirm, reject, forget, undo, restore, export, consolidate, switch saving or mode), and the diagnostics reads. Reached through a port, so any store with these methods works. |
| [`parts.mode_flag`](#partsmode_flag) | code / helper | The readers of a mode-valued switch from one `mode` feature definition: the word a variable holds (unset or empty is the default; a word that is not one of the choices warns once on stderr and reads as the default), the value of an environment object, and whether the mode is `enabled`. An app's flag module is one line per switch. |
| [`parts.model_client`](#partsmodel_client) | code / wiring | Builds the model client for a chosen backend, and puts hedging and a spending cap around it. |
| [`parts.name_list`](#partsname_list) | code / helper | Finds an explicit list of lookup targets in a message with no model call, failing closed: lines that read as names (short, mostly capitalised once connector words are left out) after a numbered or bullet marker, the longest run of them, and only at the minimum length. The marker patterns, connector words and limits are the app's. |
| [`parts.network_containment`](#partsnetwork_containment) | code / wiring | A loopback proxy that lets through only allowlisted hosts, for programs that honour the proxy variables. |
| [`parts.node_fs`](#partsnode_fs) | code / wiring | A file backend over Node; files under private roots are owner-only. |
| [`parts.node_resolver`](#partsnode_resolver) | code / wiring | Resolves host names with the operating system's resolver. |
| [`parts.node_self_update`](#partsnode_self_update) | code / wiring | The Node side of self-update: a streamed download that refuses to write through anything already at the path and hashes exactly the bytes written, the hash of the file on disk, an atomic replace of the running binary (rename on Unix; on Windows rename aside to `.old` and roll back if the second rename fails), the throttle cache file, and the clean-up of leftovers from an earlier update. |
| [`parts.operation_batch`](#partsoperation_batch) | code / step | Several typed operations on a collection, previewed and then applied all or none against a revision, through the change log, with an all or none undo. |
| [`parts.own_connection`](#partsown_connection) | code / wiring | An app's own connection to a model and the web, kept apart from every other screen's settings: a provider and key (or a self-hosted proxy's address), an optional page-reading proxy, a search key and a repository token; cleaned on the way in, stored under the app's own key (a storage that fails is reported, never thrown), turned into the config keys the assistant reads, and the web proxy found from it or the build defaults. |
| [`parts.page_to_article`](#partspage_to_article) | code / wiring | The text of a fetched page or opened file made ready to edit: HTML turned into Markdown, line endings normalised, blank-line runs cut to one, trailing spaces dropped; the title is the first top-level heading, or the HTML title, or the first short line, or the address's host. |
| [`parts.panel_views`](#partspanel_views) | code / helper | The view models of the small full-screen panels: the memory panel (write-mode options, the saving button label, pending-fact notes, proposal and history rows with whether each can be undone, digest lines, which archived facts can be restored), the goals panel (visibility label, task summary, status badge, sibling label, loading or empty), search hits (role label, accessible name, no-results line) and the plan graph export (goal, time stamp, the viewer handshake); and what a panel still decided for itself: the 1-based number a list button passes, the memory lists with their defaults, how one search hit reads (plain text, who, when, accessible name, clipped snippet), what a submitted search does (blank clears, a failure is reported and passed on) and the labels of one goal thread row. |
| [`parts.parse_model_json`](#partsparse_model_json) | code / helper | Reads JSON from a model reply, recovering it from a code fence or surrounding prose. |
| [`parts.pending_resolution`](#partspending_resolution) | code / helper | The order and the decisions of resolving a staged action by id after the person's yes or no: a stored batch confirmation first; a decline discards the record, says what was not run and offers the next action of a chain; an approval applies it, replies with the receipt or the reading of a command's output, records it, continues the paused tool loop (a failed resume falls back to the plain reply), says what a finished chain changed and offers the next action. Also the batch confirmation: a decline lists only what was probed, an approval resolves the rest without probing again. |
| [`parts.pinned_fetch`](#partspinned_fetch) | code / wiring | A fetch for Node that connects only to the address that passed the check. |
| [`parts.plan_approval`](#partsplan_approval) | code / wiring | The decision on a plan that is staged for approval: approve, approve with edits, approve and trust its steps, or decline. A decision is resolved by the approval id (an id that is not the staged one, or a plan that is not awaiting approval, is stale and nothing is touched); no decision or an unknown one leaves the plan staged; edits are all checked before any is written (an unknown task or an empty description fails them all), cancels apply before rewordings, and only approve-with-edits applies them; a failing edit or activation leaves the plan awaiting approval with the record as stored. It moves the record through ports the app gives and says what happened; what to show for each outcome is the app's. |
| [`parts.plan_drafting`](#partsplan_drafting) | model / step | One drafting revision of a plan: the model sees the running draft (tasks with dependencies and risk, success criteria, rationale) and the user's message, with no tools, and answers JSON with a reply, tasks, success criteria, rationale, a ready-for-approval flag and optionally one question to ask before going on. The answer is read tolerantly and checked; tasks that are not valid are dropped, a flag that is not a boolean is false, a question that is malformed or fails the app's range check is dropped (and a question forces not ready). Anything that is not a usable draft gives null. One retry with a JSON-only reminder follows a reply that was prose or markup; a failed call is not retried. The prompt, schema and reminder are defaults the app can replace. |
| [`parts.plan_drafting_loop`](#partsplan_drafting_loop) | code / wiring | Plan mode's drafting loop over ports. Each message revises the running draft with one model call (a seed applies only to a fresh draft; a from-scratch draft can be grounded in real repo state); a draft that is ready is verified (a dependency-graph problem is reported and nothing is staged; a failed review gives no notes) and handed to the approval step; a question the model cannot settle is staged under `plan-ask-pending:<id>` and `plan-ask-session:<session>` and its answer, if it fits, becomes the next draft message (another session cannot answer it; a bad answer keeps it staged); a cancel phrase abandons a drafting or awaiting-approval plan, drops a staged question and leaves plan mode; a plan awaiting approval is not drafting input. A fresh seeded draft whose first call fails leaves plan mode and falls through to the ordinary pipeline. |
| [`parts.plan_pacing`](#partsplan_pacing) | code / wiring | Paces a durable plan across turns as the harness's pause hook: the run stops right after a MEDIUM or HIGH risk step resolves, before the next is picked; once the plan is approved as a whole that pause is off and a task-count ceiling bounds how many resolved tasks one turn chains. A pause with nothing left to run is dropped, so no finished run's checkpoint is left for the next turn to resume. |
| [`parts.plan_question`](#partsplan_question) | code / wiring | Questions about a plan answered from what it recorded: whether a message that only asks about the plan is routed to the recorded state (off, only while a step has failed, or always), whether a stuck plan (a failed step that was not skipped) is set aside for a message that does not continue it, the prompt text for each case (the recorded state with progress and failed reasons, a nudge to ask about the failed step, a note that the plan stopped), and the tasks a run should see (a failed step back to pending, its description carrying why it was rejected). Pure; reading the setting is the app's. |
| [`parts.plan_task_match`](#partsplan_task_match) | code / helper | What an app's plan service needs beyond the plan store: a plan that is active and executing from the start, and a run folded into a saved plan with the status block a turn result carries. The word lists are parameters. |
| [`parts.plan_viewer`](#partsplan_viewer) | code / helper | The plan viewer core: a plan or goal graph turned into the nodes and the web snapshot a surface draws, a layered layout and character-grid drawing of it, keyboard navigation over the boxes, scroll-follow and scroll hints, edge highlight and the detail text of one task. Pure and total; malformed plans are repaired, a plan too large to draw is reported, never thrown on. |
| [`parts.plans`](#partsplans) | code / wiring | Durable plans of a session, over a record type the app passes in (it must carry templateName, successCriteria, tasks, mode, executingOnPlan, planApprovalId and updatedAt; any other field is kept). The store keeps the record in memory with an optional mirror of JSON files and a text view, the mirror winning on load. The state machine is drafting, awaiting approval (a fresh approval id), active, done (every task complete) and abandoned; a run folds task statuses and notes into the record; one task can be cancelled (complete and flagged, so dependents run) or reworded; progress is a percent that ignores cancelled tasks, a position and the next pending task. |
| [`parts.procedure_library`](#partsprocedure_library) | code / helper | Reusable procedures (decomposition, tool workflow, verification plan, recovery sequence) as a bounded library: a validated entry shape with an evidence status, a stated condition for use, preconditions, checks, a required verification and a size cap (an entry over a limit or with an unknown key is rejected, never repaired); one bounded hint for planning that shows only description, status and condition and leaves the prompt byte for byte unchanged when nothing matches; then the lifecycle: drafts that are never loaded, promotion after enough independent sources, a per-class cap, a curator (ACCEPT, REPLACE, MERGE, SKIP, PRUNE) the app supplies, carry events as votes, retirement only while the judge is reliable, and a drift flag for idle items. |
| [`parts.process_plan_templates`](#partsprocess_plan_templates) | code / wiring | A process concept (ordered steps with dependencies, risk and success criteria) as the plan template a drafting call is seeded from. The concept is read by its fields, so any app's concept type fits. Each step's criteria are added to its text as "Done when", the concept's tools and strategy hint are dropped. |
| [`parts.proposal_batch`](#partsproposal_batch) | code / wiring | Accepting several proposed replacements in one go, from the end of the text to the start so an earlier one keeps its place; one that no longer fits is skipped and counted. The single accept is the app's. |
| [`parts.proposal_lifecycle`](#partsproposal_lifecycle) | code / helper | The life of a suggested change to an app's own settings: a suggestion read from model output (never trusted: anything malformed becomes a no-op that is rejected, and the fingerprint is recomputed), a cheap check before any model is spent (every reason that applies is reported: unknown or kernel surface, wrong value, no-op, already in force, pinned by an operator, unmet requirement, dismissed before, capability beyond the grant, too large, evidence that does not resolve, a cluster the model cannot help with, an unknown reference, a task-specific id in the prose), an admission gate that decides whether the candidate beat the incumbent on runs the proposer never saw (a paired gain beyond a deadband, a step up the Ladder, no partition worse, a rise in cost paid for by a gain, a layer turned on must have fired; the label is screen or certificate), the evidence record shown line by line with absent fields shown as missing, and an append-only archive of outcomes with lineage and a best score that only rises, pruned by age and count. The surfaces, kernel list, layer facts and the runs are the app's. |
| [`parts.provider_setup`](#partsprovider_setup) | code / wiring | Provider and API-key setup: clean a pasted key, check its shape offline (empty, spaces, another provider's key, too short), ask the provider whether it is accepted, and decide whether the app has the credentials its backend needs or must ask a visitor for a key. |
| [`parts.proxy_web_tools`](#partsproxy_web_tools) | code / helper | Web search and page fetching through a proxy, for a place that cannot do either itself (a browser tab). A search result carries a signed tag that is kept by address; a later fetch of that exact address presents it. An address the model did not get from a search is granted only when the person typed it, otherwise the fetch is refused. The address guard gets a fixed non-routable answer in place of DNS: the proxy makes the real check. |
| [`parts.quoted_records`](#partsquoted_records) | code / wiring | Records that quote the text (a claim: the sentence it is about, and where it was) and the links between records, following an edit of the text without a model. A record whose quote is gone and that a person did not confirm goes with its sentence, and so do the links that end at it; the others find their quote again nearest where it was (unchanged when it is nowhere). A proposed link between two sections goes when either section changed, because its reason was written about the text as it was; confirmed or drawn links stay. |
| [`parts.record_fields`](#partsrecord_fields) | code / wiring | Checking a stored record against a field schema written as data: text, number, whole number with limits, true or false, one of a list of words, one fixed word, a list, a map, a nested record, optional fields, defaults and what to do with a field the schema does not name (leave it out, keep it or refuse it). It names the first problem with the path of the field and the words zod's English messages use, so a record that a zod schema used to check is refused with the same reason. It fits the schema of the versioned format part. |
| [`parts.record_list_ops`](#partsrecord_list_ops) | code / wiring | Edits of a record's keyed lists, generic over the app's types: change one item by id; edit an item with one required and one optional text field (an empty required one is refused, an empty optional one is dropped); remove an item and every reference to it; confirm a claim; add and remove a support link with the claim's status following (none, attached); and drop the sources a run added with the links to them, resetting a claim left with no backing. |
| [`parts.record_rules`](#partsrecord_rules) | code / wiring | The rules that keep a person's work safe when a model proposes changes to the records around a text: a confirmed or hand-drawn link is removed or changed only by the person, only the person confirms, a model may flag a section for review but never clear the flag, and a reference to a record that does not exist is reported and never silently deleted. Each returns a new value or a refusal with a reason. |
| [`parts.record_store`](#partsrecord_store) | code / wiring | Record stores for batch judgement: in memory, or over a memory adapter. |
| [`parts.reminder_tools`](#partsreminder_tools) | code / helper | The two reminder tools a model can call, `create_reminder` and `list_reminders`, and running them over a reminder store. |
| [`parts.reply_audit`](#partsreply_audit) | code / step | Checks a finished reply against what the system recorded: it claims only recorded work, does not promise work not done, states no outside facts it did not read, matches the command output it quotes, does not deny recorded work, does not think aloud, and answers the message. Two model calls at once and a third on a disagreement, a category stands on two votes, and a failed check never flags a reply. Words the user notice and the one automatic retry. It refuses to run without the record of applied actions. The action-record format (the block the system appends to a stored reply, and its removal from model text) comes with it. |
| [`parts.reply_audit_stage`](#partsreply_audit_stage) | code / step | The reply-audit-and-retry step of a turn, over ports. It audits the delivered reply, appends the audit notice to the result, and when the finding earns it runs one automatic correction turn under a bounded retry budget: a first reply may be corrected for any finding, the reply to a correction only when it is itself an announcement or a non-answer, nothing once the budget is used. A model that wrote a forged action record into a turn that recorded no action counts as claiming unrecorded work. The flagged turn and its audit are billed before the retry runs. A correction that throws or comes back unfinished never replaces the delivered reply: the notice is added and the flagged reply stands. It answers retried, kept or continue. |
| [`parts.reply_grounding`](#partsreply_grounding) | code / step | Compares a finished reply with the raw text the tools returned: one bounded model call, never a harness layer. It recomputes any arithmetic itself instead of trusting a figure a source states about itself, treats the tool text as untrusted data, and answers grounded or ungrounded (with one sentence on the discrepancy). With nothing to compare (no raw tool text, an empty reply) or a failed or unreadable call it answers not checked, never a guessed grounded: a check that could not run must not upgrade a reply to verified. |
| [`parts.repo_search_record`](#partsrepo_search_record) | code / wiring | Recording what a repository search found for one claim: no result or a problem (noted on the claim, entry could not check or no source found, with "Not about this repository" for a claim that is not about code), or a verdict with the lines it rests on (three lines before and two after, cut to a limit) kept as code sources attached to the claim as proposed, and the claim settled with the verdict. Over ports: the app stores the sources and the claim. |
| [`parts.repo_search_verify`](#partsrepo_search_verify) | code / wiring | Verifying claims against an attached repository, over ports: the index is built once per reader and dropped when it failed or was only partly readable (a repository with more than 5 files and 5% unreadable is refused, with the reason), the claims go in batches, a stop is honoured between batches, progress is reported before each batch, a batch whose search throws marks its claims could not check with the reason, and each result is recorded. |
| [`parts.repo_source`](#partsrepo_source) | code / wiring | Reading a folder of files or a GitHub repository as a source of passages: a folder reader over a file listing or a file backend (dependency and build folders skipped, a file limit), a GitHub reader over the public API, several readers combined, addresses of a file in a folder, matching file names to what the person typed, and a searchable index of the files (a pattern search with line numbers and a read of lines) with bounded answers. |
| [`parts.repo_verify`](#partsrepo_verify) | code / wiring | Checking a batch of claims against a repository with a model that can look things up: it searches, reads lines and lists folders, and answers each claim with a verdict and the file lines and exact words that decide it. The loop runs the lookups, refuses answers whose quoted words are not in the named file (the model is never trusted on a quote), and sends unsettled or unsourced claims back once in the same conversation. A backend without tool definitions is served through text tool calls. |
| [`parts.report_file`](#partsreport_file) | code / step | One report file written from kept judgement records: grouped by a field of the record or of the elements of a list in it, each line with its source path, and a count of the items with no current record. Written by the app, never by a model, through a temp file and a rename. |
| [`parts.resend_transport`](#partsresend_transport) | code / helper | Delivers one message through the Resend HTTP API: a single authenticated POST in Node or the browser. A network failure or a non-success answer becomes the app's delivery error (the first 300 characters of the answer as detail); a success returns the provider's id. The key and sender come from the app's settings, never from the model. |
| [`parts.resolve_flow`](#partsresolve_flow) | code / wiring | Resolving the issues of a text one category at a time: the wanted categories in a fixed order, a stop honoured between categories (the ones already worked on keep what they did), the acceptance of prepared suggestions last when asked, and the wording each action reports (suggested changes added and where to accept them, accepted and no longer fitting, checked of total, dismissed or confirmed). |
| [`parts.responsive_layout`](#partsresponsive_layout) | code / helper | Which layout a width gets (phone, tablet, desktop) from breakpoints the app can set, the same from a media-query test, the width of a resizable side column kept within its limits and the room there is, and whether a reader sits beside the list, below it or replaces it. |
| [`parts.sample_mode`](#partssample_mode) | code / wiring | Sample mode: the app runs on invented data with no network and no model. A model client that refuses every call with the app's sample message, the answer a chat message gets, whether a backend name is the sample's, and the choice between sample, live and unavailable data. |
| [`parts.sample_plan`](#partssample_plan) | code / wiring | A nine-task plan with every task status (complete, running, pending, waiting for a person, blocked, failed, cancelled), as plain data, for demos and the plan viewer's tests. The viewer snapshot is made from it by the app. |
| [`parts.scripted_client`](#partsscripted_client) | code / helper | A deterministic model client for tests and demos, with no network, key or model: structured calls are answered by an intercept the app gives, then by the first side call whose marker the system prompt contains (an inert default), else by the next scripted response in order; running out throws; plain chat streams fixed chunks. |
| [`parts.scripted_search_fixture`](#partsscripted_search_fixture) | code / helper | Scripted-client fixtures for a batch of list items: the request message (one item per line), the ordered model script (one web_search call per scripted yield, then the final answer unless the last three yields were dead ends), and a stateful search mock that plays the yields back in the same order (an empty result for a dead end). Generic over the item; the items are the app's data. |
| [`parts.search_panel_state`](#partssearch_panel_state) | code / helper | The state of a search panel as a reducer: the typed query, the hits of the last search (none until one ran), whether a search is running and which hit is expanded. A blank query clears the results instead of searching; a failed search keeps the old results. Generic over the hit type. |
| [`parts.section_changes`](#partssection_changes) | code / wiring | What a change did to a text, read by comparing the text before and after: sections added, removed, renamed or moved, the sections whose wording changed and what was done to each (written, cleared, rewritten, added to, shortened, reworded), said in a sentence without asking a model. Also the stretch of text that differs and the passage worth lighting after a job (not when it is most of the text). |
| [`parts.self_update`](#partsself_update) | code / wiring | Self-update of a standalone binary over ports. Finds the latest release (the product manifest first, a tag-filtered release list as fallback, ETag-cached), compares versions, downloads, verifies the hash and replaces the binary, and runs the passive check that is throttled by a cache. Every URL must be https and a redirect must not end on http; the binary is checked against the manifest's hash (a different origin), the sidecar file is a cross-check, the file is hashed again from disk before install, no checksum means no install, and a failed run removes the temporary file and leaves the old binary. |
| [`parts.session_clear_sequence`](#partssession_clear_sequence) | code / wiring | What a session's turns have read (the tool and target, oldest first, the newest entry not repeated, only the newest ones kept, in memory only) for the check of a later reply, and the order in which a conversation ends: forget what it read, write its digest (the digest conversation closes even when that fails), one last awaited review, reset of the review trigger, deletion of the conversation, then a consolidation of what it left behind that is not awaited and whose failure is swallowed. Each switch is read when its step is reached. |
| [`parts.session_commands`](#partssession_commands) | code / step | The session-level commands behind /memory and /plan. A selector is read as a 1-based number (or a category name) and the store is called with a 0-based index; each outcome has its sentence (usage, not found, restored, dismissed). Confirm and reject take a number or a category; forget and archive-forget take a number. A plan sketch is spend-checked before its model call and its usage is recorded, but it classifies, stages and executes nothing. The plan graph view reads the goal graph when it has threads, else the plan, else nothing, and never throws. |
| [`parts.session_formatters`](#partssession_formatters) | code / helper | Session text for a chat surface: the status block, the memory views (facts with their chips, pending confirmation grouped by category, history, archive, status and its doctor checks, what was put in the prompt), search results, goal threads, the undo listing, a transcript as markdown, export file names and the cost summary. |
| [`parts.session_handlers`](#partssession_handlers) | code / wiring | The session-state port and the commands that read it, as view data. A surface keeps one record of what the last turn left behind (trace, sources, answer claim, plan status, a plan waiting for approval, usage, tool steps, why there is no trace); recording a finished turn, starting one, clearing, staging and deciding a plan, and the commands /why, /layers, /sources, /steps, /plan (show, sketch, graph, approve, trust, edit, decline), /clear, /undo, /undo-action, /checkpoint, /status, /export, /cost, /memory, /search, /goals and /doctor are decided here. A handler returns the text to show or a typed request (write this file, ask this question, open the pane); the surface keeps reading a line, asking, writing files and drawing. |
| [`parts.session_spend_limit`](#partssession_spend_limit) | code / helper | A per-session limit on cost and turns, checked before a turn starts. |
| [`parts.session_store`](#partssession_store) | code / wiring | The bookkeeping of a conversation besides its model calls, kept in the memory store under keys by session id (Aielia's layout): the transcript (every message also gets its search entry; a steering note the person sent mid-turn is held and written just before the next assistant message; a message the app names, such as an automatic retry nudge, is not stored; a refused request is written as a settled pair), a fold before a turn (the older messages are told to a flush first; a failing flush never blocks), the rules the person set for the rest of the session (record, lift by position, apply the classifier's judgement), notices already shown (once per session, kept across a restart; a content-free generic notice is held back once any was shown), the session spend against a ceiling (always recorded, serialised so two writers do not drop each other's cost, checked only when a ceiling is set), plan drafting as the exclusive mode of a session or thread, the last-exchange undo, and the leftovers of a run that died (the checkpoint, how many resumes failed, whether any session is still worth resuming). Ending a conversation is two halves around the app's own records. |
| [`parts.setting_rules`](#partssetting_rules) | code / helper | The cross-field rules of a settings table as data, and the reader of a mode word with a warning: a rule says when these settings have these values these checks apply, a check says which settings must be set (optionally only when a setting has a value) and the message to give, with the value of a named setting put in; checks run in order and the first message wins. A raw value that is not one of a mode's words is reported by name before the app's own resolved word is used. |
| [`parts.setting_table_rows`](#partssetting_table_rows) | code / helper | A design's settings and layers as typed tables: each setting from the data (type, default, choices, the variable on each surface, secret, help, read-only message) joined with the app's hook functions, which must agree with the hooks the data declares; each layer row as a typed layer setting; and the on/off flag surface of each layer an advisor may name (floor layers and flagless layers skipped). |
| [`parts.settings_env_view`](#partssettings_env_view) | code / helper | The views of an app's one settings table that its surfaces need: which keys are secret, which variable pins each key on the command line and in a build, the environment of one surface read into config overrides (only for variables that are set, so an absent one never shadows a saved value), the keys with a fixed set of words, the plain-words help and the check for a bad positive number. A new setting is one entry in the table. |
| [`parts.settings_form`](#partssettings_form) | code / helper | The state of a settings form as a reducer (the edited copy, the message above Save, whether a save is running, the folder just picked), how a number field reads its text, the Save button label, the sequencing of a Save click (prepare the patch, show the message or send it while saving), and the layer groups as rows (on, pinned, needs, cost, what else a layer controls). |
| [`parts.settings_save`](#partssettings_save) | code / helper | A Save click on a chat screen over ports: while a turn runs the patch waits, merged with earlier ones; otherwise it is stored, read back, resolved against what the build pins, shown, checked for a saved limit that cannot be used (shown as a problem, no assistant), and the assistant is rebuilt on it. And what the screen does when the desktop host allows less than the settings ask for: the shell setting is switched off so it is not asked again. |
| [`parts.settings_store`](#partssettings_store) | code / wiring | Small saved values by key; the in-memory store. |
| [`parts.settings_table`](#partssettings_table) | code / wiring | An app's settings as one table: precedence, environment variables, parsing, checks and a listing with secrets masked. |
| [`parts.settings_view`](#partssettings_view) | code / helper | The settings screen's view model: the connection options and how they read, whether a field is pinned by the environment, the patch a save sends (only what changed), a layer choice stored only when it differs from the default, the usage table, the health rows and the on/off state of a group of layers. |
| [`parts.shell_command`](#partsshell_command) | code / wiring | Runs an already approved shell command with a reduced environment, a time limit and limited network. |
| [`parts.shell_output_reply`](#partsshell_output_reply) | code / helper | A command's output as the reply and the transcript carry it: the output is injection-checked as untrusted external content; a request-looking command under a deny-all network allowlist gets the containment note; the boundary tags go into the saved transcript only; and, unless a paused tool loop continues, one synthesis call answers from the output, falling back to the raw output when it fails, is blank or leaks a tool call. Also the conversation history that call sees (the message being answered dropped, the last 20 turns). |
| [`parts.source_intake`](#partssource_intake) | code / wiring | Bringing a source's text in: deciding whether a source can be read, reading its address, making the text readable and cutting it, and saying why when it cannot; then applying the text: the first text becomes the passage, the same text keeps it current, a different text is held aside (the stored passage and every check stay) while the caller judges what it touches, and the writer can accept the held text. |
| [`parts.source_passages`](#partssource_passages) | code / wiring | Stored source passages: a passage as read with its address, date and a change fingerprint (white space does not count), the lines of a file a source keeps, a repository file link, reading a source again (current, changed, unreachable) without moving a stored passage until accepted, and the sources as text for a model with every outside passage wrapped as untrusted. |
| [`parts.source_upkeep`](#partssource_upkeep) | code / wiring | Looking after a text's sources over ports: opening a page or a file as a new text, keeping only some lines of a source (a dropped file can be narrowed, not widened), reading the web sources again (at most 30, one after another) or the files of a folder, and looking for pages that might back a claim (a web search on the claim's own words, pages already stored left out). |
| [`parts.source_weighing`](#partssource_weighing) | code / helper | Which tool results of a turn count as sources and how each is quoted (a rule per group of tools: the key, a bounded excerpt), and the once-per-turn weighing of those sources against the finished answer: the judgment is recorded in the stores that carry it and an answer that did not weigh the sources comes back as the note to answer again with. |
| [`parts.startup_checks`](#partsstartup_checks) | code / wiring | The checks a terminal app makes before it starts anything: a configuration problem is turned into one message with advice on where to fix it, and a required terminal that is not there is refused with the way out; the first problem found is returned (configuration first). Also a prompt that opens on first use and is closed once, shared by the first-run questions. |
| [`parts.steering_notes`](#partssteering_notes) | code / wiring | The notes a run leaves for its proposer: a hint looked up by a strategy's name (with a fallback), and a revision note for a reviewer's verdict only when it is worth a second answer (the top severity always, the middle one only from one lens). The table, the prefix and the sentences are the app's. |
| [`parts.store_capture_port`](#partsstore_capture_port) | code / wiring | The capture port backed by a record store: each text's comments and corrections live in its own record, the active text and held changes in the settings; loading gathers every record; saving writes only the texts the message changed, each in its own turn. |
| [`parts.streaming_json`](#partsstreaming_json) | code / wiring | Reading a JSON object while it is still being written: the text of a string value as far as it has arrived, escapes decoded and an escape cut in half left out, nothing until the value's opening quote is written. Used to show a draft as a model types it. |
| [`parts.style_profile`](#partsstyle_profile) | code / step | How the owner writes, drawn from a capped sample of their own sent mail, separately for a colleague, a customer and a stranger: one model call describes the sample, fills only empty fields, and the profile is visible, editable and labelled as an observation when given to a model. Mail reaches the model only through the privacy gate. |
| [`parts.task_list`](#partstask_list) | code / wiring | A flat task-spec list as the harness's tasks: a task's own risk level, else the fallback (one level, or a function of the description); status defaults to PENDING, and a resumed plan's completed tasks stay in so their dependents are not blocked. |
| [`parts.terminal_turn`](#partsterminal_turn) | code / helper | The two small sequences a full-screen terminal runs around a typed chat line, over ports: echo the line into the log as a turn of its own (blank margins on both sides, the turn begun), and read the status line again after the work, with the plan graph too when it is open and has nodes. |
| [`parts.terminal_view`](#partsterminal_view) | code / helper | The state a terminal screen subscribes to: a log of committed lines with the transient progress and streamed-reply regions (classified by the prefixes the app's writers use), a pending prompt the screen answers, a turn-activity tracker that keeps the liveness indicator honest, and the full-screen plan pane's open, close and throttled update. |
| [`parts.text_anchor`](#partstext_anchor) | code / wiring | Finding a quoted passage again in text that changes: the occurrence nearest where it was, a match that allows white space to differ, a choice between equal passages by the words around them, and a result that says not found instead of failing. Also the sentence or selection under a cursor. |
| [`parts.text_comments`](#partstext_comments) | code / wiring | Comments on text: the person highlights a phrase or clicks in a sentence and types. The comment keeps the quoted text; when the text changes it is found again by that quote, and when the text is gone the comment is kept and marked outdated, never dropped. The comment record is the app's: the part is told how to build one. |
| [`parts.text_decorations`](#partstext_decorations) | code / wiring | What a page shows inside a text, as pieces of the text with what applies to each: the tint of the sentence that holds an item (one tint, in the worse tone, when two items share a sentence; an item whose quote no longer stands at its place is not marked), and the pieces where tints, open comments, pending suggestions and sections needing review overlap, each carrying everything that applies. A line for what is at the cursor. Rendering stays in the app. |
| [`parts.text_edit_buffer`](#partstext_edit_buffer) | code / helper | How a draft is laid out for a fixed-width text box and how the cursor moves in it: character wrapping into rows, offset to row and column and back, Home and End of the logical line, and the scroll window that keeps the cursor row in view. |
| [`parts.text_folder`](#partstext_folder) | code / wiring | The portable folder form of a text and the data about it as a map from path to text: the text, a metadata file, one file per stored source passage and numbered version files. Loading succeeds completely or refuses with a message naming what could not be read. |
| [`parts.text_revisions`](#partstext_revisions) | code / wiring | How one piece of a text (a sentence, a paragraph or a section) read in each saved version. The piece is the unit the selection is; in an older version it is the unit of the same kind that shares the most words with it, so a reworded sentence is still found, and when nothing shares enough the piece was not in that version. |
| [`parts.text_sections`](#partstext_sections) | code / wiring | Sections of a text from its headings. When the text changes, a section keeps its id when its heading is unchanged, or when it is the one heading renamed in an otherwise unchanged outline; anything less certain gets a new id, and a section that matches nothing is reported as removed, never dropped silently. A kept section keeps its purpose and review; parents are the nearest earlier heading with a lower level; the title of a text is its first top-level heading. The section that holds a position, and marking material as used in it, are here too. |
| [`parts.text_selection`](#partstext_selection) | code / wiring | Growing a selection by units of writing (a sentence, the paragraph, the section a heading holds, the whole article) and the unit a selection already is; and when to save a version while the person types: a sentence was finished, a heading line was completed, or the person began changing a different sentence. What a heading is comes in as a parser (default: Markdown headings outside fenced code). |
| [`parts.text_source_attach`](#partstext_source_attach) | code / wiring | Attaching a source to the text under the cursor: to the claims whose text overlaps it, or to a new claim made for it in the section it lies in; the links are hand-drawn, a drawn link replaces a proposal, and a claim with no source is marked as having one. |
| [`parts.text_store`](#partstext_store) | code / wiring | A store of text records that each hold a bundle (the text plus the data about it) over a port: an in-memory store, a store on a key-value memory adapter with an index, one record per id and settings (a damaged record is refused with a reason), the next free numbered id, a web-address check, clipped labels, writes that wait their turn per record, three-way adding of new items by id, partial record updates that skip a write that changes nothing, and helpers to rewrite one heading line, append a block to a note and build a web search query and its usable results. |
| [`parts.text_tool_calls`](#partstext_tool_calls) | code / wiring | Tool use for a model backend that cannot take tool definitions itself: the tools are described in the system text, the conversation so far is written out as one prompt, and a reply that asks for lookups (a JSON object, or the XML call form some models write instead) is turned back into the tool calls an API backend returns, so the caller's own loop runs them as for any backend. |
| [`parts.text_update_flow`](#partstext_update_flow) | code / wiring | What happens after a writer's text changed, as a flow over ports: one line per changed section (heading, how it read before or that it is new, how it reads now) for the model that judges the effect of the edit, and the pass that extracts claims, checks each added or matched claim that needs it and then checks the whole text for consistency. A failed extraction leaves the metadata as it was and skips the consistency check. |
| [`parts.text_update_order`](#partstext_update_order) | code / wiring | The order of what happens when a writer's text changed, over ports: reconcile the sections, refresh the structure (title, suggestions, comments, links gone stale), follow the claims to their sentences (a claim whose sentence is gone is dropped only when no extraction follows), keep a checkpoint of a large rewrite and save; then, unless analysis is off or no section changed, extract and check, resolve what the edit means for the other sections, and save again. |
| [`parts.tool_args`](#partstool_args) | code / helper | Reads a string argument of a model's tool call. |
| [`parts.tool_control_plane`](#partstool_control_plane) | code / helper | Keeps one turn's tool outcomes and resolves a live control state from them, so the tool gate refuses a retry loop: eight counted failures deny, the ninth call is refused. A call that found nothing is free twice, then counts. |
| [`parts.tool_effect_classes`](#partstool_effect_classes) | code / helper | The harness's view of an app's tools: each tool's effect class read from the one tool table, for the derivation of which tools are consequential. A tool missing from the table counts as consequential. |
| [`parts.tool_gate`](#partstool_gate) | code / wiring | Decides whether a tool call may go ahead, from the declared effect of the tool and the state around the call. |
| [`parts.tool_gate_client`](#partstool_gate_client) | code / helper | The tool server's side of the tool-proposal gate: asks the parent process over one persistent connection whether a read-only call may run, reports what it returned, and asks the parent to run a network tool itself. Fails open: no port, a connection error, an unparseable answer or silence past the timeout allow the call. |
| [`parts.tool_loop`](#partstool_loop) | code / step | The generic half of a tool-using turn: ask the model, gate each proposed call, run it, record the outcome, feed it back, and stop with a final answer, a pause for approval or an escalation. Nudges once on an empty reply, never shows leaked tool-call syntax, streams the final answer, and makes one tool-less summary call when the steps run out. |
| [`parts.tool_registry`](#partstool_registry) | code / helper | A table of tool handlers by name: find the handler, run it, and report an unknown name as `Unknown tool: <name>`. One handler may serve several names and is told which was called. |
| [`parts.tool_server_handlers`](#partstool_server_handlers) | code / helper | The bodies of a stdio tool server's tools over ports: read a file, list a directory, stage a write, shell command or email for approval (never apply; an email still carrying a marked gap or an unverified mark is refused), fetch a page and search the web (the parent's finished answer when it gives one, else the host's fetch with the page reported raw and returned tagged as untrusted), recall memory through the parent, and create and list reminders with the fact-versus-to-do guard. |
| [`parts.tool_server_reminders`](#partstool_server_reminders) | code / helper | Reminders in one file that a tool server and its parent process both read and write, in the entry shape of the runtime's file memory adapter; creates are serialized and the write is the host's atomic one. |
| [`parts.tool_server_skeleton`](#partstool_server_skeleton) | code / helper | The shape every read-only tool of a stdio tool server shares: ask the gate, refuse on a deny, run, report the outcome, and report and return an error on a throw; the MCP result shape; and the eval harness's injected failures. |
| [`parts.tool_server_staging`](#partstool_server_staging) | code / helper | Stages a proposal from a tool server in its own process as a pending-action file in Chat's record shape, for the parent to approve or decline. It never applies the action. Proposals of one process are chained so none is dropped; staging is serialized. |
| [`parts.tool_server_support`](#partstool_server_support) | code / helper | Small checks a stdio tool server runs in its own process: whether a recipient looks like an address, a feature switch read from the environment variables a parent hands down (first set wins; `1`, `true`, `on`, `yes` are on, any other value is off). Plain functions with no imports, so the tool-server entry stays light. |
| [`parts.tool_staging`](#partstool_staging) | code / step | Finds the calls of a model reply that must be staged for approval instead of run: a table of staging tools in lookup order (the first one proposed wins and the rest of the reply is not run), refusals before staging, rejections the model can correct, and adoption of a call a backend already staged. |
| [`parts.tool_step_summaries`](#partstool_step_summaries) | code / helper | One readable line per tool call from a table the app supplies (tool name to summariser), the same on every surface and backend; a tool not in the table reads `Calling <tool>`. A second table says how a line reads once the turn is over. Also strips a tool-server prefix from a qualified tool name. |
| [`parts.tool_step_wiring`](#partstool_step_wiring) | code / helper | What a tool step reports while it runs: the step line before a call and a second line when the gate refused it, a trace and debug-log entry per call (the result cut at a limit), the call kept as a source, the outcome folded into the turn's live state; and the chat options for a backend that runs its own tool loop (its steps shown live, the gate before each read-only call, the calls answered on this side, each result reported back, a missing file a negative outcome rather than a fault). |
| [`parts.tool_yield`](#partstool_yield) | code / helper | Whether one web tool result was productive or a dead end, with no model call: the empty-search literal is always a dead end, anything else is productive (an app may pass a check of its own). |
| [`parts.transcript_index`](#partstranscript_index) | code / wiring | A conversation that can be searched, and a summary of its older part. Every message added to `transcript:<session>` is also written as its own record `transcript-msg:<session>:<n>` (n from a persisted per-session counter, so a fold that shortens the transcript never makes a new index collide with an old one); a failed index write is reported and never loses the message. Search scores every key of the store once and keeps the message entries, across all sessions, so a small number of results is cut after the ranking. A backfill indexes conversations kept before the index existed, once per store. The summariser is the port a fold calls (`older messages -> text or null`) with one model-written implementation: one bounded call that is given the older messages as JSON (each long message shortened in the middle), keeps what a later question could depend on, and answers null on any failure so the fold cuts each message to a preview instead. |
| [`parts.turn_context`](#partsturn_context) | code / wiring | Blocks of context added to the system prompt of one turn: a note that says what the text is and how to treat it (data, not instructions), then the text; nothing when there is no text. A long text is cut with a line saying the rest is not shown, and a list is written as bullet lines. Records are written as an indented outline within a budget, top levels first, marked as outside content. An app's context sources for a turn are joined into one. |
| [`parts.turn_delivery`](#partsturn_delivery) | code / wiring | What happens to a finished turn result with the reply audit and its correction wired over the call: the sources it read join the session record, a forged action record is removed, the reply is logged, the audit may correct it once under a bounded budget (the correction runs under the same options marked as a correction, with a marker on the stream, and never replaces the reply unless it finished or paused for the person), next steps are proposed and folded into the usage, the spend is recorded, the post-turn hook runs unless the call resumed something by id, and the turn is closed in the trace. Also the best-effort bigger picture the next-step proposers get (earlier conversation, steps this turn, every goal thread). |
| [`parts.turn_driver`](#partsturn_driver) | code / wiring | The turn loop of a line-based surface, over ports. `createTurnDriver` runs one turn (begin, call the assistant, branch on the status): a staged action and a message-level approval through one approval prompt with "don't ask again", a whole-plan approval (approve, edit, trust, decide later, decline), the typed clarification questions (loop until submit, then resume by id), the recording of a finished turn and the reply shown streamed or whole. `createLineDispatcher` is the line side: the quit word, a bare 1/2/3 that runs a next-step option, the command lookup, the busy flag, the steering backstop and the queued-message notice. |
| [`parts.turn_entry`](#partsturn_entry) | code / wiring | The start of a chat turn in its fixed order: reset, trace, the bookkeeping of a new message, the log lines, then the spend ceiling check; a turn that only continues one that already passed (a resume by id, the correction of a delivered reply) is not checked again, and a turn over the ceiling is a result of the app with its reason and no model call made. Also the stop signal of a fresh turn (a resume by id is not stopped by the call's signal), the options of the one automatic correction (every resume id cleared) and which results of a correction may replace the reply (finished, or paused for a person). |
| [`parts.turn_entry_stages`](#partsturn_entry_stages) | code / wiring | The stage functions of a turn that decide before anything is read or drafted: the goal scope (only for a call that carries a steering channel), the resume of a staged action (the goal thread is finished once an approved action ended ok), of a staged clarification (one raised while drafting a plan, or an ordinary one whose validated answer may become the turn's message) and of a staged plan approval (a result, or a fall-through to the ordinary turn), plan drafting taking the turn while it is the session's exclusive mode, and the automatic entry into it for a plan-shaped message when the rollout switch is on and no plan is active. |
| [`parts.turn_explain`](#partsturn_explain) | code / helper | What a user is told about a finished turn: /why (confidence, whether the reply was checked against what was read, the layers that fired in order, memory in the prompt), /layers (all 11), /sources, /steps and /plan, plus the plain-language names of the harness's nodes and layers. One function of the turn's data, so every surface reads the same. |
| [`parts.turn_facts`](#partsturn_facts) | code / helper | The facts one turn gives: the classifier's stated facts when the model-inferred switch is on (each stamped with the turn's time and origin). The harness bridge and the memory writer call the same function, so both see the identical list. |
| [`parts.turn_guard`](#partsturn_guard) | code / wiring | What surrounds one turn, whatever the turn does inside. Before the turn: the spend ceiling is asked, except for a turn that only continues one that already passed (a resume after an approval, a correction of a reply already given), and a refusal is a result with its reason, no model call made. Around the turn: a stop that ends it at once (the work is raced against the signal, a stopped turn's later model calls are refused by a gate that stays armed until its work ends, and the next turn waits for that work for a grace period before arming the gate again). After the turn: a bounded correction retry (a budget of tries, which findings earn one, and an attempt that may not replace what was already delivered: a throw or an unfinished result is reported and swallowed). Also adds up the usage of every call of a turn. Before the turn runs, the gate on a message: an unknown or high risk, or a request for several reminders at once, waits for a person; "don't ask again" covers only that exact message at that risk and is kept in memory only; an unclear request is asked about first (one bounded model call that fails open). |
| [`parts.turn_interpretation`](#partsturn_interpretation) | code / wiring | How a turn reads its message and picks its tasks. Reading: the classification is made once (an audit retry inherits it), a medium-risk reminder request stores a record at once only when no tool loop will offer the reminder tool, a consequential request that names no specific action gets a question before anything is staged (the message-level gate is always checked, the tool-loop case only when the guard is on, never for an unknown risk or an explicit go-ahead), then the approval wait, else go on. Tasks: the message as one task, the decomposition when it is on, the active plan's steps (a question about the plan keeps the plan but runs one task; an abandon request drops it). Nothing is written to the transcript or traced here. |
| [`parts.turn_ports`](#partsturn_ports) | code / wiring | The three ports a turn's stages talk to, and the stage logic that needs only them. PlanPort (load, save, create a draft, abandon), GoalPort (load, empty, save) and SessionPort (append a message, plan-mode state, the rules the user stated for the session). Four helpers: choose the active goal thread and save the tree only when the choice switched; apply the rules a message lifts and states (lifted first so a rule restated in the same message survives; only the lasting ones are kept, all when the classifier did not say which) and return the rules in force; route a message to plan drafting while drafting is the exclusive mode; enter plan drafting on a plan-shaped message when plan mode is on and no plan is active. A helper returns the turn's result, or nothing when the ordinary pipeline carries on. |
| [`parts.turn_prepare_stage`](#partsturn_prepare_stage) | code / wiring | What a turn gathers before the prompt is built, in a fixed order (the chat-held state of a writing app, the transcript, the facts, the reminders, the recall pointer, whether memory is off), then the system prompt from those blocks by the app's own composition. Also the stage that follows classification: the opt-in layers for the message (handed on first), the rules the user stated or lifted told to the model (this message's included), a message that only asks about the plan answered from its recorded state with the plan kept out of the run, and a stuck plan set aside unless the message carries it on (a plan question takes precedence). |
| [`parts.turn_presentation`](#partsturn_presentation) | code / step | What every surface shows for a finished turn, decided once: a reply with its hints (sources, plan completion, notices, next steps) as data, an approval card for a staged action with its labels or for the message-level gate, a clarification (an escalation when it has no questions or id), a plan approval (an escalation when its id is missing), an escalation or a cancel, each with the reason there is no harness trace. |
| [`parts.turn_result_assembly`](#partsturn_result_assembly) | code / wiring | The result of a turn that ends ok, assembled in one fixed order for each way it can end. A trivial turn writes the exchange, checks its facts and returns an empty but present trace, so the Why view still renders. A plan-pacing pause saves the plan's statuses first, lands the run's evidence on the goal thread, keeps the model's answer in the reply with the pacing question after it, and grounds the answer without the note. A finished run adds the stop note of a plan that stopped on a rejected step (unless the reply already says the task was not accomplished) and the unresolved-constraint note, writes the exchange, saves the plan only on this path so an aborted turn leaves it as it was, and grounds the full reply. An escalation records only the user message and shows the supervisor's question with its choices. The run's checkpoint or result is reduced to a view by the app; the stores, wording and claim shape are the app's ports. |
| [`parts.turn_results`](#partsturn_results) | code / wiring | The steps every result of a turn shares, in their fixed order. The user message and the reply are written to the transcript, the session is told the reply is ready, then the message's facts are checked and the contradiction notice is built from what that found, so no path that returns a result can drop the signal. A plan's progress is saved and traced only when the turn ends or pauses. A plan-pacing pause keeps the reply already shown and adds the question of whether to go on. An escalation shows the supervisor's question with its choices, else the missing information, else the reason. A run's task evidence lands on the goal thread looked up by id (next steps proposed once, when the sync carries the thread to done; a failed proposal means none); the approval-pause entries never fail the turn. |
| [`parts.turn_sequencer`](#partsturn_sequencer) | code / wiring | The order of one turn as data: a list of stages that run in order, each a function of the turn's working state that lets the next stage run or finishes the turn with its result (the early returns of a long turn function), with the statuses where a stage may stop to wait for a person. The design is checked first (every stage has a function and the reverse, ids are unique). An error goes out unchanged; a turn no stage finishes is an error. Also adds the usage of every model call of a turn, and puts together the system text of a turn from the app's instructions and short blocks that depend on the moment (a heading with one line per item, a block that follows a state, nothing when a block has nothing to say), and folds a long conversation (the oldest messages into one summary, the latest few kept whole, by the app's own summarizer or by a free preview of each). |
| [`parts.turn_stages`](#partsturn_stages) | code / wiring | The stage bodies of a chat turn that need only ports. Classify: a plan cancel or a clarifying question is recorded as an ordinary exchange, an approval waits, each way traces its execution mode. Trivial fast path. Draft: a batch list or a flat tool loop, run to completion or handed to the harness as a proposer (not for a trivial turn), or one streamed answer after optional competing explanations; a loop that stopped becomes the result. Tasks: goal thread, decomposition or the active plan, step descriptions, shared answer. Harness: one run and the result for paused, finished, escalated with questions, escalated, or the tool loop stopping for approval (the cleanup runs last). Notes the harness hands back are collected and drained by a proposer; unconsumed steering goes back to the caller's channel. A tool loop that stopped is approved at once under the skip switch or for the running step of a trust-approved plan, never for a batch confirmation. Resume stages for a staged action, clarification and plan approval. Delivery: sources recorded and stripped, a forged action record removed, the reply logged, an audit that may correct it once, next steps, spend and the closing trace. |
| [`parts.ui_prefs`](#partsui_prefs) | code / helper | Small helpers every screen of an app needs: a remembered on/off preference, an id remembered for the device (made and kept the first time), a fresh id, whether the person has ever chosen how to reach a model (nothing persisted, nothing pinned by a build value), and whole seconds as m:ss. The store is a key-value port that may throw; none of these throw. |
| [`parts.undo_requests`](#partsundo_requests) | code / helper | Reads what an undo asks before anything is undone. `/undo-action` with no id lists the revertible effects, with an id stages a revert of that one through the ordinary approval. Before undoing the last turn, an empty transcript has nothing to undo, and a transcript whose last message is not the assistant's is a turn still waiting for approval. |
| [`parts.url_provenance`](#partsurl_provenance) | code / helper | Remembers which URLs the user typed, for a host that lets only those be fetched. |
| [`parts.user_urls`](#partsuser_urls) | code / helper | The web addresses a person typed themselves, kept so that only these (and the ones a search returned) may be turned into a fetch capability through a signing proxy: the model cannot fetch an address it invented or lifted from untrusted page text. Remembers http and https addresses in a message without the sentence punctuation that trails them; keeps the newest 500. |
| [`parts.version_change`](#partsversion_change) | code / wiring | What changed between two versions of a text, read from the words and the metadata of each: lines added and removed, the headings of the sections whose text changed, how many claims changed their shown status and how many sources were added, changed or removed. Short enough for one line of a history; the first version has nothing to compare with. No model. |
| [`parts.versioned_format`](#partsversioned_format) | code / wiring | A stored format with a version number: reads a stored value, runs the app's upgrade steps in order up to the current version, refuses a version newer than the app knows with a reason that says to update, keeps fields it does not know, and never loads partly. Repairs that belong to one version run after the check and are safe to run again. |
| [`parts.versions`](#partsversions) | code / wiring | Saved versions of a text (snapshots): add one under retention rules (a kind of snapshot and how many of the newest to keep; published ones are kept for ever), restore an older one after saving the present state first, rename, and the line, word and display diffs between texts. Restoring may wait for an approval (a feature, off by default) that shows the version and is bound to the text it will replace. |
| [`parts.view_state`](#partsview_state) | code / helper | State a screen subscribes to: a store with `subscribe` and `getSnapshot` (the shape React and Ink take) that tells its listeners on every `set`, and the classing of a block of captured output as error, plan, assistant, tool or system from the prefixes the app gives. |
| [`parts.view_text`](#partsview_text) | code / helper | Text a screen draws: a local timestamp ("today 09:35", "yesterday", "6 Oct 2026"), markdown stripped from a snippet, a clip at a word boundary, a search snippet around the first query word, query words marked as segments, the liveness label ("Thinking…", "Working… 42s") and a file name with a safe timestamp. |
| [`parts.web_address`](#partsweb_address) | code / helper | Checks that a URL points to a public address. |
| [`parts.web_html`](#partsweb_html) | code / helper | HTML as markdown, and the title of a page. |
| [`parts.web_tools`](#partsweb_tools) | code / step | Web search and page fetch as two tools, with the address check on every redirect and size and type limits. |
| [`parts.work_progress`](#partswork_progress) | code / helper | What to show while a job runs: a checklist, the running time and the newest results. |
| [`parts.workspace_path`](#partsworkspace_path) | code / helper | Keeps a path inside a workspace folder, as text and after following links. |
| [`parts.wrap_untrusted`](#partswrap_untrusted) | code / helper | Marks outside text as data for a model: tags around it, tags inside it neutralised, and a warning in front of flagged text. |
| [`parts.write_article_actions`](#partswrite_article_actions) | code / helper | The small actions of the Write screen that are a sequence over ports: make an article with a heading of its own name and open it, rename it with the current name offered, choose a folder and say how many files it holds, add one of its files as a source and place it, detach a repository, add a comment or a source (a link, or the passage itself) to the selected text, add a source (reading a web page) and place it (tied to the selected text, else the claims it may bear on are proposed), open a saved version to view or compare, read the style from the text and say what was filled, and grow, shrink and double-click the selection by text units (pure steps over the stack of earlier selections). |
| [`parts.write_article_jobs`](#partswrite_article_jobs) | code / helper | The article jobs the Write chat starts, over ports for the screen's setters and the article service: verify the claims (web or only the attached repositories) with the chat's model, check the claims against their sources, fill in the style sheet and links from the text, publish a frozen snapshot (reading sources and the folder again when the writer allows it) and export the article (the host's save, else a download). Each says what came of it in the chat, tells a stop from a failure, and asks for an open article first. |
| [`parts.write_chat_turn`](#partswrite_chat_turn) | code / helper | The effect sequencing behind the Write screen's chat and file actions, over ports for setters, refs and services: a job's life (announce, start, progress, held lines, usage line, end), one chat message (read what it asks for, read pages it points to, then edit, draft, suggest or answer, each with its undo), resending the last message (undoing its change first), checking claims against a repository or a folder, dropped files (an article is made first when none is open) and importing an article or a web page. |
| [`parts.write_connection`](#partswrite_connection) | code / wiring | What a writing page holds about its connection to a model: the model for the chat and the one for automatic checks (saved, with defaults and the way back to them), the GitHub token when the page keeps it itself, the spend meter and cap that every model call goes through (a new cap applies at once), the model's last error and the wiping of all of it. Any app with such a connection can use it: its spend totals can have keys of their own, and calls can be counted by type. Also the sentence a chat turn says when it did not finish: the model's own error, else the turn's reason, else that none was given, then the hint for the backend. |
| [`parts.write_job_wording`](#partswrite_job_wording) | code / helper | What the Write chat says and decides around a job: the lines after a job ends (done, stopped, failed), what a request used, the conversation handed to the model, the kind of work a message becomes, and the wording of a draft, an edit, a suggestion, a style and link summary, a verification, a check, a publish, a dropped file, a folder file and a read page. |
| [`parts.write_preview`](#partswrite_preview) | code / helper | What a person is shown before a file write is approved: the lines that change, numbered and signed, with three lines of context, or the first lines of a new file. |
| [`parts.write_view`](#partswrite_view) | code / helper | The Write screens' view logic: a fingerprint of a text, the usage line, the tool-step line, the failure line, the saved section under the cursor, claim status wording, sources grouped by file with the claims they back, the lines of a code source, how a version change reads, and comments written as free text. |

## parts.activity_log

A record of jobs without content (kind, end, time, cost), its summary and the usual duration.

- **Import:** `@buildaharness/runtime`: `createActivityLog`, `summarizeActivity`, `activityReport`, `typicalMs`, `usuallyText`, `addRecord`, `isJobRecord`, `MAX_ACTIVITY_RECORDS`, `MIN_RUNS_FOR_TYPICAL`
- **Types:** `ActivityLog`, `JobRecord`, `JobEnd`, `KindSummary`, `ActivitySummary`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the log under one settings key
- **Ports it needs:** `store` (SettingsStore, required): Where the log is kept.
- **Failure:** open. A failed read gives an empty list; a failed write is dropped.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createActivityLog` | The log under one settings key. | key: string | ActivityLog |
| `summarizeActivity` | Counts per kind. | records: array<object> | jobs?: number, firstAt?: string, lastAt?: string, days?: number, usd?: number, doneRate?: number, kinds?: array<object> |
| `activityReport` | The summary as text. | s: object | string |
| `typicalMs` | Median time of a kind. | records: array<object>, kind: string | number |
| `usuallyText` | The time as a phrase. | ms?: number | string |

### Usage note

```ts
const runner = createJobRunner({ spend: meter, activity: createActivityLog(store, 'app:activity'), pending: { store, key: 'app:pending' } })
const job = runner.start('verify', async (ctx) => {
  for (const [i, claim] of claims.entries()) {
    ctx.checkpoint()
    ctx.progress({ kind: 'count', label: 'Checking', done: i, total: claims.length })
    await check(claim, ctx.signal)
  }
}, { label: 'Check claims' })
job.subscribe(render)
job.stop('soft')                   // or 'hard'
const outcome = await job.done     // 'done' | 'stopped' | 'failed', with ms, usd, calls; never rejects
```

- **Stop:** `soft` ends at the next `checkpoint`. `hard` also aborts `signal` and ends the wait at once; the work may still finish, its reports are dropped and its next `checkpoint` throws. With `onHardStop: 'wait'` a hard stop aborts the signal but waits for the work.
- **Done despite a stop:** `stopRequested` is true.
- **Records:** kind, end, time and cost only; never the label or an error. `job.recorded` resolves when written. A failed write never fails the job.
- **Interrupted:** `interrupted()` names a job that never ended; `clearInterrupted()` once told. Another open window's running job looks interrupted. The marker holds the label.
- **Cost:** the difference of two spend readings, so jobs running together count each other's calls.
- **Also:** `summarizeActivity`, `activityReport`, `typicalMs`, `usuallyText`, `checklistAt`, `stageSentence`, `elapsedText`, `recentResults`. Resuming work is not covered.

## parts.advisor_surfaces

The checks that keep an advisor suggestion inside the surface it names: a change may use only the scopes the surface declares, a value must fit the surface's schema (boolean, bounded number, enum, string), a path on the kernel list is never a surface (directory prefix, suffix or exact path; no regular expressions), and only listed keys of a core file are open. The registry, the kernel list and the allowed keys are the app's data.

- **Import:** `@buildaharness/runtime`: `checkCapabilityGrant`, `checkSurfaceValue`, `isCoreKeyAllowed`, `isKernelPathIn`, `kernelOverlapsIn`, `findSurfaceIn`
- **Types:** `SurfaceValueSchema`, `SurfaceLike`, `GrantCheck`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Every check answers ok or a reason; none throws.
- **Limits:** No sending, collecting or storing: consent for sharing statistics, what is collected, its redaction and the send are other parts of an app and stay off until the user turns them on. The layer-flag registry and the kernel list are the app's data; a change to either is a kernel change.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `checkCapabilityGrant` | Ok when every needed scope is declared by the surface; otherwise the reason names the extra ones. | needed: array<string> | ok: boolean, reason?: string |
| `checkSurfaceValue` | Ok when the value fits the surface's schema. | value: any | ok: boolean, reason?: string |
| `isCoreKeyAllowed` | Whether a key of a core file is one of the open ones. | key: string | boolean |
| `isKernelPathIn` | Whether a repository path is on the kernel list, optionally extended by a private list. | path: string, extra?: array<string> | boolean |
| `kernelOverlapsIn` | The registry entries whose path is a kernel path; a sound registry has none. |  | array |
| `findSurfaceIn` | The surface with an id, or nothing. | id: string | none |

### Usage note

```ts
checkCapabilityGrant(surface, ['layer_flag'])      // { ok } or { ok: false, reason }
checkSurfaceValue(surface, true)
isKernelPathIn(KERNEL_PATHS, 'packages/app/src/tool-policy.ts')
```

- **Rule:** a change uses only the scopes its surface declares; a value fits the schema; a kernel path is never a surface; only listed core keys are open.
- **Not here:** consent, what is collected, redaction and sending. Those are the app's and stay off until the user turns them on.

## parts.anchored_proposals

Proposed replacements of quoted text. Nothing changes the text until a proposal is accepted; one whose quoted text is no longer where it was cannot be accepted as it stands. Accept (with the person's own wording when given), reject, edit and accept as the two steps, refresh, expire, and a fingerprint of what the person was shown.

- **Import:** `@buildaharness/runtime`: `proposeReplacement`, `refreshProposals`, `acceptProposal`, `rejectProposal`, `editProposal`, `expireProposals`, `proposalFingerprint`, `nextProposalId`, `DEFAULT_PROPOSAL_MESSAGES`
- **Types:** `Proposal`, `ProposalState`, `ProposalStatus`, `ProposalMessages`, `ProposeResult`, `AcceptResult`, `ProposalChangeResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A refusal is a result with a status and a reason; nothing throws. Statuses: `invalid`, `unknown`, `not_pending`, `stale`.
- **Limits:** Pure: the list and the text go in and come out; the app stores them, and does its own follow-up of an accept. The approval of an accept is the app's, bound to proposalFingerprint.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `proposeReplacement` | Record a pending proposal for a quote found in the text; the text is not changed. | text: string, quote: string, replacement: string, from?: number, idPrefix: string | ok: boolean, list?: array<object>, proposal?: object, status?: string, reason?: string |
| `refreshProposals` | Pending proposals whose text is gone become stale; moved ones get the new span. | text: string | array |
| `acceptProposal` | Apply a pending proposal (or the person's own wording) if its quote is still there; later ones shift, overlapping ones go stale. | text: string, id: string, edited?: string | ok: boolean, text?: string, list?: array<object>, accepted?: object, at?: number, status?: "unknown" \| "not_pending" \| "stale", reason?: string |
| `rejectProposal` | Mark a pending proposal rejected. | id: string | ok: boolean, list?: array<object>, status?: string, reason?: string |
| `editProposal` | Change a pending proposal's replacement: step one of an edited accept. | id: string, replacement: string | ok: boolean, list?: array<object>, status?: string, reason?: string |
| `expireProposals` | Pending proposals older than a time become stale, never dropped. | now: number, ttlMs: number | array |
| `proposalFingerprint` | A hash of the quote, the replacement and the text at the span, for a decision. | p: object, text: string | string |
| `nextProposalId` | The next unused id with a prefix. | prefix: string | string |

### Usage note

A proposal is `{ id, span: { start, end, quote }, replacement, state }` plus whatever the app adds. `proposeReplacement` records a pending one for a quote found in the text (the text is not changed). `acceptProposal` replaces the quote nearest where it was, refuses when it is gone (`stale`), shifts later pending proposals with the text and stales overlapping ones; the app does its own follow-up from the returned `accepted` and `at`. `rejectProposal`, `editProposal` (the first step of an edited accept: change the replacement, show it again, accept as it stands; `acceptProposal(..., edited)` does both at once and records `edited_accepted`), `refreshProposals` (stale or moved), `expireProposals` (older than a time becomes stale, never dropped) and `proposalFingerprint` (a hash of quote, replacement and the text at the span, for a decision). `messages` replaces the wording of any refusal.

## parts.answer_claim

The honesty signal attached to a reply that went through the harness: evidence, confidence, freshness, source, and a verification status (verified, unverified_attempted, contradicted, no_evidence) built only from signals the layers computed, never from the reply's words. `verified` needs a passed layer with no critical failure and, when the reply-vs-results check is on, a grounded verdict.

- **Import:** `@buildaharness/runtime`: `assembleAnswerClaim`
- **Types:** `ClaimResult`, `ClaimSourceType`, `ClaimVerificationStatus`, `ClaimGrounding`, `ClaimInput`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** It reads the verification and contradiction results it is given; computing them is the harness's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `assembleAnswerClaim` | The claim for one turn. | evidence: array, verification?: any, contradicted: boolean, verificationHealth: object, grounding?: object | none |

### Usage note

`assembleAnswerClaim(input)` (`answer-claim-build.ts`) builds the honesty signal of a reply from signals the layers computed: evidence, confidence (the lower of strength and feasibility), freshness (the oldest evidence), source, and a verification status. `contradicted` beats everything, no evidence is `no_evidence`, `verified` needs a passed layer with no critical failure and, when the reply-vs-results check is on, a grounded verdict. A discrepancy the check found is kept as one sentence.

## parts.answer_reading

Reading a model's JSON answer into the list a step works on: the array at one key, or the whole object when that array is there; anything else is not usable. Also a model's string, trimmed, or a fallback when blank.

- **Import:** `@buildaharness/runtime`: `listAnswer`, `objectWithList`, `textOr`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** The shape check only; what the answer means is the step's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `listAnswer` | A reader for the array at a key. | key: string | none |
| `objectWithList` | A reader that keeps the whole answer when the array is there. | key: string | none |
| `textOr` | The trimmed text, or the fallback. | fallback: string | string |

### Usage note

`listAnswer(key)`, `objectWithList(key)` (`answer-reading.ts`) are the `read` of `askAndApply` for the usual answer shapes: the array at one key, or the whole answer object when that array is there; anything else is undefined, so the step gives its failed result. `textOr(value, fallback)` is a model's string, trimmed, or the fallback when it is blank.

## parts.app_assembly

The generic half of assembling an app: the options it is created with come from a base the surface always passes, plus options added only when the surface's feature preset has the feature on, with undefined keys left out so the app's own defaults apply. Also the names an app derives from its identity (data folder, storage keys, variable names, earlier names) and the loading of prompt files by name. The option, config and platform types are the app's.

- **Import:** `@buildaharness/runtime`: `defineAssembly`, `omitUndefined`, `appNames`, `loadPrompts`, `PromptMissingError`
- **Types:** `FeatureFlags`, `AssemblyGate`, `AssemblySpec`, `AppNames`, `PromptRefs`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. loadPrompts throws PromptMissingError naming the prompt and file. defineAssembly passes a thrown error from base or a gate on. Throws: `PromptMissingError`, `Error`.
- **Limits:** It joins what it is given; which options exist and what a feature adds are the app's. Environment pins are the settings table's, not this part's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `defineAssembly` | The assembler of an app: (config, platform) to options. |  |  |
| `omitUndefined` | The object without keys whose value is undefined (false, 0 and null stay). | value: any | none |
| `appNames` | Names from an identity: data folder, earlier data folder, storage namespace and keys (current first, then earlier), environment variable names. | identity: any | dataDirName: string, legacyDataDirName?: string, storageNamespace: string, legacyStorageNamespace?: string |
| `loadPrompts` | Reads each prompt file the app refers to by name; names the first that is missing. | refs: any | none |

### Usage note

```ts
const buildOptions = defineAssembly<Config, Platform, Options>({
  base: (config, platform) => ({ llmClient: platform.llmClient, model: config.model ?? 'default' }),
  gates: [{ feature: 'spendCap', apply: (config) => (config.limit !== undefined ? { spendCap: { limit: config.limit } } : undefined) }],
})
const options = buildOptions(config, { llmClient, features: { spendCap: true } })   // undefined keys are left out
const names = appNames(identity)   // names.storageKeys('cfg') -> ['aielia:cfg', 'personal-assistant:cfg']
const prompts = await loadPrompts({ system: 'prompts/system.md' }, readText)
```

- **Outputs:** the options object; `AppNames` (data folder, earlier data folder, storage namespace and keys, `envName`); the text of each prompt file.
- **Effects:** none. A surface supplies the client, storage and tools; its feature preset is plain data.
- **Failure:** `loadPrompts` throws `PromptMissingError` naming the prompt and file. Environment pins belong to the settings table (`defineSettings`), not here.
- Aielia's `buildAssistantOptions` is this part with Aielia's table; the parity test snapshots which keys each surface passes.

## parts.app_identity

Who an app is, as data: id, name, version, environment prefix and earlier storage names.

- **Import:** `@buildaharness/runtime`: 
- **Types:** `AppIdentity`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. A type only.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

```ts
const settings = defineSettings<Config>(
  { model: { type: 'string', env: 'APP_MODEL' }, limit: { type: 'positive', env: 'APP_LIMIT' }, token: { type: 'string', secret: true } },
  [(c) => (c.limit && !c.token ? 'limit needs a token' : undefined)],
)
const { values, warnings } = settings.fromEnv(process.env, 'cli')   // 'build' reads `buildEnv`
const { config, overridden } = settings.resolve(await store.load(), values)
```

- **Outputs:** `keys`, `fromEnv`, `resolve`, `parse`, `invalid`, `validate`, `format` (secrets masked). `store` is a `ConfigStore<C>`; the Node one is `jsonConfigStore` in `@buildaharness/app-node`.
- **Effects:** none. The caller prints the warnings and passes the environment in.
- **Failure:** `parse` and `validate` throw `SettingError`; an unclear environment boolean is off; `invalid` lists `positive` settings that are not positive numbers, which a caller should refuse to run with.
- **`AppIdentity`** is the app's name as data (id, name, version, environment prefix, earlier data folder and storage names).

## parts.app_paths

Where an app keeps its data and settings in the user's home.

- **Import:** `@buildaharness/app-node`: `appPaths`, `BUILDAHARNESS_DIR`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `appPaths` | The folder and config file. | identity: object, home?: string | dataDir?: string, configFile?: string |

## parts.app_session

The app-to-screen interface: an app declares named actions with typed input; a screen or command line starts them, follows their events and answers their decisions and questions.

- **Import:** `@buildaharness/runtime/app`: `createAppSession`, `resultOf`, `AppActionError`
- **Types:** `ActionDescription`, `ActionSpec`, `ActionSpecs`, `AppActionContext`, `AppDefinition`, `AppEvent`, `AppJob`, `AppOutcome`, `AppSession`, `Decision`, `DecisionAnswer`, `InputOf`, `Question`, `ResultOf`, `StopSupport`
- **Model calls:** 0. **Approval:** built_in. **Effects:** irreversible; stores: pending decisions and questions; whatever the approved kinds change
- **Ports it needs:** `approvals` (Approvals, optional): Where an action stages effects; the action never receives approve.; `jobs` (JobRunner, optional): Runs the actions.
- **Failure:** reports. A job never rejects: its outcome is done, stopped or failed, with retryable and partial. Bad input, an unknown or repeated decision, or a changed one runs nothing. Statuses: `stopped`, `failed`, `accepted`, `not_supported`, `finished`, `retryable`, `partial`. Throws: `AppActionError`.
- **Limits:** Actions are code (input schema, run), so a design names them and the generator writes them. Questions and decisions survive a restart only with persistent stores; jobs do not. No state queries, subscriptions or transport.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createAppSession` | The session of an app. | name: string | AppSession |
| `createAppSession` | The actions, for a surface to offer. |  | name?: string, actions?: array<object> |
| `createAppSession` | Start an action. Input is checked and copied through JSON. | action: string, input?: any | id?: string, action?: string |
| `createAppSession` | Send a message to a running job. | jobId: string, message: string | string |
| `createAppSession` | A person's answer to a decision. Only the surface holds this; never a model. | decisionId: string, answer: object | id?: string, action?: string |
| `createAppSession` | The answers to a question. | questionId: string, response: object | id?: string, action?: string |
| `createAppSession` | Decisions and questions still open. |  | array |
| `resultOf` | The result of a job, or a throw. |  | none |

### Usage note

```ts
const session = createAppSession({
  name: 'app', approvals, jobs,
  actions: { list: { input: z.object({}), stop: 'none', takesMessages: false, run: async (input, ctx) => ... } },
})
const job = session.start('list', {})
job.subscribe(render)                       // progress, text, note, decision, question, done / stopped / failed
const outcome = await job.done              // never rejects
session.resolve(decision.id, { choice: 'approve', fingerprint: decision.fingerprint })
```

- **Import:** from the package root or `@buildaharness/runtime/app`.
- **Also:** `describe`, `tell`, `answer`, `pending`, `resultOf(job)` (the result, or a throw).
- **Effects:** an action calls `ctx.stage(kind, payload)` (a kind of the approval part) and returns. It is never given `approve`. Only `resolve` applies, as a new job. Never offer `resolve` to a model as a tool.
- **Data:** input and results are copied through JSON; a function, Map, Set or Date is refused. Events carry only what a person should see: no prompts or model answers.
- **Failure:** `failed` with `message`, `retryable`, `partial`. Bad input, an unknown or repeated decision, or a changed one runs nothing; a changed one comes with a new `decision` event. A decline calls `onDeclined`.
- **Stop:** as declared. `none` ignores it; `soft` turns a hard stop into a soft one.
- **Messages:** `tell` reaches only actions that take them; unread ones come back in the outcome's `unread`.
- **Kept:** approvals use their store; questions and decisions survive a restart only with persistent stores. Jobs do not.
- **Not covered:** state queries (make them actions), change subscriptions, a transport.

## parts.approval

Approval bound to what was shown: an action is staged and previewed, and applied only against the fingerprint of that preview.

- **Import:** `@buildaharness/runtime`: `createApprovals`, `memoryStore`, `fileStore`, `chatPendingCodec`, `NotAppliedError`, `MAYBE_APPLIED_WARNING`
- **Types:** `Shown`, `Pending`, `ActionKind`, `ApplyContext`, `PendingStore`, `ApproveResult`, `Approvals`, `FileStoreOptions`, `ChatPendingCodecOptions`
- **Model calls:** 0. **Approval:** built_in. **Effects:** irreversible; stores: pending actions; whatever the approved kind changes
- **Ports it needs:** `store` (PendingStore, required): Keeps pending actions.; `fs` (FsBackend, optional): For fileStore.
- **Failure:** reports. approve reports what happened; stage throws on an unknown kind or a bad payload. After outcome_unknown only a new approval runs it again. Statuses: `refused`, `unknown`, `in_progress`, `changed`, `invalid`, `not_applied`, `outcome_unknown`. Throws: `Error`.
- **Limits:** The effects are those of the kinds given, which are functions: a design needs a named kind. approve must never be offered to a model as a tool.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createApprovals` | The approvals of an app. |  | Approvals |
| `createApprovals` | Preview and keep an action. No effects. | kind: string, payload: any, origin?: "user" \| "untrusted" | id: string, kind: string, payload?: any, basis?: any, shown: object, fingerprint: string, stagedAt?: string, origin?: "user" \| "untrusted" |
| `createApprovals` | Apply exactly what was shown. | id: string, fingerprint: string, items?: array<string> | status: "applied" \| "refused" \| "not_applied" \| "outcome_unknown", result?: any, next?: object, reason?: "unknown" \| "in_progress" \| "changed" \| "invalid", current?: object, error?: string |
| `createApprovals` | Drop a pending action. | id: string | boolean |
| `createApprovals` | One pending action, previewed afresh. | id: string | id: string, kind: string, payload?: any, basis?: any, shown: object, fingerprint: string, stagedAt?: string, origin?: "user" \| "untrusted" |
| `createApprovals` | All pending actions. |  | array |
| `createApprovals` | Drop old pending actions. | maxAgeMs: number | array |
| `createApprovals` | Make an abandoned claimed action approvable again. | id: string | id: string, kind: string, payload?: any, basis?: any, shown: object, fingerprint: string, stagedAt?: string, origin?: "user" \| "untrusted" |
| `memoryStore` | Pending actions in memory. |  | PendingStore |
| `fileStore` | Pending actions as files. With decode and encode it reads and writes an older app's record shape; claim 'in_place' keeps `<id>.json` and holds the claim in this process (default: a `.claimed` rename). | dir: string, claim?: "rename" \| "in_place" | PendingStore |
| `chatPendingCodec` | The decode and encode pair for Chat's `.pending-actions` records, byte for byte. Not yet used by an app. | formatVersion?: number |  |

### Usage note

```ts
const approvals = createApprovals({
  store: fileStore(fs, `${root}/.pending-actions`),     // or memoryStore()
  kinds: { write: fileWriteKind(fs, root), shell: shellKind(fs, root, execute), send: mySendKind },
})
const p = await approvals.stage('write', { path: 'a.txt', content })   // show p.shown
const r = await approvals.approve(p.id, p.fingerprint)                  // what was shown, and nothing else
```

- **A kind:** `parse` (the stored record is untrusted), `preview` (no effects; returns `shown` and `basis`), `apply`, and optionally `lockKey` and `maybeAppliedWarning`.
- **Binding:** the fingerprint is SHA-256 of `{kind, payload, basis}`, so a kind must put into `basis` every state that must not move. Approval also asks again when a warning appears that was not shown, or the action stops being reversible. `get` and `list` compute the preview afresh; a stored preview is never shown for a record that can be approved.
- **Items:** only ids that were shown are applied, and of those only the ones the preview still lists. Newly listed ones are not applied.
- **Results:** `applied` (with `next` for a chain), `refused` (`unknown`, `in_progress`, `changed` with the new preview, `invalid`), `not_applied` (the kind threw `NotAppliedError`, or the signal had aborted; still pending), `outcome_unknown` (any other throw).
- **May have happened:** after `outcome_unknown` the record is pending again with a warning and a new fingerprint, so only a new approval carrying the warning runs it. A claim left by a process that ended is never run; `recover(id)` makes it approvable with the same warning, and must only be called when nothing else can still be running it.
- **Limits:** one winner per record across processes needs `FsBackend.rename`; `lockKey` orders actions within one `createApprovals` only. Never offer `approve` to a model as a tool. A kind's error text reaches the caller as is.
- **Ports:** `PendingStore`, `FsBackend`, shell executor, clock. `fileStore`'s `decode` reads records written in another shape.

## parts.approval_gate

The deterministic gate that decides whether a turn's message-level risk needs a person's approval: a risk that could not be assessed asks, high asks, a bulk reminder asks, the rest is allowed. The decision is recomputed from the signals, never read from a boolean the model supplied. Abandoning a plan takes effect only when a plan really is active. The words of each reason are the app's.

- **Import:** `@buildaharness/runtime`: `evaluateRiskGate`, `evaluateAbandonGate`, `canRememberUnlessUnknown`
- **Types:** `RiskGateDecision`, `RiskGateInput`, `RiskGateWords`, `RiskGateResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** The reasons' wording is the app's; the gate asks for UNKNOWN and HIGH by those names.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `evaluateRiskGate` | ALLOW or REQUIRE_APPROVAL with a reason. | riskHint: string, isBulkReminderRequest: boolean | decision?: "ALLOW" \| "REQUIRE_APPROVAL", reason?: string |
| `evaluateAbandonGate` | Whether abandoning takes effect. | hasActivePlan: boolean, abandonHint: boolean | boolean |
| `canRememberUnlessUnknown` | Whether "do not ask again" may cover the gate. | riskLevel?: string | boolean |

### Usage note

`evaluateRiskGate(input, words)`, `evaluateAbandonGate`, `canRememberUnlessUnknown` (`approval-gate.ts`) are the deterministic gate for a turn's message-level risk: a risk that could not be assessed asks (fail safe), HIGH asks, a bulk reminder asks, the rest is allowed. The decision is recomputed from the signals and never read from a boolean the model supplied. Abandoning a plan takes effect only when a plan is active; "do not ask again" never covers a risk that could not be assessed. The reasons' words are the app's.

## parts.approval_kinds

Ready kinds of action for approval: write a file in a workspace, run a shell command in it.

- **Import:** `@buildaharness/runtime`: `fileWriteKind`, `shellKind`, `trustedByConversation`, `trustedByConversationKind`, `trustedStamp`, `TRUSTED_BY_CONVERSATION`, `TRUSTED_BASIS`, `TRUSTED_SHOWN`
- **Types:** `FileWritePayload`, `FileWriteResult`, `ShellPayload`, `ShellExecutionResult`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: files in the workspace; whatever a command changes; network: whatever a command reaches
- **Ports it needs:** `fs` (FsBackend, required): The workspace files.; `execute` (undefined, optional): The shell: (command, cwd, signal) => ShellExecutionResult, for shellKind. Nodes have no shell port.
- **Failure:** closed. apply throws NotAppliedError when nothing happened; any other throw means it may have. A non-zero exit is a result. Throws: `NotAppliedError`, `PathOutsideWorkspaceError`.
- **Limits:** The factories do nothing; the effects happen when the kind is applied. Use them only through parts.approval.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fileWriteKind` | The kind that writes a text file; payload {path, content}. | root: string | ActionKind |
| `shellKind` | The kind that runs a command; payload {command, cwd}. | root: string, reversible?: boolean | ActionKind |
| `trustedByConversation` | Marks an existing kind as approved by id after a yes in the conversation: a legacy record (no stored fingerprint) of it is approved with the fingerprint computed over its stored payload. The kind keeps its own preview and apply. |  | ActionKind |
| `trustedByConversationKind` | A kind approved by id after a yes in the conversation: the preview holds no state, so the fingerprint is a hash over the stored payload and the shared approve works unchanged. A record decoded from a shape with no fingerprint (legacy) is never approved. |  | ActionKind |
| `trustedStamp` | Returns a promise of {basis, shown, fingerprint}: what a record staged under trusted_by_conversation stores beside its payload (format version 2). | kind: string, payload: any | Shown |

### Usage note

```ts
const approvals = createApprovals({
  store: fileStore(fs, `${root}/.pending-actions`),     // or memoryStore()
  kinds: { write: fileWriteKind(fs, root), shell: shellKind(fs, root, execute), send: mySendKind },
})
const p = await approvals.stage('write', { path: 'a.txt', content })   // show p.shown
const r = await approvals.approve(p.id, p.fingerprint)                  // what was shown, and nothing else
```

- **A kind:** `parse` (the stored record is untrusted), `preview` (no effects; returns `shown` and `basis`), `apply`, and optionally `lockKey` and `maybeAppliedWarning`.
- **Binding:** the fingerprint is SHA-256 of `{kind, payload, basis}`, so a kind must put into `basis` every state that must not move. Approval also asks again when a warning appears that was not shown, or the action stops being reversible. `get` and `list` compute the preview afresh; a stored preview is never shown for a record that can be approved.
- **Items:** only ids that were shown are applied, and of those only the ones the preview still lists. Newly listed ones are not applied.
- **Results:** `applied` (with `next` for a chain), `refused` (`unknown`, `in_progress`, `changed` with the new preview, `invalid`), `not_applied` (the kind threw `NotAppliedError`, or the signal had aborted; still pending), `outcome_unknown` (any other throw).
- **May have happened:** after `outcome_unknown` the record is pending again with a warning and a new fingerprint, so only a new approval carrying the warning runs it. A claim left by a process that ended is never run; `recover(id)` makes it approvable with the same warning, and must only be called when nothing else can still be running it.
- **Limits:** one winner per record across processes needs `FsBackend.rename`; `lockKey` orders actions within one `createApprovals` only. Never offer `approve` to a model as a tool. A kind's error text reaches the caller as is.
- **Ports:** `PendingStore`, `FsBackend`, shell executor, clock. `fileStore`'s `decode` reads records written in another shape.

## parts.approval_resolution

What an app keeps while it resolves staged actions by id after a yes in the conversation: a guard that refuses a second overlapping resolution of one id, the record of what was carried out (so a reply claiming an action can be checked against it), where the request now being approved began, the output of recent commands (a long one cut in the middle), the sessions where network containment refused a command, and the wording of a decline, a chain summary, the prompt for the next action of a chain, the containment note and a batch decline. Also the replies to a carried-out write, undo or email (what was done, never a diff), the status line of a command, the debug-log name of any applied action, the running token total and whether an earlier message of a paused loop proposed a staged tool.

- **Import:** `@buildaharness/runtime`: `createApprovalLedger`, `describeAppliedAction`, `formatDuration`, `networkContainmentNote`, `declineReply`, `chainSummaryReply`, `loggedToolResult`, `chainedApprovalReason`, `batchDeclineReply`, `appliedActionReply`, `shellStatusLine`, `appliedToolCallLabel`, `addTokenUsage`, `proposedAnyOf`
- **Types:** `AppliedActionFields`, `ChainedAction`, `ApprovalLedgerOptions`, `ApprovalLedger`, `AppliedForReply`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. exclusive throws when the id is already being resolved; nothing else throws. Throws: `Error`.
- **Limits:** Loading, applying and discarding a staged record, the model call that explains a command's output and the tool loop that continues are the app's. The guard lives in one process. No model call. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createApprovalLedger` | The state of the resolution of one service. |  | ApprovalLedger |
| `createApprovalLedger` | Run the work unless this id is already being resolved (then throw); the id is released however the work ends. | id: string | none |
| `createApprovalLedger` | Record an applied action's clause and detail. | clause: string, detail?: string |  |
| `createApprovalLedger` | The first action of a request starts a chain; a chained action leaves the start where it is. | sessionId: string, chained: boolean |  |
| `describeAppliedAction` | One short clause for an applied write, command or email; undefined for another kind. | applied: any | string |
| `declineReply` | The reply to a declined action; a later action of a request does not claim nothing was run. | afterEarlierAction: boolean | string |
| `chainedApprovalReason` | The prompt for the next action of a chain led by what the previous one did; undefined for a kind never chained. | previousOutcome: string, next: any | string |
| `networkContainmentNote` | The note added to a command's output when no host is allowed and the command looks like a network request. |  | string |

### Usage note

`createApprovalLedger()` is the state a service keeps while resolving staged actions by id after a yes.

- `exclusive(id, work)` refuses a second overlapping resolution of one id (a double click must not run a command or send an email twice) and always releases the id.
- `record`/`appliedActions`/`appliedActionDetails` are the system's own record of what was carried out; `beginRequest(sessionId, chained)` and `chain(sessionId)` give the actions of the request now being approved, for the summary after the last one; `recordCommandOutput` keeps the last few outputs, a long one cut in the middle; `markNetworkDenied`/`networkDenied` per session.
- Wording: `describeAppliedAction`, `declineReply`, `chainSummaryReply`, `chainedApprovalReason` (the app supplies how a diff and an email body are shown), `networkContainmentNote`, `loggedToolResult`, `batchDeclineReply`, `formatDuration`.
- Loading and applying a record, the model call that explains a command's output and the tool loop stay in the app.

## parts.article_flow_ports

The ports objects of the verification flows of an article service, built over its accessors: the repositories attached per article and the index kept per reader (one reader gives itself, several are searched as one), and the ports of the repository search, of recording one search result and of verifying one claim on the web, with the article id bound once.

- **Import:** `@buildaharness/runtime`: `createRepoSessions`, `repoSearchPorts`, `repoRecordPorts`, `webVerifyPorts`, `bindId`
- **Types:** `WithoutId`, `RepoSessions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `accessors` (undefined, required): The service's own functions that read or change one article by id, and the repository reader and index builders.
- **Failure:** reports. Throws nothing of its own; a reader or an accessor that throws throws through.
- **Limits:** What a claim, a source and a repository reader are, and the order of the flows (their own parts), are not here. The repositories live in process and are never stored.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createRepoSessions` | Repositories attached per article and the index kept per reader: attach, detach, names, count, reader, cachedIndex, startIndex, dropIndex. |  | none |
| `repoSearchPorts` | The ports of the repository search for one article. | id: string | none |
| `repoRecordPorts` | The ports of recording one search result against the article. | id: string, maxPassageChars: number | none |
| `webVerifyPorts` | The ports of verifying one claim on the web, with the article id bound. | id: string | none |
| `bindId` | A table of functions with the id given as the first argument already. | id: string | none |

### Usage note

The ports objects of the verification flows of an article service, over the service's accessors (functions with the article id first). `createRepoSessions({ combine, buildIndex })` keeps the repositories attached per article (`attach` replaces by name, `detach`, `names`, `count`, `reader(id)`: the only one itself, several combined) and the index kept per reader (`cachedIndex`, `startIndex`, `dropIndex`). `repoSearchPorts(sessions, id, { claimQuotes, search, record })` is the port set of `runRepoSearch`; `repoRecordPorts(id, reader, index, maxPassageChars, { setLookup, addCodeSource, attachProposed, settle })` that of `recordSearchResult` (address `reader.addressOf(file)` or `<name>/<file>`); `webVerifyPorts(id, accessors)` that of `verifyClaimOnWeb`. `bindId(id, table)` gives every function of a table the id as its first argument.

## parts.article_judges

The model-judged steps over an article record and the issue batches: proposing dependencies between sections (each checked for existence, self reference, duplicates and circles), proposing which claims a stored source bears on, judging which sections a change affects, judging whether a changed source matters to the claims that cite it, suggesting new ideas, and grouping everything that needs the writer into batches. Each model step builds the question from the record, asks once, checks the shape and applies every item with the record's own rules; the prompts and the record rules come in as parameters.

- **Import:** `@buildaharness/runtime`: `proposeSectionDependencies`, `proposeSourceClaimLinks`, `resolveSectionImpact`, `assessSourceImpact`, `suggestNewIdeas`, `collectIssueBatches`, `recordInRange`, `linkedSections`
- **Types:** `ArticleJudgeCall`, `DependencyProposalOf`, `DependencyJudgeConfig`, `SourceLinkProposalOf`, `ChangeKind`, `ResolveResultOf`, `ResolveConfig`, `SourceChangeResultOf`, `IdeaSuggestionOf`, `IssueItemOf`, `IssueBatchOf`, `IssueMeta`, `IssueGroupingRules`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `call` (undefined, required): The model client, the model name and the usage listener.
- **Failure:** reports. A model that fails or answers with something unusable gives the step's failed result and leaves the record as it was. Statuses: `reason`.
- **Limits:** The prompts, the record types and the rules that mark a section, add an idea or decide what is checkable are the app's. The article text is outside text and is wrapped as such.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `proposeSectionDependencies` | Proposed dependency links between sections, or a failed result with the reason; proposals that name a missing section, a section itself, an existing link or a circle are skipped with a note. |  | none |
| `proposeSourceClaimLinks` | Proposed supported_by links from one stored source to the factual claims it bears on; nothing is asked when the source has no passage or there are no factual claims. |  | none |
| `resolveSectionImpact` | After a change: the sections flagged, the links proposed and what was skipped; ids the model names that do not exist are reported, and the record's own rule marks a section. |  | none |
| `assessSourceImpact` | For each claim citing a changed source: none, recheck or likely wrong, applied with the record's own marks. |  | none |
| `suggestNewIdeas` | Up to a maximum of new ideas for the article, each added by the record's own add rule. |  | none |
| `collectIssueBatches` | Everything that needs the writer, grouped (suggestions, comments, checkable and unsupported claims, sections, links, stale suggestions); empty groups are left out. |  | none |
| `recordInRange` | The record cut down to what bears on one piece of text. |  | none |
| `linkedSections` | Section ids connected to the changed ones by a link of the given kinds, in either direction. |  | none |

### Usage note

The model-judged steps over an article record and the issue batches. `proposeSectionDependencies(input, call, config)` asks once for dependencies between sections and adds each as a proposed link after four checks (both sections exist, not itself, not already there, no circle for the first kind). `proposeSourceClaimLinks` does the same for `supported_by` links from one stored source to factual claims. `resolveSectionImpact` asks which sections a change affects (stored links choose which sections are sent whole, the rest as an opening) and applies the answer with the record's own `flagSection` rule; `assessSourceImpact` judges each claim citing a changed source (`none`, `recheck`, `likely_wrong`) with the record's mark rules. `suggestNewIdeas` asks for up to `max` ideas and adds each with the record's own `addIdea`. All five take `call` (`{ client, model, onUsage }`) and give the step's failed result when the model fails or answers unreadably; the article text is wrapped as outside text. The prompts and the call types are `config`. `collectIssueBatches(meta, rules)` groups what needs the writer (suggestions, comments, checkable and unsupported claims, sections, links, stale suggestions) in that order with the group titles from `rules`; `recordInRange` cuts the record to one text range. Used by the Write article logic files.

## parts.article_ops

Operations that load a record by id, compute a change from it and (usually) save it, declared as a table and turned into methods: the loading, the saving and the order (load, compute, save only when the operation says so, give the result) are written once, and each entry says only what it computes.

- **Import:** `@buildaharness/runtime`: `createRecordOps`, `saves`, `gives`, `declaredOp`, `moduleOp`, `checkedChange`
- **Types:** `OpOutcome`, `RecordOpsPort`, `RecordOp`, `RecordOps`, `DeclaredRecordOp`, `FieldSource`, `RecordPath`, `OpOf`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `port` (undefined, required): Where the records are kept: a load that throws on a missing record, and a save.
- **Failure:** reports. A missing record or an entry that throws rejects the method; nothing is saved then.
- **Limits:** What each entry computes (and which result shape it gives) is the app's. Entries run one at a time per call; ordering between calls on one record is the keyed queue's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createRecordOps` | The methods of a table of operations over a record store; each takes the id first, then the entry's own arguments, and gives its result. |  | none |
| `saves` | An outcome that saves a record and gives a result. | record: any, result: any | none |
| `gives` | An outcome that saves nothing and gives a result. | result: any | none |
| `declaredOp` | An operation written as data, for the same table: set_field puts an argument at a path of the record; patch_item finds the item whose id is the first argument in the list at a path, sets the named fields (from an argument, trimmed to undefined when blank, or a fixed value) and throws the declared missing text when there is no such item. remove_item takes the item with that id out of the list (and, with refs, out of the id lists the others keep); pick_index gives the entry at an index, saving nothing. The first three save and give no result. A design names it as the `fn` of a `record_ops` entry, with the declared operation as `config`. | spec: any | none |
| `moduleOp` | Puts a hand-written function that is generic in the record in a table over a record type: `moduleOp<B>()(fn)` (a function (record, ...args) that gives an outcome, generic in the record: `<B extends Article>(record: B, ...) => OpOutcome<B, X>`) is `fn` typed as an entry of that table, with the function's own arguments and result (read from the function, so nothing is declared twice). Changes nothing at run time. A design names such a function as the `fn` of a `record_ops` entry of an app module that declares no `args`. |  | none |
| `checkedChange` | The outcome of a change that checks itself: a refusal (not ok) is given as the result and nothing is saved; an ok result saves the record with the value at a path replaced (by default the field of the result named like the last key of the path, or what `value` says) and gives `{ ok: true }` (or what `result` says). |  | none |

### Usage note

`createRecordOps(port, table)` turns a table of operations into methods. `port` is `{ get(id), save(id, record) }` (get throws when there is no record); each table entry is `(record, ...args) => saves(newRecord, result) | gives(result)` (it may be async and may throw). The method is `(id, ...args) => Promise<result>`: load, compute, save only when the outcome has a record to save, give the result. Typed from the table (`RecordOps`), so an operation's argument list and result type are those of its entry. Used for the get-compute-save family of an article service (set a review, add or remove a link, edit a comment, a source or an idea, the scratchpad, the brief, publish).

`declaredOp(spec)` writes an entry as data instead of a function: `{ kind: 'set_field', path, arg }` puts the argument at `arg` at a path of the record (`['meta', 'scratchpad']`); `{ kind: 'patch_item', list, set, missing }` finds the item whose `id` is the first argument in the list at `list`, sets each named field (from an argument, `blankIsUndefined` trims to undefined, or a fixed `value`) and throws `missing` (`{id}` replaced) when there is no such item. `{ kind: 'remove_item', list, refs? }` takes the item with that id out of the list (and, with `refs`, out of the id lists the others keep in that field); `{ kind: 'pick_index', list, missing }` gives the entry at the index that is the first argument and saves nothing. A field may also come from `{ unset: true }` (undefined: JSON cannot say it), `{ now: true }`, `{ item }`, `{ mapItem, map }` or `{ object }`. The first three kinds save and give no result. Everything off the path is shared with the old record, not copied. Entries that compute something else stay functions in the same table. A design declares such entries as `record_ops` (`fn: { part: 'parts.article_ops', export: 'declaredOp' }`, `config`: the spec) and the generator writes the typed table.

## parts.ask_and_apply

Asks a model one structured question, checks the shape of the answer, then applies it or returns a failed result. Generic over the app's answer type and result type: the prompt, the schema, the shape check and the step that writes are the app's; the call (counted under its own call type), the tolerant JSON reading and the failure handling are shared. A failed call, a reply with no JSON and an answer of the wrong shape all give the failed result with a reason; nothing is thrown by the call. askForChanges asks for typed operations instead: an operation batch checks them, a refusal is sent back to the model once, then they are previewed or applied all or none, with a result line made from the applied operations; questions the model has are returned first, for the caller to stage.

- **Import:** `@buildaharness/runtime`: `askAndApply`, `askChecked`, `askForChanges`, `applyProposal`, `ANSWER_UNREADABLE`, `DEFAULT_RETRY_INSTRUCTION`
- **Types:** `AskAndApply`, `AskAndApplyQuestion`, `AskChecked`, `AskForChanges`, `ChangeProposal`, `AppliedChange`, `ChangeAnswer`, `AskForChangesResult`
- **Model calls:** 1 (askForChanges: up to 2). **Approval:** none. **Effects:** none
- **Ports it needs:** `client` (ILLMClient, required): The model.
- **Failure:** reports. A failed call, a reply with no JSON or an answer of the wrong shape is the app's failed result with a reason; the call never throws. Statuses: `failed`.
- **Limits:** What is written stays the app's `apply`: it is bound to the app's own types. The prompt and the shape check are the app's. askForChanges writes only through the batch; the reasons and the previous answer it sends back to the model may hold outside text from the items.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `askAndApply` | Ask once, then apply a checked answer or give the failed result. | callType: string, system: string, input: any, schema: object, model?: string, history?: object | none |
| `askChecked` | The first two steps alone: the checked answer or the reason, for a step that asks several times and applies once. | callType: string, system: string, input: any, schema: object | none |
| `askForChanges` | Ask for operations, check them with the batch, send the reasons back once, then propose or apply them. | callType: string, system: string, input: any, schema: object, mode: "apply" \| "propose", label: string, confirmed?: boolean, retryInstruction?: string | status: "questions" \| "proposed" \| "applied" \| "needs_confirmation" \| "nothing" \| "stale" \| "over_ceiling" \| "rejected" \| "failed" |
| `applyProposal` | Apply a proposed change the person accepted. | label: string, confirmed?: boolean | status: string |

### Usage note

```ts
const result = await askAndApply({
  client, callType: 'ideas', system: PROMPT, input: { article, request }, schema: SCHEMA, model, onUsage, history,
  read: (parsed) => (Array.isArray((parsed as { ideas?: unknown })?.ideas) ? (parsed as { ideas: unknown[] }).ideas : undefined),
  apply: (ideas) => ({ status: 'suggested', added: addAll(ideas) }),   // the app's write step
  failed: (reason) => ({ status: 'failed', added: [] }),
})
```

- **Inputs:** one question as for `askModel` (system, input, schema, model, usage, history, signal) plus `callType`, which counts the call under the step's own name, and three functions: `read` (the parsed JSON as the answer type, or undefined when its shape is wrong), `apply` (uses a checked answer) and `failed` (the result when there is none).
- **Output:** what `apply` or `failed` returns. Generic over the answer type and the result type.
- **Failure:** a failed call, a reply with no JSON and an answer of the wrong shape all call `failed(reason)`: the error's message, or `ANSWER_UNREADABLE`. Nothing is thrown by the call. An error thrown inside `apply` is not caught.
- **`askChecked`:** the first two steps alone, `{ ok: true, answer } | { ok: false, reason }`, for a step that asks several times and applies once.
- **Not covered:** what is written; that stays the app's `apply`, since it is bound to the app's own types.

`askForChanges` is the form for a change made of typed operations. The answer's operations are checked by an operation batch
(below); if it refuses them, or the answer has the wrong shape, the model is asked once more with the reasons. `mode: 'propose'`
stops at the preview (apply it later with `applyProposal`); `mode: 'apply'` makes all the changes or none and returns a line made
by `describe` from the applied operations, never from what the model said. When the answer holds questions, nothing is changed and
they come back for `createAskClarification(...).stageAndRespond`. The revision is taken before the call, so an edit made while the
model works gives `stale`. An aborted `signal` throws `TurnAbortedError`, as `askModel` does. A failed call is not repeated.

## parts.ask_answers

Answering structured questions (the ask-question mechanism): the in-progress answer of one question, the order of its options (recommended first, stable otherwise), how a draft becomes the answer that is sent (selected, selected with a note, or free text; nothing while unanswered), and how questions and answers read as text. Generic over the app's question and answer types.

- **Import:** `@buildaharness/runtime`: `emptyDraft`, `orderedOptions`, `draftToAnswer`, `formatAnswerLine`, `formatAskQuestions`, `formatAskResponse`
- **Types:** `QuestionDraft`, `QuestionLike`, `QuestionOptionLike`, `AnswerLike`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Limits:** Reads the question and answer types by their fields, so the harness's own types fit without being imported. Staging a question, validating the response against it and resuming the paused run are the harness's and the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `emptyDraft` | A draft with nothing chosen or typed. |  | QuestionDraft |
| `orderedOptions` | The options of a question, recommended first and otherwise in their own order. | question: object | array |
| `draftToAnswer` | The answer that is sent for a draft, or null while it is unanswered. A chosen option with a note is `selected_with_edit` unless the note field is hidden. | questionId: string, draft: object | questionId: string, kind: string |
| `formatAnswerLine` | One answer as a line: the question (or its id), then what was chosen, noted or typed. | question?: object, answer: object | string |
| `formatAskQuestions` | A batch of questions as text: each question, then its numbered options with their descriptions. | questions: array<object> | string |
| `formatAskResponse` | A whole response as one transcript-ready message, one line per answer beside its question. | questions: array<object>, response: object | string |

### Usage note

The answering side of structured questions (ADR 006), generic over the app's question and answer types (read by their fields). `emptyDraft()` is the in-progress answer of one question; `draftToAnswer(questionId, draft)` collapses it to `selected`, `selected_with_edit` (a note, unless `showEdit` is false) or `free_text`, and gives null while nothing is chosen or typed. `orderedOptions(question)` puts recommended options first and keeps the rest in order. `formatAskQuestions` writes each question with its numbered options; `formatAskResponse(questions, response)` and `formatAnswerLine` write one line per answer beside its question (the question id when it is not found). Staging, validating the response and resuming the paused run are not here.

## parts.ask_clarification

Staged structured questions, resolved by id. The questions and what is needed to carry on are stored under one id; the answer must validate against exactly the staged questions (none or a bad one leaves the turn waiting, never coerced), is folded into the paused run through a one-shot channel, and the run resumes; a follow-up question raised while resuming is staged the same way. Only the session that staged a batch can resolve it. The answer can instead be handed to the ordinary turn and the paused run dropped.

- **Import:** `@buildaharness/runtime`: `AskClarification`, `createAskClarification`, `OneShotAnswerChannel`
- **Types:** `AskPendingState`, `AskPendingStore`, `AskHandOff`, `AskClarificationPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: `ask-pending:<id>`, through the store
- **Ports it needs:** `store` (AskPendingStore, required): Where staged batches are kept.
- **Failure:** reports. Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.
- **Limits:** The classification, plan and fact types kept with a batch, the harness resume and the shape of every result are the app's (ports). Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createAskClarification` | A staging object over the ports: `stageAndRespond` stores the questions and returns the waiting result; `resolvePending` validates the answer, then resumes or hands off. |  |  |

### Usage note

`new AskClarification(ports)` with `stageAndRespond(...)` and `resolvePending(...)`.

- **Effects:** stores a batch under `ask-pending:<id>`, appends the user message, deletes the batch on a valid answer.
- **Failure:** no answer or an answer that does not fit exactly the staged questions leaves the turn waiting; another session gets "not pending".
- **Not covered:** the harness resume and result shapes (ports).

## parts.ask_model

Asks a model one structured question, reads the JSON tolerantly, checks its shape and returns a value. The caller says what happens with no usable answer.

- **Import:** `@buildaharness/runtime`: `askModel`, `ModelAnswerError`
- **Types:** `OnUnusable`, `UnusableAnswer`, `TextModel`, `TextModelOptions`
- **Model calls:** 1, or 2 with retryReminder. **Approval:** none. **Effects:** none
- **Ports it needs:** `client` (ILLMClient, required): The model. `ask` may be given instead.
- **Failure:** caller. onUnusable is required: it returns the value, or 'throw' rethrows a failed call and raises ModelAnswerError for a bad reply. An abort always throws. Statuses: `call_failed`, `unparseable`, `rejected`. Throws: `ModelAnswerError`, `TurnAbortedError`.
- **Limits:** The shape of the output is whatever `read` returns, and the prompt is the caller's: a design needs a data form of `read`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `askModel` | Ask once, or twice with retryReminder. | system: string, input: any, schema?: object, model?: string, history?: array<object>, retryReminder?: string | none |

### Usage note

```ts
const verdict = await askModel({
  client,                          // any ILLMClient; or `ask: (system, user) => Promise<string>`
  system: PROMPT,
  input: { reply, constraints },   // a string is sent as is, anything else as JSON
  schema: SCHEMA,
  read: (parsed) => {              // undefined (or a throw) means "not usable"; null is a value
    const { done } = parsed as { done?: unknown }
    return typeof done === 'boolean' ? { done } : undefined
  },
  onUnusable: { failOpen: () => ({ done: true }) },  // or { failClosed: ... } or 'throw'
  model, onUsage, signal,
})
```

- **Inputs:** also `history` (messages between system and input) and `retryReminder` (ask once more after an unusable reply). With `ask`, there is no `schema`, `model`, `onUsage`, `history` or `retryReminder`.
- **Output:** what `read` returns, or what the `onUnusable` function returns.
- **Effects:** one model call, two with `retryReminder`.
- **Failure:** `onUnusable` is required. The function receives `{ kind: 'call_failed' | 'unparseable' | 'rejected', error?, content? }`. `'throw'` rethrows a failed call's own error, and raises `ModelAnswerError` for a bad reply. A spending-cap or budget error is a failed call: rethrow it from the function if it must not be swallowed.
- **Abort:** `signal` ends the wait and throws `TurnAbortedError`, never the fallback. A backend that ignores the signal still finishes its request.
- **Not covered:** retrying a failed or slow call (wrap the client with `withSideCallPolicy`), streaming, tool calls.

`parseModelJson(text)` is the reading step alone, for streamed or hand-built calls: everything `JSON.parse` accepts gives the same value; otherwise the outermost object or array inside fences or prose; otherwise the original `SyntaxError`.

## parts.assistant_assembly_support

Two decisions the assistant's wiring needs that carry no model call. A write over an existing file is allowed only when the session read the file or wrote it itself, matched by workspace-relative path against entries like `read_file: <path>` and `wrote <path>`; a file that was only listed or run does not count. A memory consolidation run that did not happen (disabled, no audit log, failed) says why and changes nothing without counting; a run that finished is counted, and says either that nothing was proposed or how many proposals wait for the user.

- **Import:** `@buildaharness/runtime`: `sessionKnowsFile`, `consolidationOutcome`
- **Types:** `ConsolidationRunStatus`, `ConsolidationWording`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws; an error of the count goes out unchanged.
- **Limits:** The path rules and the wording are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `sessionKnowsFile` | Whether the session read or wrote the file. | input: object |  |
| `consolidationOutcome` | The outcome of a consolidation run. | status: string |  |

### Usage note

`sessionKnowsFile({ sourcesRead, appliedActions, relative, relativeOf })` (`assistant-assembly-support.ts`) is true when the session read the file (`read_file: <path>`) or wrote it (`wrote <path>`), matched by workspace-relative path; a write over an existing file is refused otherwise. `consolidationOutcome(status, stagedCount, wording)` says why a consolidation run that did not happen (`disabled`, `needs_audit_log`, `failed`) changed nothing, without counting; a finished run is counted and reported as none or as how many proposals wait for the user.

## parts.batch_confirmation

The stored confirmation of a batch turn: when the projection is large, the probed results wait under a key while the person decides, so approving resumes without probing again and declining can still show what was found. Stored unversioned as it always was, or through a versioned format when one is given.

- **Import:** `@buildaharness/runtime`: `createBatchConfirmation`, `BATCH_CONFIRMATION_PREFIX`
- **Types:** `BatchConfirmation`, `BatchConfirmationState`, `BatchConfirmationStore`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the pending confirmation record, through the store
- **Ports it needs:** `config` (undefined, required): Where the state is kept (any `{ get, set, delete }`, a memory adapter fits) and, optionally, the versioned format of the stored value.
- **Failure:** reports. A stored value a given format cannot read completely loads as nothing; without a format the stored value is returned as it is.
- **Limits:** It keeps the state; the decision, the resume and the decline are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createBatchConfirmation` | A confirmation store over a key-value store: save (gives the pending id), load, discard. |  | BatchConfirmation |

### Usage note

`createBatchConfirmation({ store, prefix?, newId?, format? })` keeps what a batch turn needs while the person decides on a large projection: `save(turn, gate)` stores the request and the probed results under `batch-pending:<id>` and gives the id, `load(id)`, `discard(id)`. Without `format` the state is stored as it is, unversioned (the shape Aielia has always stored); with a `defineFormat` format it is written with its version and read through the upgrade steps (a value that cannot be read completely loads as nothing).

## parts.brief_profile

A brief and a writing profile given to a model whenever it writes: fields trimmed and cut, empty ones dropped, terms de-duplicated and capped, the guide as plain lines in the order of the labels, and saved profiles in one settings key that skip unreadable entries and replace by id.

- **Import:** `@buildaharness/runtime`: `cleanField`, `cleanBrief`, `cleanTerms`, `renderStyleGuideLines`, `createProfileStore`, `DEFAULT_MAX_FIELD`, `DEFAULT_MAX_TERMS`
- **Types:** `StyleTerm`, `StyleGuideLabels`, `ProfileStore`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure apart from the settings store; an unreadable saved entry is skipped.
- **Limits:** The field names, labels, wording and the profile schema are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `cleanBrief` | A brief of the listed fields with empty ones dropped, or nothing when none is left. |  | none |
| `cleanTerms` | The terms trimmed, without empty ones or repeats, capped. |  | array |
| `renderStyleGuideLines` | The plain text a model is given, or nothing when neither is set. |  | string |
| `createProfileStore` | Saved profiles in one settings key: load, save (replaces by id) and remove. | key: string | ProfileStore |

### Usage note

A brief (named fields of free text) and a writing profile (voice and terms to use or avoid) given to a model whenever it writes. Fields are trimmed and cut, empty ones dropped, terms de-duplicated ignoring case and capped; the guide is plain lines in the order of the labels; saved profiles live in one settings key, skip unreadable entries and replace by id. The field names, labels and wording are the app's.

## parts.build_model_input

The one way an item becomes model input: the permission gate is asked, then the item is rendered and wrapped.

- **Import:** `@buildaharness/runtime`: `buildModelInput`
- **Types:** `ReadDecision`, `ReadGate`, `ModelInput`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A refused item comes back with ok false and no text. A gate or renderer that throws propagates.
- **Outside text:** [{"field":"text","wrapped":true}]
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `buildModelInput` | Gate, render, wrap. | item: any | ok: boolean, text?: string, reason?: string |

### Usage note

```ts
const injection = await judgeInjection(page, client, { onUnusable: { failOpen: () => ({ flagged: false }) } })
const forModel = wrapUntrusted(withInjectionWarning(page, injection))
```

- `wrapUntrusted(text)` puts the text between `<untrusted_external_content>` tags and neutralises any such tag inside it. `defangUntrustedTags(text)` does only the second. Cannot fail.
- Tell the model what the tags mean: put `UNTRUSTED_CONTENT_PROMPT`, or your own wording, in its system prompt. The wrapper alone does nothing, and neither is a guarantee: an effect proposed after reading outside text still needs its own check.
- `judgeInjection(text, client, { onUnusable, model?, onUsage?, signal? })` is one model call. No word lists. An answer without a boolean `flagged` is unusable. It reports only.
- `withInjectionWarning(text, detection)` prefixes a warning to flagged text; the text is kept.

###### May a model read this

```ts
const input = buildModelInput(
  message,
  (m) => (allowed(m) ? { ok: true } : { ok: false, reason: 'excluded' }),
  (m) => `Subject: ${m.subject}\n\n${m.body}`,
)
if (input.ok) prompt.push(input.text)   // already wrapped
```

A refused item is never rendered and yields no text. A gate or renderer that throws propagates. The gate is synchronous: load stored settings first. The part guards only what goes through it; an app that wants a single choke point enforces that itself (Aielia Email does, with a source-scan test).

## parts.call_support

Small mechanics around the model calls and page reads of a service: a model client that remembers the message of the last error it raised, a wait that ends at once when a stop is signalled, reading the pages a message pointed to with each failure kept with its reason, and a saved text setting with a fallback.

- **Import:** `@buildaharness/runtime`: `rememberErrors`, `raceStop`, `readReferencePages`, `savedText`
- **Types:** `ReferencePages`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A page that cannot be read is listed with its reason; a model error is rethrown after it is noted. Statuses: `reason`.
- **Limits:** A stop does not cancel the work, it only stops waiting for it.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `rememberErrors` | The client with every error of a call noted before it is thrown again. |  | ILLMClient |
| `raceStop` | The work's result, or 'stopped' as soon as the signal aborts; the work itself finishes in the background. |  | none |
| `readReferencePages` | The pages read, each cut to a length, and the ones that could not be read with why. | urls: array<string> | ReferencePages |
| `savedText` | A saved text setting, or the fallback when it is missing or blank. | key: string, fallback: string | string |

### Usage note

Small mechanics around the model calls and page reads of a service: a model client that remembers the message of the last error it raised (the error still reaches the caller), a wait for work that ends at once when a stop is signalled (the work finishes in the background), reading the pages a message pointed to with each failure kept with its reason, and a saved text setting with a fallback.

## parts.capped_client

A model client with a spending cap in dollars and a record of what each type of call cost.

- **Import:** `@buildaharness/runtime`: `createCapMeter`, `createCappedClient`, `textModelOf`, `withCallType`, `callTypeByOpening`, `UnpricedModelError`, `SpendCapReachedError`, `createSpendMeter`, `withSpendCap`, `estimateInputTokens`, `withEstimatedInput`
- **Types:** `CapMeter`, `CallType`, `UnpricedPolicy`, `SpendMeter`, `TextModelOptions`
- **Model calls:** 0 itself; it counts and refuses the calls made through it. **Approval:** none. **Effects:** reversible; stores: spend total and totals by type, under two settings keys
- **Ports it needs:** `store` (SettingsStore, required): Totals survive a restart only with a persistent one.; `inner` (ILLMClient, required): The model client being capped.
- **Failure:** closed. Once the total reaches the cap no call starts. A model with no known price is counted at the highest known price (never as free) and, under `refuse`, refused after its first call. A call in flight is not cut off, and a client that reports no usage is not counted. Throws: `SpendCapReachedError`, `UnpricedModelError`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createCapMeter` | The running total, kept in the settings store. | keys?: object, unpriced?: "refuse" \| "allow" | CapMeter |
| `createCappedClient` | Count every call and start none once the cap is reached. | cachedTypes?: array<string> | ILLMClient |
| `textModelOf` | A client as (system, user, options?) => text. `defaults` and each call's options may carry maxTokens, temperature and signal; only what is given is passed on. |  | TextModel |
| `withCallType` | Name every call made through the client. | callType: string | ILLMClient |

### Usage note

```ts
const meter = await createCapMeter(store, { backend, model }, { keys: { total: 'app:spent-usd', byType: 'app:spent-by-type' } })
const llm = createCappedClient(client, meter, { getCapUsd: () => settings.capUsd, classify: (m) => callTypeByOpening(m, TYPES)?.id ?? 'chat', cachedTypes: ['chat'] })
await askModel({ client: withCallType(llm, 'support'), ... })   // the caller names the call
const model = textModelOf(llm, { temperature: 0, maxTokens: 2048 }) // (system, user, options?) => text, for code that must not hold a client
meter.spentUsd(); meter.byType(); meter.unpricedModels()
```

- **Text model:** `TextModel` is `(system, user, options?) => text`; `options` is `{ maxTokens?, temperature?, signal? }`. `textModelOf(client, defaults?)` passes what is given (the call's options win over `defaults`) and nothing otherwise. A function of two parameters is still a `TextModel`; `askModel` and `judgeBatch` pass their `signal` as `options.signal`.
- **Ports:** a `SettingsStore` (totals survive a restart), and the app's call types. The part knows none.
- **Call type:** the name from `withCallType` wins; else `classify`; else the call counts in the total only.
- **Failure:** once the total reaches the cap no call starts, with `SpendCapReachedError`. A call already running is not cut off, so the total can pass the cap by what is in flight.
- **Unknown price:** under `unpriced: 'refuse'` (default) a model with no known price is refused with `UnpricedModelError` (a `SpendCapReachedError`) while a cap is set. This is learnt from the first call, which goes through, and is not saved across restarts. Until then, and under `'allow'`, its calls are counted at the highest price in the table (never $0), so the cap still trips, early at worst; show `unpricedModels()`. The claude CLI is exempt.
- **Not counted:** a client that reports no usage at all.
- **Not this:** a per-session limit checked before each turn is `checkSpendCap` / `addTurnToSpend`.

## parts.capture_turn

One turn of chat-held state: what a message adds (comments, decisions, corrections) is read by the app's own step and stored per text; a message that cannot be placed is held until the person says which text; the system prompt gets the record, the text (clipped, wrapped as outside content when asked), the ideas, the style, the sources and what is still open, in a fixed order. A failure of any kind gives the not-captured note, so an assistant cannot claim something was saved that was not. Also a port backed by a key-value memory.

- **Import:** `@buildaharness/runtime`: `captureAndStore`, `recordMessage`, `buildCaptureContext`, `createMemoryCapturePort`, `captureContextSource`
- **Types:** `CapturePort`, `CaptureTurnStatus`, `CaptureOutcome`, `CaptureSteps`, `CaptureWords`, `CapturedMessage`, `KeyValueMemory`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `port` (CapturePort, required): Storage for the state, the active text, the held changes and the texts shown to the model.
- **Failure:** reports. A failed capture is a not-captured status and note; only a failure of the port itself throws from captureAndStore. Statuses: `not_captured`.
- **Limits:** The reading of a message (a model call), the state and the words are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `captureContextSource` | The turn context of a port, its words and its steps, as one source. |  | none |
| `captureAndStore` | The state, active text and note after storing what the message adds. | message: string, now?: string | none |
| `recordMessage` | Only the recording half; never throws. | message: string, now?: string | none |
| `buildCaptureContext` | The text to append to the system prompt; never throws. | message: string, now?: string | string |
| `createMemoryCapturePort` | A port over a key-value memory. |  | none |

### Usage note

`captureAndStore`, `recordMessage`, `buildCaptureContext`, `createMemoryCapturePort` (`capture-turn.ts`) are one turn of chat-held state: what a message adds (comments, decisions, corrections) is read by the app's own step and stored per article; a message that cannot be placed is held until the person says which article; the system prompt gets the record, the article text (clipped, wrapped as outside content when asked), the ideas, the style, the sources and what is still open, in that order. A failure of any kind gives the not-captured note, so an assistant cannot claim something was saved that was not. The port, the steps and the words are the app's (`CapturePort`, `CaptureSteps`, `CaptureWords`).

## parts.change_log

Makes a change, logs it first, and undoes it. Undo never overwrites an item that changed since.

- **Import:** `@buildaharness/runtime`: `createChangeLog`, `adapterLogStore`, `fileLogStore`, `chatUndoCodec`, `undoKind`
- **Types:** `Subject`, `ChangeEntry`, `LogRecord`, `ChangeLogStore`, `ChangeLog`, `ChangePreview`, `ChangeResult`, `UndoPreview`, `UndoOutcome`, `UndoRefusal`, `FileLogOptions`, `ChatUndoCodecOptions`
- **Model calls:** 0. **Approval:** caller. **Effects:** reversible; stores: the items of the subject; the log, which holds their prior content
- **Ports it needs:** `subject` (Subject, required): What an item is; parts.file_changes has one for text files.; `store` (ChangeLogStore, required): Keeps the log.; `adapter` (MemoryAdapter, optional): For adapterLogStore.; `fs` (FsBackend, optional): For fileLogStore.
- **Failure:** reports. Refusals and conflicts are results. Nothing is written if the change cannot be logged. record throws if it cannot store. Statuses: `partial`, `nothing`, `needs_confirmation`, `over_ceiling`, `failed`, `changed_since`, `not_found`, `already_undone`, `in_progress`, `unsettled`.
- **Limits:** The subject is code. `confirmed` is only asked for above one item. One process.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createChangeLog` | The log of one kind of thing. | kind: string, ceiling?: number | ChangeLog |
| `createChangeLog` | What would change. | wanted: array<object> | rows?: array<object>, unchanged?: array<string>, missing?: array<string>, overCeiling?: boolean, needsConfirmation?: boolean |
| `createChangeLog` | Make the previewed change. | preview: object, label: string, confirmed?: boolean | status: "applied" \| "partial" \| "nothing" \| "needs_confirmation" \| "over_ceiling" \| "failed", record?: object, failed?: array<object>, error?: string |
| `createChangeLog` | Log effects done elsewhere. | entries: array<object>, label: string, notUndoable?: array<object> | actionId?: string, kind?: string, label?: string, at?: string, status?: string, entries?: array<object>, notUndoable?: array<object> |
| `createChangeLog` | What an undo would restore. | actionId: string | label?: string, restorable?: array<object>, conflicts?: array<object>, unchecked?: array<string>, refused?: "not_found" \| "already_undone" \| "in_progress" \| "unsettled" |
| `createChangeLog` | Restore. | actionId: string | restored?: array<string>, conflicts?: array<object>, refused?: "not_found" \| "already_undone" \| "in_progress" \| "unsettled" |
| `createChangeLog` | Records, newest first. |  | array |
| `createChangeLog` | The newest record that can be undone. |  | actionId?: string, kind?: string, label?: string, at?: string, status?: string, entries?: array<object>, notUndoable?: array<object> |
| `adapterLogStore` | The log over a memory adapter. | prefix: string, retain: number | ChangeLogStore |
| `fileLogStore` | The log as one JSON file per record, newest kept; encode and decode give it another shape. | dir: string, retain: number | ChangeLogStore |
| `chatUndoCodec` | The decode and encode pair for Chat's `.undo-log` entries, byte for byte. Not yet used by an app. | formatVersion?: number |  |
| `undoKind` | Undo as an approved action; payload {actionId}. |  | ActionKind |

### Usage note

```ts
const log = createChangeLog({
  kind: 'file', subject: fileSubject(fs, root), ceiling: 200,
  store: adapterLogStore(adapter, { prefix: 'changes:', retain: 20 }),
})
const preview = await log.preview([{ id: 'a.txt', next: () => 'new text' }])
const done = await log.apply(preview, { label: 'write a.txt', confirmed: true })   // confirmed: needed above one item
await log.undo((await log.latestUndoable())!.actionId)
```

- **Subject:** `read`, `write` (a result per change), `same`; optionally `halfway`, for a write of several steps whose own half-done state a later undo may continue from. `null` means "does not exist".
- **Apply:** rows that changed since the preview are left alone and reported. The record is stored as `applying` before the write; if it cannot be stored, nothing is written. A failed write logs whatever did change.
- **Undo:** an item that changed since is never overwritten; it is reported (`changed_since`, `not_found`, `failed`). Items already as they were count as restored, so a cut-off undo can be run again. A refusal is returned in `refused`.
- **Interrupted record:** settled from the current state when next listed or undone. One that cannot be read stays `applying`.
- **Effects done elsewhere** (a shell command): `workspaceSnapshot` before and after, `snapshotEntries`, then `log.record`. Entries marked `unchecked` are restored without the changed-since check, and the preview names them.
- **As an approved action:** `undoKind(log)`, payload `{actionId}`.
- **Data kept:** records hold prior content. Delete-all must call the store's `clear()` or clear the adapter. Retention counts every kind sharing a prefix.
- **Limits:** one process. Another writer between the last check and the write is not detected. `fileSubject` refuses a file that is not text: write it another way and `record` it as not undoable.

## parts.chat_action_tools

The executors of a workspace assistant's tools: read_file, list_directory, write_file (only staged; the file's final newline is kept), run_shell_command (cwd resolved and checked; only staged) and send_email (arguments checked; only staged). Every check runs on the call's own concrete arguments, whatever the person's message said. A read that finds nothing is a typed not-found answer, not a tool fault.

- **Import:** `@buildaharness/runtime`: `executeFileTool`, `executeShellTool`, `executeEmailTool`, `readCurrentFileContent`, `resolveAndVerify`, `ToolNotFoundError`
- **Types:** `WorkspaceToolsContext`, `StageAction`, `FileToolResult`, `ShellToolResult`, `EmailToolResult`, `EmailToolPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: reads workspace files; writes nothing but the staged record through `stage`
- **Ports it needs:** `ctx` (WorkspaceToolsContext, required): The workspace files.
- **Failure:** closed. Throws on a path outside the workspace, a bad argument, an unknown tool name; a missing file is a ToolNotFoundError. Throws: `Error`, `ToolNotFoundError`, `PathOutsideWorkspaceError`.
- **Limits:** What is staged and how it is applied are the staged-action store and the apply part.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `executeFileTool` | Run one of the three file tools by name. | toolName: string, input: object | none |
| `executeShellTool` | Stage a command after checking its working folder. | toolName: string, input: object | none |
| `executeEmailTool` | Stage an email after checking its arguments. | toolName: string, input: object | none |

### Usage note

`executeFileTool(ctx, stage, name, input)` runs `read_file`, `list_directory` and `write_file` (a read that finds nothing throws `ToolNotFoundError`; a write keeps the file's final newline and is only staged). `executeShellTool` resolves and checks the cwd and stages a command. `executeEmailTool(ctx, stage, { invalid, isAddress, outgoingProblem }, name, input)` checks the arguments and stages an email. Every check runs on the call's own concrete arguments, whatever the person's message said. `stage` is the app's (usually `createChatStagedActions().stage`).

## parts.chat_app_state

The state decisions of a chat screen: the live turn as a reducer (start, progress, token, tool step, end), which entries an undo removes, how an approval or plan card is marked resolved, what a typed message does (ignore, ask for setup, steer a running turn, send), whether a saved setting waits for the running turn, what a declined request does, what to release when a turn ends, the entry a finished turn leaves (reply, stop marker, cards, escalation), the usage total and the order of the health checks.

- **Import:** `@buildaharness/runtime`: `accumulateUsage`, `initialLiveTurn`, `liveTurnReducer`, `resolveEntry`, `removeUndoneEntries`, `restoredEntries`, `decideSubmit`, `splitCommand`, `settingsSaveTiming`, `mergeQueuedSettings`, `declineHandling`, `enqueueMessage`, `planTurnEnd`, `retryFields`, `turnEntryFor`, `isReplyEntry`, `gatherHealthChecks`
- **Types:** `LiveTurnState`, `LiveTurnAction`, `SubmitDecision`, `TurnEndPlan`, `ShownTurnLike`, `ReplyResultFields`, `TurnEntryDraft`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** The entry and card types, the composer and the timers are the surface's; `turnEntryFor` returns the fields of an entry without its id.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `decideSubmit` | What a typed message does once it is known not to be a command: need_setup, ignore, queue (steering a running turn) or send. | message: string, keyMissing: boolean, busy: boolean, steeringEnabled: boolean | string |
| `splitCommand` | The command word and the arguments of a message that starts with a slash word. | message: string | command: string, args: array<string> |
| `declineHandling` | What a declined request does: resume (a staged action must be discarded), defer_record (a message gate, a turn is running) or record. | pendingActionId?: string, turnRunning: boolean | string |
| `liveTurnReducer` | The next live-turn state for one action. |  | none |

### Usage note

The decisions of a chat screen, pure: `liveTurnReducer` (start, progress, token, tool step, end), `resolveEntry`, `removeUndoneEntries` (what an undo takes off the screen), `decideSubmit` and `splitCommand`, `settingsSaveTiming` and `mergeQueuedSettings`, `declineHandling`, `planTurnEnd` (what is released when a turn ends), `turnEntryFor` (the entry a finished turn leaves, without its id), `accumulateUsage`, `gatherHealthChecks`. The screen holds the state and draws it.

```ts
const [live, dispatch] = useReducer(liveTurnReducer<Progress, Step>, undefined, initialLiveTurn<Progress, Step>)
dispatch({ type: 'start', stoppable: true, at: Date.now() })
const draft = turnEntryFor(presentTurnResult(result), message, { result, toolSteps, memoryInjection, defaultEscalationReason })
setEntries((prev) => [...prev, { id: newId(), ...draft } as ChatEntry])
```

## parts.chat_edit_flow

The skeleton of a chat edit: the present text is saved as a version first, the model is asked (the listener hears asking), the answer is dropped when the person stopped the run, a failed answer ends with the app's failed result, else it is applied (applying, with a short note).

- **Import:** `@buildaharness/runtime`: `runChatEdit`
- **Types:** `ChatStage`, `ChatStageHear`, `ChatEditPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (ChatEditPorts, required): The version save, the model question and the apply step.
- **Failure:** reports. A failed answer is the app's failed result; a stop throws what afterAsk throws.
- **Limits:** The question, the apply step and every result shape are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runChatEdit` | The app's result. | savedAs: string | none |

### Usage note

`runChatEdit(savedAs, ports)` (`chat-edit-flow.ts`) is the skeleton of a chat edit: save the present text as a version first, ask (the listener hears `asking`), drop the answer when the person stopped the run, end with the app's failed result on a failure, else apply (`applying`, with a short note). The question, the apply step and the result shapes are the app's.

## parts.chat_history

The conversation so far as the earlier messages of a model call that changes a document, so an instruction like "add the rest of those" can be followed: the newest turns, each clipped, runs by one side joined, the oldest dropped to fit, starting with the person and ending with the assistant. Put before the document so what stays the same from one request to the next stays at the start.

- **Import:** `@buildaharness/runtime`: `chatHistoryMessages`, `CHAT_HISTORY_NOTE`
- **Types:** `ChatTurn`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: no turns is no messages.
- **Limits:** The note added to the system text is in English and the speaker names are fixed.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `chatHistoryMessages` | Alternating user and assistant messages from the turns, within the limits (12 turns, 2,000 characters a turn, 8,000 in all). |  | array |

### Usage note

`chatHistoryMessages(turns)` makes the earlier messages of a model call from `ChatTurn { from: 'you' | 'aielia', text }`: the newest 12 turns, each cut to 2,000 characters, runs by one side joined, ending with the assistant (the person's newest message is the instruction, which the caller adds), the oldest dropped to stay within 8,000 characters and to start with the person. `CHAT_HISTORY_NOTE` is the sentence to add to the instructions of such a call.

## parts.chat_mode

The chat modes Auto, Just answer, Suggest and Change, and where a message goes under each: apply, propose, draft, review or answer. In Auto the app's own reading of the message decides; a forced mode makes no reading call, and anything failed or unclear is an answer, which changes nothing. Also the options of a mode box, from the app's wording.

- **Import:** `@buildaharness/runtime`: `CHAT_MODES`, `chatModeOf`, `chatModeBox`, `routeChatMode`
- **Types:** `ChatModeId`, `ChatOutcome`, `ChatModeValues`, `ChatModeBox`, `ChatRoute`, `ChatRouteRequest`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. A reading that fails or cannot be used is an answer; a stop passes through.
- **Limits:** It does not read the message or make the change: the prompt, the intent values and what each outcome does are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `routeChatMode` | Where one message goes. | mode: "auto" \| "answer" \| "suggest" \| "change" | outcome: "apply" \| "propose" \| "draft" \| "review" \| "answer", reading?: any |
| `chatModeBox` | The options and hints of a mode box. | labels: object, hints?: object, values?: object | options?: array<object>, hints?: object |
| `chatModeOf` | The mode a stored value stands for. | value: string, values?: object | string |

### Usage note

`routeChatMode({ mode, read, outcomeOf })` says where one message goes under the modes Auto, Just answer, Suggest and Change: `apply`,
`propose`, `draft`, `review` or `answer`. `read` (the app's model call, with its own prompt and intent values) runs in Auto only.

```ts
const route = await routeChatMode({ mode, read: () => readWish(message), outcomeOf: (r) => OUTCOME[r.wish] })   // null = stopped
const box = chatModeBox({ auto: 'Decide for me', answer: 'Only talk', change: 'Change the bed' }, hints)
```

A forced mode makes no reading call, Just answer changes nothing, and a failed or unclear reading is `answer`. A `read` that returns
`null` (the person stopped) routes nowhere, and a thrown stop passes through. `chatModeBox` gives a mode box its options from the
app's wording; an app with its own stored value for a mode passes it (`{ change: 'edit' }`) and reads it back with `chatModeOf`.

## parts.chat_session_actions

The header and panel actions of a chat screen around the assistant, over ports: undo the last exchange (the notice clears itself after five seconds; the lines that go are the screen's), clear the conversation and reset what was derived from it, export the transcript when it has something in it, delete everything the browser keeps after a yes, open a panel as loading and then with data, and run one memory-panel action with a busy flag and a reload; what Send does with the composer's text (a command the screen answers, the setup prompt, a steering message while a turn runs, or a turn); and what a declined approval does (resume a staged action, or record the decline now or when the running turn ends). None does anything while the assistant is still starting.

- **Import:** `@buildaharness/runtime`: `undoLastTurnFlow`, `clearConversationFlow`, `exportTranscriptFlow`, `deleteAllDataFlow`, `openPanelFlow`, `memoryPanelActionFlow`, `submitChatMessage`, `declineApprovalFlow`, `UNDO_NOTICE_PENDING`, `UNDO_NOTICE_EXCHANGE`, `UNDO_NOTICE_MS`
- **Types:** `SessionAssistant`, `SessionPorts`, `SubmitPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** irreversible; stores: clearing and deleting erase the conversation or everything the browser keeps, after the screen's yes
- **Failure:** never. A failed memory action still clears the busy flag; deleting goes on when the session cannot be cleared.
- **Limits:** The dialogs, the file download, the state and the panels are the screen's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

`undoLastTurnFlow`, `clearConversationFlow`, `exportTranscriptFlow`, `deleteAllDataFlow`, `openPanelFlow` and `memoryPanelActionFlow` are the header and panel actions of a chat screen around the assistant: undo the last exchange (with a notice that clears itself), end the conversation and reset what the screen derived, export a transcript that has something in it, delete everything the browser keeps after a yes, open a panel as loading and then with data, and run one memory action with its busy flag and reload. `submitChatMessage` is what Send does with the composer's text (a command the screen answers, the setup prompt, a steering message while busy, or a turn) and `declineApprovalFlow` what a declined approval does (resume a staged action, or record the decline now or when the running turn ends). Each does nothing while the assistant is starting.

## parts.chat_staged_actions

Actions a model proposes (write a file, run a command, send an email, undo) kept as files in Chat's record format until the person says yes in the conversation, then applied by id through the shared approve: stage, load, discard, sweep the abandoned (older than 24 hours), and apply, which leaves the record in place when the work throws and refuses an unknown id, another kind, an overlapping apply or a payload edited since staging. New records are version 1 bytes or the version 2 superset while the app's switch says so; both are always read.

- **Import:** `@buildaharness/runtime`: `createChatStagedActions`, `PENDING_ACTION_MAX_AGE_MS`
- **Types:** `StagedActionPayload`, `StagedActionRecord`, `ChatStagedActions`, `ChatStagedActionsOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: files under the workspace's pending-actions folder
- **Ports it needs:** `backend` (FsBackend, required): Where the records live.
- **Failure:** closed. Throws on an unsafe id, an unknown id, a record of another kind, an overlapping apply or an edited payload; what the apply function throws reaches the caller and the record stays. Throws: `Error`.
- **Limits:** What a record does is the app's function. The claim is in this process only: two processes can both claim a record.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createChatStagedActions` | The staged-action store from its options. |  | ChatStagedActions |
| `createChatStagedActions` | Stage an action; returns its id. | workspaceRoot: string, payload: any | id: string |
| `createChatStagedActions` | Approve by id and carry the record out with the given function. | workspaceRoot: string, id: string | none |

### Usage note

`createChatStagedActions({ versionTwo?, dirName?, maxAgeMs? })` keeps the actions a model proposes (a write, a command, an email, an undo) as `<root>/.pending-actions/<id>.json` in Chat's format, until the person says yes. `stage(backend, root, payload)` returns `{ id }` (version 1 bytes, or the version 2 superset while `versionTwo()` is on); `load`, `discard` and `sweep(backend, root, now?)` (records older than 24 hours; a corrupt record is left) do what they say. `apply(backend, root, id, run)` approves by id through the shared approve over the `trusted_by_conversation` kind and calls `run(record)`; what `run` throws leaves the record in place and reaches the caller, and an unknown id, another kind, an overlapping apply or a payload edited since staging throw. What a record does is the app's `run`; see `applyStagedRecord`.

## parts.chat_staged_apply

Carries out one staged action after a yes: a write (path checked again, what was there recorded for undo, then written), a command (cwd checked, workspace snapshots before and after, an undo entry from the difference), an undo (restore and remove; never itself logged) and an email (the outgoing-text check repeated, then the injected transport). A failure to record the undo entry after the action landed is logged and never fails the action, so a second approval cannot repeat it.

- **Import:** `@buildaharness/runtime`: `applyStagedRecord`
- **Types:** `StagedApplyResult`, `StagedApplyOptions`, `StagedApplyPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** irreversible; stores: workspace files; the undo log; the command run and the email sent through the injected ports
- **Ports it needs:** `ports` (StagedApplyPorts, required): The undo log and the outgoing-text check: the app's.; `backend` (FsBackend, required): The workspace files.
- **Failure:** closed. Throws on a path outside the workspace, a missing runner or transport, a malformed record, a failed outgoing-text check, or what the runner or transport throws. Throws: `Error`, `PathOutsideWorkspaceError`.
- **Limits:** Running a command and delivering mail are the injected ports; the part has no Node import.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `applyStagedRecord` | Apply one staged record; gives the record with what the action produced. | workspaceRoot: string, id: string, record: any | none |

### Usage note

`applyStagedRecord({ undo, outgoingProblem?, logError? }, backend, root, id, record, { executeShell?, sendEmail? })` carries a staged record out: a write (path checked again, what was there recorded, the write, then the undo entry; a failure to record the entry is logged and does not fail the write), a command (cwd checked, workspace snapshot before and after, an undo entry from the difference), an undo (restore and remove, the reverted entry deleted, never itself logged) and an email (the outgoing-text check repeated, then the injected transport). The runner and the transport are injected; the part has no Node import.

## parts.chat_turn_run

What a chat screen does around one model turn, over ports: say there is no assistant (with the fields Retry needs), start the live turn, call the assistant with callbacks that feed the live state, the tool steps and the plan tasks, show what the shared presentation made of the result, refresh the plan views, turn a failure into a retryable error entry, and at the end release what was held back while it ran (messages sent mid-turn, declined approvals, settings saved mid-turn, the steering queue), in that order.

- **Import:** `@buildaharness/runtime`: `runChatTurn`, `STARTING_UP_LINE`
- **Types:** `RunTurnRequest`, `RunTurnPorts`, `ChatEntryDraft`, `TurnCapable`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the ports write: the chat entries, the live state and the held-back queues
- **Failure:** never. A failed turn is shown as an error entry the person can retry, and the end-of-turn release runs either way.
- **Limits:** The state, the JSX, the presentation of a result, the wording of an error and the assistant are the screen's and the app's; ports carry them in.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

`runChatTurn(ports, message, request)` is what a chat screen does around one model turn: say so (with the Retry fields) when there is no assistant, start the live turn, call the assistant with callbacks that feed the live state and the plan tasks, show what the shared presentation made of the result, refresh the plan views, turn a failure into an error entry that Retry can send again, and at the end release what was held back while it ran (messages sent mid-turn, declined approvals, settings saved mid-turn, the steering queue). The presentation, the error classification and the screen's state are ports.

## parts.chat_undo_log

The undo log of an app that applies writes and commands after a yes: one flat entry per applied action in Chat's `.undo-log` shape (newest 20 kept across kinds), what a write target holds before it is overwritten (a binary file is not undoable), the entry of a command from its before and after workspace snapshots (only a truncated walk makes it not undoable), and the revert plan of an entry.

- **Import:** `@buildaharness/runtime`: `createChatUndoLog`, `undoWorkspaceDiff`, `UNDO_LOG_MAX_ENTRIES`
- **Types:** `UndoLogEntry`, `SnapshotBeforeWriteResult`, `UndoWorkspaceDiff`, `ChatUndoLog`, `ChatUndoLogOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: files under the workspace's undo-log folder
- **Ports it needs:** `backend` (FsBackend, required): Where the entries live.
- **Failure:** closed. Throws on an unsafe entry id and on a read error other than a missing file; a corrupt stored entry is skipped. Throws: `Error`.
- **Limits:** Entries hold no after-state, so there is no "changed since" check; the shared change log has one.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createChatUndoLog` | The log from its options. |  | ChatUndoLog |
| `createChatUndoLog` | The entries, newest first; a corrupt one is skipped. | workspaceRoot: string | array |
| `undoWorkspaceDiff` | What changed between two snapshots, as an undo entry stores it. | before: any, after: any | none |

### Usage note

`createChatUndoLog({ versionTwo?, retain?, dirName? })` keeps one flat entry per applied action as `<root>/.undo-log/<id>.json` (Chat's shape, newest 20 kept): `record`, `load`, `list` (newest first, corrupt skipped), `remove`, `snapshotBeforeWrite` (what a write target holds now; a binary file is not undoable), `buildShellEntry(actionId, command, before, after)` (only a truncated walk makes it not undoable) and `revertPlan(entry)`. `undoWorkspaceDiff` is the snapshot diff without new content.

## parts.claim_check

Checking a claim against the passages stored for it: one bounded model question, a verdict (supported, partly supported, not supported, contradicted) with a reason, and what the verdict ran on (the claim text and each passage's fingerprint) so a later reader can refuse a verdict that no longer applies. A check that could not run is never a pass, and a claim backed only by the person's own say-so is never fully supported. Passages are shown to the model wrapped as untrusted.

- **Import:** `@buildaharness/runtime`: `checkSupport`, `claimCheckInput`, `checkCurrency`, `effectiveClaimStatus`, `claimReadiness`, `SUPPORT_VERDICTS`
- **Types:** `SupportVerdict`, `CheckSource`, `ClaimCheckResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A model that fails or gives no usable verdict is a not_checked result with a reason; nothing throws. Statuses: `not_checked`, `no_sources`.
- **Limits:** The prompt, the model and the call type are the app's (passed in as `ask`). Finding the claims in a text stays in the app: it is bound to the app's own claim type.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `checkSupport` | Ask the model whether the passages back the claim, and read its answer without trusting it: an unusable one is not checked. | claim: string, context: string | status: "checked" \| "not_checked" \| "no_sources", verdict?: "supported" \| "partly_supported" \| "not_supported" \| "contradicted", reason?: string, fingerprints?: any |
| `claimCheckInput` | What the model is shown: the claim, its context and each source with the passage wrapped as untrusted. | claim: string, context: string | none |
| `checkCurrency` | Whether a stored check still applies: current, not checked (no record or the claim changed) or stale (a source changed or went). | claim: object | string |
| `effectiveClaimStatus` | What a claim's source status may be shown as: a stored verdict counts only while its check is current; otherwise it reads as not checked or stale. | claim: object | string |
| `claimReadiness` | The two counts a version records about its claims: factual claims with no source, and factual claims whose shown status is a doubt (stale, not supported, contradicted, partly supported, never checked). | claims: array | unsourced: number, doubtful: number |

### Usage note

`checkSupport({ claim, context, sources }, ask, { ownKinds })` asks one question with the passages wrapped as untrusted (`claimCheckInput`) and reads the answer: `checked` with the verdict, the reason and the fingerprints it ran on, `not_checked` for a model that failed or gave no usable verdict, `no_sources` when no source has text. A claim backed only by `ownKinds` sources reads `partly_supported`. `checkCurrency(claim, check, sources)` is `current`, `not_checked` (no record, or the claim text changed) or `stale` (a source changed, went or is unreachable). The prompt, the model and the call type are the app's, inside `ask`.


`effectiveClaimStatus(claim, sources)` is what a claim's source status may be shown as (a stored verdict counts only while `checkCurrency` says `current`). `claimReadiness(claims, sources)` is `{ unsourced, doubtful }`: factual claims with no source, and factual claims whose shown status is stale, not supported, contradicted, partly supported or never checked.

## parts.claim_reconcile

Matching the claims a model found in a text with the claims already stored, by rules that keep a person's work safe: a sure match keeps the id, an unsure one is kept and marked for a check, a confirmed claim the model no longer finds is kept and marked, an unconfirmed one that is gone is dropped but reported, a confirmed claim never changes kind, a quote that is not in the text is reported and not stored, and the same stretch of text is never one claim twice. Also reading the model's list of claims, grouping sections so one call stays within a size, and taking out links to records that no longer exist.

- **Import:** `@buildaharness/runtime`: `reconcileModelClaims`, `readModelClaims`, `batchSections`, `dropLinksToMissing`
- **Types:** `ModelClaim`, `StoredClaim`, `ReconcileHooks`, `ReconcileResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a quote that cannot be placed is a result, in unanchored.
- **Limits:** The question to the model is the caller's (askChecked); what a claim is and how a changed wording resets a check are the caller's hooks.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `reconcileModelClaims` | The claims now (in text order) with which were added, matched, flagged, removed and unanchored. | markdown: string | none |
| `readModelClaims` | The model's answer as a list of claims, or nothing when it is not a list. | raw: any, fallback: string | array |
| `batchSections` | Sections in groups of at most a size, a large one alone, groups without text left out. | markdown: string, maxChars: number | array |
| `dropLinksToMissing` | The record without links that end at a record of the type that is not in the live ids. | type: string | none |

### Usage note

`reconcileModelClaims({ markdown, sections, claims, modelClaims }, { editText, create, makeId? })` matches the claims a model found in a text with the stored ones: a sure match keeps its id (changed wording goes through `editText`, which resets what depended on the old wording); an unsure match keeps the claim and sets `needsRecheck`; a confirmed claim the model no longer finds is kept with `needsRecheck`; an unconfirmed one that is gone is dropped and reported in `removed`; the model never changes a confirmed claim's kind; a quote that is not in the text goes to `unanchored`; a quote overlapping one already taken is ignored; the section is the deepest one that holds the position. Result `{ claims, added, matched, flagged, removed, unanchored }`, claims in text order. Generic over the claim and section types (`StoredClaim`). `readModelClaims(raw, kinds, fallback)` reads the model's `{ claims: [{ quote, kind, matchesId, sure }] }` (undefined when it is not a list). `batchSections(sections, markdown, maxChars)` groups sections so one call stays within a size. `dropLinksToMissing(meta, type, liveIds)` takes out links that end at a record of that type that no longer exists. Pure; the question to the model is `askChecked`.

## parts.claim_verify_flow

The order of work when claims are verified, over the app's own steps as ports: a repository is searched first and a claim it does not settle goes on to the web (unless only the repository was asked for, no web is available or a stop was signalled); otherwise claim by claim with a stop honoured between claims and progress reported. A claim with a stored passage is checked against it; one without is searched for, the first pages are read and kept as proposed sources, one check says whether they back it, and if none does they are dropped and the lookup recorded.

- **Import:** `@buildaharness/runtime`: `runVerification`, `verifyClaimOnWeb`
- **Types:** `VerifyFlowEntry`, `VerifyFlowReport`, `VerifyRunPorts`, `VerifyRunOptions`, `LookupOutcome`, `VerifyCheckResult`, `VerifyOnePorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A claim that cannot be checked is an entry with an outcome and a reason; the run itself does not throw for it. Statuses: `reason`.
- **Limits:** How a claim is checked (a model call), where sources are kept and the repository search are the app's ports.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runVerification` | The entries, how many claims are left over and whether the run was stopped. | ids: array<string>, leftOver: number | none |
| `verifyClaimOnWeb` | One claim's entry: the verdict, the pages kept, or why it could not be checked. | claimId: string, pages: number, repoOnly: boolean | none |

### Usage note

The order of work when claims are verified, over the app's own steps as ports. A repository is searched first and a claim it does not settle goes on to the web (unless only the repository was asked for, no web is available or a stop was signalled); otherwise claim by claim with a stop honoured between claims. A claim with a stored passage is checked against it; one without is searched for, the first pages are read and kept as proposed sources, one check says whether they back it, and if none does they are dropped and the lookup recorded.

## parts.claude_cli_client

A model client over the local `claude -p` command: plain calls, and calls where the command runs its own tool loop against a tool server (an MCP server the app names). The process and the loopback socket are ports, so it runs wherever the ports do (Node, or a desktop shell). Before a read-only tool runs, the tool server asks the client's caller through a gate on a loopback port; the gate fails open exactly as the protocol part says. The CLI's own tools stay off, the process runs in a folder with no project files, an abort kills the process, and the call can return an action the tool server staged. For developer testing only: a subscription login may not be used for a product.

- **Import:** `@buildaharness/runtime`: `createClaudeCliClient`, `ClaudeCliClient`
- **Types:** `ProcessRunner`, `ProcessEvents`, `ToolGateHost`, `ClaudeToolSurface`, `ClaudeCliClientOptions`
- **Model calls:** 1. **Approval:** none. **Effects:** reversible; stores: whatever the tool server does (it stages writes, shell commands and mail for approval); network: the model, through the command
- **Ports it needs:** `runner` (ProcessRunner, required): Starts a command with no input and reports its output.; `gate` (ToolGateHost, optional): Listens on a loopback port for the tool gate.
- **Failure:** closed. Rejects with the command's own message when it exits with a failure or cannot start, and when tools are asked for without a tool surface or a gate host. The tool gate itself never fails closed. Throws: `Error`.
- **Limits:** It does not start the tool server or know its tools: the app does. A call with tools has no limit of its own on how long the command runs. Exports to a framework do not carry it yet (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createClaudeCliClient` | The client. | claudePath?: string, cwd: string, model?: string | ClaudeCliClient |
| `createClaudeCliClient` | A plain call. | messages: array<object> | string |
| `createClaudeCliClient` | A call with tools, or a plain call with a fence taken off. | messages: array<object> | content?: string |

### Usage note

`createClaudeCliClient({ runner, cwd, claudePath?, model?, gate?, tools? })` is an `ILLMClient` over `claude -p`. `runner` (`ProcessRunner`) starts the command with no input in `cwd` (a folder with no project files); `gate` (`ToolGateHost`) listens on a loopback port and hands each request line to the part, which answers it. `callChatSync` is a plain call. `callChatStructured` without tools is the same with the fence taken off when `structuredOutput` is asked for; with tools it writes the `--mcp-config` from `tools` (a `ClaudeToolSurface`: `available()`, `workspaceRoot()`, `server()`, `env()` and an optional `afterCall()` that may return a response of its own, such as an action the tool server staged), adds `TOOL_GATE_PORT`, reports each tool call through `onToolStep`, puts each read-only call to `onToolProposal`, and closes the gate when the call ends. An aborted signal kills the process.

- Node ports are in app-node (`createNodeProcessRunner`, `createNodeToolGateHost`); a desktop shell supplies its own runner. The app owns the tool server and its environment.
- For developer testing only, as the app's client. Support in the four frameworks: missing.

## parts.claude_cli_host_client

A model client over the local `claude -p` command for a desktop shell whose native side starts the command, builds its arguments and keeps the tool server: the client asks the host for a plain call or a call with tools, ends a call the person stops, turns an action the tool server staged into the app's own response, and uses the same prompt, reply reading, fence stripping and usage as the other command client. Calls with tools are refused unless the app allows them. For developer testing only: a subscription login may not be used for a product.

- **Import:** `@buildaharness/runtime`: `createClaudeHostClient`, `ClaudeHostClient`
- **Types:** `ClaudeHost`, `ClaudeHostCall`, `ClaudeHostToolOutcome`, `ClaudeHostClientOptions`
- **Model calls:** 1. **Approval:** none. **Effects:** reversible; stores: whatever the tool server does (it stages writes and shell commands for approval); network: the model, through the command
- **Ports it needs:** `host` (ClaudeHost, required): The native side that runs the command.
- **Failure:** closed. Rejects with the host's own error, with an abort error when stopped before it starts, and when tools are asked for without being allowed. Throws: `Error`.
- **Limits:** No tool gate on this side: the host owns the tool server and the loopback gate, so a read-only gate is the host's. Exports to a framework do not carry it yet (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createClaudeHostClient` | The client. | fileTools?: boolean, unavailableMessage?: string | ClaudeHostClient |
| `createClaudeHostClient` | A plain call. | messages: array<object> | string |
| `createClaudeHostClient` | A call with tools, or a plain call with a fence taken off. | messages: array<object> | content?: string |

### Usage note

`createClaudeHostClient({ host, fileTools?, unavailableMessage?, stagedResponse? })` is the same `ILLMClient` for a desktop shell whose native side builds the arguments, starts `claude` and keeps the tool server (so there is no process to start from this side). `host` (`ClaudeHost`) has `runPlain`, `cancel`, `newRequestId` and `runWithTools`; the prompt, the reading of the reply, the fence stripping and the abort rule are the shared protocol. A tool call is refused unless `fileTools`; an action the tool server staged becomes the app's response through `stagedResponse`. chat-ui's Tauri client is this over `invoke`/`listen`. For developer testing only. Support in the four frameworks: missing.

## parts.claude_cli_node

The Node ports of the claude command client: a process runner over node:child_process (no input, piped output, UTF-8 per chunk) and the loopback TCP host of the tool gate (newline-delimited requests, one reply each, a peer that resets is ignored).

- **Import:** `@buildaharness/app-node`: `createNodeProcessRunner`, `createNodeToolGateHost`
- **Model calls:** 0. **Approval:** none. **Effects:** irreversible; network: a loopback port; the command it runs
- **Failure:** closed. Rejects when the port cannot be bound. A start failure goes to `onError`. Throws: `Error`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createNodeProcessRunner` | Starts the command. | command: string, args: array<string>, cwd: string | ProcessRunner |
| `createNodeToolGateHost` | Opens the gate on a free loopback port. |  | ToolGateHost |

## parts.claude_cli_protocol

The protocol of the local `claude -p` command, as pure functions: a transcript as a system prompt and one prompt (earlier turns framed as really said), the argument lists (no built-in tools, only the given MCP server, the prompt after `--`), reading the result (reply, usage with cache tokens counted in, the main model of several), stream-json read a chunk at a time with tool steps reported, the failure message, a code fence taken off a JSON reply, and the answers to the one-line requests of the read-only tool gate. The gate fails open: anything unreadable, missing or thrown is an allow.

- **Import:** `@buildaharness/runtime`: `buildClaudePrompt`, `buildClaudePlainArgs`, `buildClaudeStreamArgs`, `buildClaudeMcpConfig`, `parseClaudeCliOutput`, `primaryModelFromUsage`, `claudeFailureMessage`, `stripJsonCodeFence`, `stripClaudeMcpToolPrefix`, `createClaudeStreamReader`, `answerClaudeToolGate`, `EMPTY_CLAUDE_MCP_CONFIG`
- **Types:** `ParsedClaudeCliOutput`, `ClaudeMcpServer`, `ClaudeStreamReader`, `ClaudeToolGateHandlers`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Reading never throws: a result that is not JSON is the reply. The gate answers allow when it cannot decide.
- **Limits:** It builds and reads text; the process and the socket are the client's ports. Output is read as the runner decodes it, so a character split between two chunks is not rejoined (as before). Exports to a framework do not carry it yet (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `buildClaudePrompt` | The system prompt and the prompt of a transcript. | messages: array<object> | systemPrompt?: string, prompt?: string |
| `buildClaudePlainArgs` | The arguments of a call with no tools and one JSON result. | systemPrompt: string, prompt: string, model?: string | array |
| `buildClaudeStreamArgs` | The arguments of a streamed call with one MCP server. | systemPrompt: string, prompt: string, mcpConfig: string, model?: string | array |
| `buildClaudeMcpConfig` | The `--mcp-config` text for one server named file-tools. | server: object | string |
| `parseClaudeCliOutput` | Reply, usage and model of a result object; text that is not JSON is the reply. | stdout: string | reply: string, usage?: object, model?: string |
| `claudeFailureMessage` | Stderr, else the result of an error object, else the exit code. | stdout: string, stderr: string, code?: number | string |
| `stripJsonCodeFence` | A fence around the whole reply taken off. | content: string | string |
| `createClaudeStreamReader` | Reads stream-json a chunk at a time. |  | ClaudeStreamReader |
| `answerClaudeToolGate` | The reply line to one request line of the tool gate. | requestLine: string | string |

### Usage note

Pure functions for the local `claude -p` command. `buildClaudePrompt(messages)` gives `{ systemPrompt, prompt }`: system messages joined (a fallback text when there are none), earlier turns framed as a block of things really said, a single message bare. `buildClaudePlainArgs` (no built-in tools, no MCP servers, one JSON result) and `buildClaudeStreamArgs` (stream-json, one MCP config, permission prompts skipped) put the prompt after `--` so one starting with `-` is not read as an option; `buildClaudeMcpConfig` writes the config for one server named `file-tools`.

- `parseClaudeCliOutput(stdout)` gives `{ reply, usage?, model? }`: cache tokens are counted inside `inputTokens`, the main model is the one of `modelUsage` with the most input, text that is not JSON is the reply. `claudeFailureMessage(stdout, stderr, code)`: stderr, then the `result` of an error object, then the exit code. `stripJsonCodeFence` takes off a fence around the whole reply only.
- `createClaudeStreamReader(onToolStep?)`: `push(text)` for each chunk, `finish()` for the last `result` line (reads a final line with no newline), `peekResultLine()` for the failure path. A line that is not JSON is skipped.
- `answerClaudeToolGate(requestLine, handlers)` gives the reply line to one request of the read-only tool gate: a proposal `{tool, input}` gets `{decision}`, a result report `{kind:'result'}` is acknowledged, `{kind:'execute'}` gets `{handled, text?, error?}`. It fails open: an unreadable request, no handler, no tool name or a handler that throws all answer `allow` (an execute error is reported to the model, never retried over the real network). Support in the four frameworks: missing.

## parts.cli_app_render

An app session on a terminal: progress while an action runs, and each decision it staged shown and answered, with the changed-meanwhile case handled.

- **Import:** `@buildaharness/app-node`: `runAppJob`, `reviewDecision`, `formatDecision`, `formatDecisionResult`, `formatAppEvent`
- **Types:** `AppJobRun`
- **Model calls:** 0. **Approval:** caller. **Effects:** none; stores: terminal input and output
- **Failure:** closed. A prompt with no answer is a decline. A job never rejects: its failure is printed and returned.
- **Outside text:** [{"field":"(value)","wrapped":false}]
- **Limits:** Names a person sees are shown as the shared parts gave them (already escaped), not escaped again. Questions (session.answer) are not handled.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runAppJob` | Prints the progress of an AppJob until it ends (Ctrl+C stops it softly, then hard), prints a stop or failure, and returns the outcome with the decisions it staged. |  | outcome?: object, decisions?: array<object> |
| `reviewDecision` | Shows a decision and resolves it only on a yes to what was shown; the person may leave items out. Declines with nobody to ask. A changed decision is shown again, up to three times. Prints and returns the outcome. | undoHint?: string |  |
| `formatDecision` | The text a decision is shown as. |  | string |
| `formatDecisionResult` | Lines for the result of an approved file move, an undo, a decline or anything else. | result?: any, undoHint?: string | array |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_args

Parses `app [command] [options] words` strictly, with built-in --help and --version, and writes the help text.

- **Import:** `@buildaharness/app-node`: `parseCommandLine`, `commandLineHelp`
- **Types:** `ArgSpec`, `ArgCommand`, `ArgOption`, `ParsedArgs`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. An unknown option is a result of kind error, never ignored. Statuses: `error`, `help`, `version`, `run`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `parseCommandLine` | Parse the user's arguments (process.argv.slice(2)). | argv: array<string>, spec: object | kind: "help" \| "version" \| "error" \| "run", message?: string, command?: string, options?: object, words?: array<string> |
| `commandLineHelp` | The help text. | spec: object | string |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_commands

A slash-command list: lookup key, help text and the quit words.

- **Import:** `@buildaharness/app-node`: `commandKey`, `formatCommandHelp`, `isQuitCommand`
- **Types:** `CommandSpec`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `commandKey` | The key of a command name. | name: string | string |
| `formatCommandHelp` | The help text. | commands: array<object> | string |
| `isQuitCommand` | Is it exit or quit? | message: string | boolean |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_handlers

The slash-command table of a line-based surface over ports: `/why /layers /sources /steps /plan /help /clear /status /export /undo /undo-action /memory /search /goals /model /project /email /cost /doctor /config /checkpoint`. It decides the route of `/plan` (graph pane or static render, sketch, pending approval, goal tasks), which probes `/doctor` runs for the backend in use, the order of the reads behind `/status`, `/cost` and `/memory`, one confirmation for a staged revert, and that a failed export is reported and not thrown.

- **Import:** `@buildaharness/runtime`: `createCliHandlers`
- **Types:** `CliAssistantPorts`, `CliHandlerDriver`, `CliDoctorPorts`, `CliHandlerPorts`, `CliCommandTable`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the assistant ports change (clear, undo, forget, restore, settings) once per command; one export file per /export
- **Ports it needs:** `ports` (CliHandlerPorts, required): Everything a handler reads or changes: the assistant, the session, the settings store, the file write and the formatters of the app's own types.
- **Failure:** reports. A failed export write is shown as text. A refusal (nothing to undo, usage) is returned text. A port that throws throws; the surface reports it.
- **Limits:** It decides and sequences; the surface reads the line, owns the readline and the process, and supplies the assistant and the formatters of its own trace, plan and usage types.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createCliHandlers` | The dispatch table: each key is a command, each value a handler that takes the words after it. |  | none |

### Usage note

`createCliHandlers(ports)` builds the dispatch table of a line-based surface's slash commands (`/why /layers /sources /steps /plan /help /clear /new /status /export /undo /undo-action /memory /search /goals /model /project /email /cost /doctor /config /checkpoint`). It holds the decisions: the route of `/plan` (graph pane or static render, sketch with the usage priced, the pending approval or the goal tasks), which probes `/doctor` runs for which backend, the order of the reads behind `/status`, `/cost` and `/memory`, one confirmation for a staged revert, an export that fails being reported and not thrown. The surface passes the assistant as a getter (it may be rebuilt after a settings change), `say`, the file write, the terminal size and the formatters, explainers and settings store of its own types.

```ts
const commands = createCliHandlers({ session, say, assistant: () => assistant, driver, sessionId: 'cli', exports: { writeFile, /* ... */ }, doctor, config, layers, /* ... */ })
await commands['/status']!([])
```

## parts.cli_host

The command-line front end of an app: safe output, fail-closed prompts, slash commands, and a loop that handles one input line at a time.

- **Import:** `@buildaharness/app-node`: `createCliHost`, `StartupError`
- **Types:** `CliHost`, `CliHostOptions`, `HostCommand`
- **Model calls:** 0. **Approval:** none. **Effects:** none; stores: terminal input and output
- **Ports it needs:** `input` (undefined, optional): A readable stream (a terminal or a pipe).; `output` (undefined, optional): A writable stream.
- **Failure:** closed. require-tty without a terminal throws StartupError. A prompt with no answer is no, never yes. Throws: `StartupError`.
- **Outside text:** [{"field":"(value)","wrapped":false}]
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createCliHost` | The host. | prompt?: string, nonInteractive?: "decline" \| "require-tty", env?: object | CliHost |
| `createCliHost` | A line, control sequences removed. | text: string |  |
| `createCliHost` | Streamed text, same filter. | text: string |  |
| `createCliHost` | A yes or no; no when nothing can be read. | question: string | boolean |
| `createCliHost` | Tells a typed no from no answer. | question: string | string |
| `createCliHost` | Free text; undefined when nothing could be read. | question: string | string |
| `createCliHost` | A choice; the last option on any other answer. | question: string, options: array<object> | string |
| `createCliHost` | Handle input until it closes or exit/quit. |  |  |
| `createCliHost` | Help text of the commands. |  | string |
| `createCliHost` | Close the host. |  |  |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_line_queue

Handles input lines one at a time, in arrival order.

- **Import:** `@buildaharness/app-node`: `createLineQueue`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** open. A throw goes to onError; the queue goes on.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createLineQueue` | The queue. |  |  |
| `createLineQueue` | Add a line; resolves when it is handled. | line: string |  |
| `createLineQueue` | Resolves when the queue is empty. |  |  |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_non_interactive

Reads whether a run may wait for a person: decline every approval, or refuse to start without a terminal.

- **Import:** `@buildaharness/app-node`: `resolveNonInteractiveMode`
- **Types:** `NonInteractiveMode`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** open. An unrecognised value warns and counts as unset.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `resolveNonInteractiveMode` | The mode of a variable. | env: object, variable: string | string |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_prompter

Yes/no, free-text and choice prompts over a readline interface that fail closed: no answer means no.

- **Import:** `@buildaharness/app-node`: `createPrompter`
- **Types:** `Prompter`, `PrompterOptions`, `PromptSource`, `SelectOption`, `YesNoAnswer`
- **Model calls:** 0. **Approval:** none. **Effects:** none; stores: terminal input and output
- **Ports it needs:** `source` (PromptSource, required): A readline interface.
- **Failure:** closed. Closed or broken input, a second question while one waits, and decline mode all answer no; select gives the last option. Statuses: `none`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createPrompter` | The prompts. | declineNotice?: string, decline?: boolean, pendingAtClose?: "decline" \| "leave" | Prompter |
| `createPrompter` | Yes or no. | question: string | boolean |
| `createPrompter` | Yes, no or none. | question: string | string |
| `createPrompter` | A trimmed line. | question: string | string |
| `createPrompter` | The key of the chosen option; put the safe option last. | question: string, options: array<object> | string |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_render

Shows a runtime job and a staged approval in a terminal, and applies an approval only on a yes to the preview just shown.

- **Import:** `@buildaharness/app-node`: `formatJobEvent`, `runJob`, `formatPending`, `formatApproveResult`, `reviewApproval`
- **Types:** `ReviewOutcome`
- **Model calls:** 0. **Approval:** built_in. **Effects:** irreversible; stores: terminal output; whatever an approved action changes
- **Ports it needs:** `host` (CliHost, required): The terminal.
- **Failure:** reports. No is rejected; no answer leaves the action pending and does nothing; a changed action is shown and asked again (at most three times). Statuses: `approved`, `declined`, `unanswered`, `not_asked`.
- **Outside text:** [{"field":"(value)","wrapped":false}]
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `formatJobEvent` | A job event as a line. | event: object | string |
| `runJob` | Show a job until it ends; Ctrl+C stops softly, twice hard. |  | JobOutcome |
| `formatPending` | A staged action as text. | pending: object | string |
| `formatApproveResult` | An approval result as a line. | result: object | string |
| `reviewApproval` | Show the action as it is now and ask; shown again if it changed. | id: string | decision: "approved" \| "declined" \| "unanswered" \| "not_asked", result?: object, reason?: "unknown" \| "claimed" \| "cannot_be_checked" |

### Usage note

| Part | What it does | Failure |
|---|---|---|
| `createCliHost({ identity, commands?, input?, output?, nonInteractive?, env?, prompt? })` | `print`, `write`, `confirm`, `yesNo`, `ask`, `select`, `serve(handle)`, `help`, `onInterrupt`, `close`. `serve` runs registered commands and passes other lines to `handle`, one at a time, until input closes or `exit`/`quit` | `require-tty` without a terminal throws `StartupError` |
| `createPrompter({ source, say, decline?, isYes?, pendingAtClose? })` | The prompts alone, over a readline interface | no answer is "no": closed or broken input, a second question while one waits. `select` gives the last option |
| `createLineQueue(handle, onError)` | One line at a time, in order | a throw goes to `onError`; later lines still run |
| `resolveNonInteractiveMode(env, variable)` | `decline` or `require-tty`; the host reads `<envPrefix>_NON_INTERACTIVE_APPROVAL` | another value warns and counts as unset |
| `stripTerminalControls`, `oneLine`, `indentBlock` | Make untrusted text safe to show. The host's `print` and `write` filter already | none |
| `parseCommandLine(argv, spec)`, `commandLineHelp(spec)` | `app [command] [options] words`, with `--help` and `--version` | an unknown option is `{ kind: 'error' }` |
| `CommandSpec`, `commandKey`, `formatCommandHelp`, `isQuitCommand` | A slash-command list and its help text | none |
| `runJob(host, job)`, `formatJobEvent` | Shows a runtime job; Ctrl+C stops softly, twice hard | a failed job prints its message |
| `reviewApproval(host, approvals, id)`, `formatPending`, `formatApproveResult` | Shows a staged action as it is now and applies it on a yes to that preview | no: rejected. No answer: left pending. Changed: shown and asked again |
| `runAppJob(host, job)`, `reviewDecision(host, session, decision)`, `formatDecision`, `formatDecisionResult`, `formatAppEvent` | The same for a runtime app session: `runAppJob` prints progress of an `AppJob` and returns `{ outcome, decisions }`; `reviewDecision` shows a `Decision`, lets the person leave items out, and resolves it only on a yes | no or no answer: declined. Changed: the new decision is shown, up to three times. Names are shown as the parts gave them (already escaped) |

Without `decline`, piped input can answer a prompt that is already waiting (lines read earlier stay commands, never
answers). A script that must never approve sets the mode to `decline`.

`examples/notes-app.ts` is a whole app on these (`src/example-app.test.ts` drives it). There is no `runSession` yet: it
needs the runtime's app-to-screen interface.

## parts.cli_terminal

Makes untrusted text safe to show in a terminal or a page: control sequences removed, one line, indented block.

- **Import:** `@buildaharness/runtime`: `stripTerminalControls`, `oneLine`, `indentBlock`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `stripTerminalControls` | Remove control sequences. | text: string | string |
| `oneLine` | Collapse to one line. | text: string | string |
| `indentBlock` | Indent each line. | text: string, prefix?: string | string |

### Usage note

```ts
const session = createAppSession({
  name: 'app', approvals, jobs,
  actions: { list: { input: z.object({}), stop: 'none', takesMessages: false, run: async (input, ctx) => ... } },
})
const job = session.start('list', {})
job.subscribe(render)                       // progress, text, note, decision, question, done / stopped / failed
const outcome = await job.done              // never rejects
session.resolve(decision.id, { choice: 'approve', fingerprint: decision.fingerprint })
```

- **Import:** from the package root or `@buildaharness/runtime/app`.
- **Also:** `describe`, `tell`, `answer`, `pending`, `resultOf(job)` (the result, or a throw).
- **Effects:** an action calls `ctx.stage(kind, payload)` (a kind of the approval part) and returns. It is never given `approve`. Only `resolve` applies, as a new job. Never offer `resolve` to a model as a tool.
- **Data:** input and results are copied through JSON; a function, Map, Set or Date is refused. Events carry only what a person should see: no prompts or model answers.
- **Failure:** `failed` with `message`, `retryable`, `partial`. Bad input, an unknown or repeated decision, or a changed one runs nothing; a changed one comes with a new `decision` event. A decline calls `onDeclined`.
- **Stop:** as declared. `none` ignores it; `soft` turns a hard stop into a soft one.
- **Messages:** `tell` reaches only actions that take them; unread ones come back in the outcome's `unread`.
- **Kept:** approvals use their store; questions and decisions survive a restart only with persistent stores. Jobs do not.
- **Not covered:** state queries (make them actions), change subscriptions, a transport.

## parts.command_handlers

The slash commands that change settings, decided as view data: `/config` (list, set with a pin and a check, reset after a confirmation that cannot leave settings which will not start), `/layers` (list, switch, reset, pin and cautions), and the typed request for `/memory`, `/model`, `/project` and the program's own arguments. A surface reads the line and draws the returned blocks.

- **Import:** `@buildaharness/runtime`: `runConfigCommand`, `runLayersCommand`, `routeMemoryCommand`, `routeConsolidateCommand`, `parseModelCommand`, `parseProjectCommand`, `parseCliArgs`
- **Types:** `ConfigCommandPorts`, `LayersCommandPorts`, `MemoryRoute`, `ConsolidateRoute`, `ModelCommand`, `ProjectCommand`, `CliCommand`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the settings, through `save`, once per change
- **Ports it needs:** `ports` (ConfigCommandPorts, required): The settings store, the check, the confirmation and the reload.
- **Failure:** reports. A refusal (unknown key, pinned, bad value, would not start, cancelled) is a returned block of text. An error the port does not name is rethrown.
- **Limits:** The commands that read the assistant's state (/memory bodies, /status, /export) and the reading of the line are each surface's own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runConfigCommand` | The text blocks `/config`, `/config set <key> <value>` or `/config reset [key]` shows, after saving and reloading when it changed something. | args: array<string> | array |
| `runLayersCommand` | The text blocks `/layers settings\|on\|off\|reset` shows, after saving and reloading when it changed a choice. | args: array<string> | array |
| `routeMemoryCommand` | What `/memory <words>` asks for, as a typed request. | args: array<string> | none |
| `routeConsolidateCommand` | Whether `/memory consolidate <words>` accepts, dismisses or proposes. | args: array<string> | none |
| `parseModelCommand` | Show the model, or the `/config set model` words. | args: array<string>, current?: string, defaultNote: string | none |
| `parseProjectCommand` | Show, clear or set the active project. | args: array<string>, currentProject?: string | none |
| `parseCliArgs` | Whether the program runs the session, prints the version or help, or updates. | argv: array<string> | none |

### Usage note

```ts
const blocks = await runConfigCommand(['set', 'model', 'x'], { keys, isKey, pinnedBy, listing, parse, validateSet, validateReset, save, confirm, reload, describeError })
await runLayersCommand(['off', 'id'], { choices, listing, withChoice, save, reload, isPinned, warnings, describeError })
routeMemoryCommand(['archive', 'restore', '2'])   // { kind: 'archive_restore', selector: '2' }
parseCliArgs(process.argv.slice(2))               // repl | version | help | update
```

- **What it returns:** `runConfigCommand` and `runLayersCommand` return the text blocks to show, in order (a listing, a usage line, a refusal, the confirmation). The surface prints them; it reads the line and draws, nothing more. `routeMemoryCommand`, `routeConsolidateCommand`, `parseModelCommand`, `parseProjectCommand` and `parseCliArgs` turn the words into a typed request the surface runs against its own memory or settings.
- **Ports:** the settings store (`save`, `reload`, `validateSet`, `validateReset`), `confirm` for a reset, and `describeError`, which names the errors that are the user's to read; any other error is thrown.
- **Effects:** only what the ports do: a save and a reload after a change, one `confirm` before a reset.
- **Failure:** a refusal is a block of text, not an exception. An error `describeError` does not name is rethrown.

## parts.command_outcome

What a chat screen does with a typed slash command and with its first mount, over ports: /why and its siblings, /project, /email and /undo-action are answered on the screen from shared text and never sent to the model (each says whether the message was one, the first that takes it ends it; /plan asks for the goal graph only when no plan is drafted; /project shows its answer, then saves the choice; /undo-action lists or stages a revert for the ordinary approval card), and the mount sequence loads the saved settings, reads the host environment, shows a configuration problem or builds the assistant, brings the stored conversation and a saved plan back, stopping when the screen has gone.

- **Import:** `@buildaharness/runtime`: `explanationCommand`, `projectCommand`, `emailCommand`, `undoActionCommand`, `answerChatCommand`, `mountChatApp`
- **Types:** `CommandAnswer`, `CommandPorts`, `MountPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the ports write: the settings store, the chat entries and the assistant
- **Failure:** never. A port's failure in the mount sequence is warned and the sequence goes on where the screen can work without it; an unreadable host environment or transcript never stops the mount.
- **Limits:** The state, the composer, the entries' shape and the parsing and wording of each command (the shared command modules) are the screen's and the app's; ports carry them in.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

`answerChatCommand(message, ports)` tries the slash commands a chat screen answers itself, in order: `/why` and its siblings (`explanationCommand`), `/project` (`projectCommand`), `/email` (`emailCommand`) and `/undo-action` (`undoActionCommand`); each returns whether the message was one, so the screen sends anything else to the model. The parsing and wording are the shared command modules', passed in as ports; the part decides the order of the calls (the composer is cleared, the answer is shown, then a project choice is saved). `mountChatApp(ports)` is the first mount: load the saved settings, read the host environment, apply them, show a configuration problem or build the assistant, bring the stored conversation and a saved plan back; it stops when the screen has gone.

```ts
if (answerChatCommand(message, commandPorts)) return
void mountChatApp(mountPorts)
```

## parts.command_table

The commands of an app in one table: name, usage, description, aliases, and whether each is on every surface (`both`) or on one (`<surface>-only`, with a reason). A surface's command list, its dispatch keys and the command a typed line runs come from the table, and a check finds repeated names, colliding aliases and missing reasons.

- **Import:** `@buildaharness/runtime`: `dispatchKey`, `commandsFor`, `dispatchKeysFor`, `checkCommandTable`, `matchCommand`
- **Types:** `CommandRow`, `CommandMatch`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. checkCommandTable reports problems and does not throw.
- **Limits:** The handlers are each surface's own; the table says which surface has which command. Help text is made by app-node `formatCommandHelp` from the rows.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `dispatchKey` | The first word of a command name: the key a dispatch table matches on. | name: string | string |
| `commandsFor` | The rows a surface has, in table order. | surface: string | array |
| `dispatchKeysFor` | Every key a surface must handle: command keys and aliases of its rows, once each. | surface: string | array |
| `checkCommandTable` | What is wrong with the table: a repeated name, an alias that is another command's key, a missing reason. Empty when sound. |  | array |
| `matchCommand` | The command a typed line runs (longest matching name, or an alias) with the text after it; nothing for an ordinary message or a partial word. | line: string, surface?: string | row: object, args: string |

### Usage note

```ts
const rows: CommandRow<'cli' | 'gui'>[] = [
  { name: '/clear', usage: '/clear (/new)', description: 'Start over', surfaces: 'cli-only', reason: 'a button does it', aliases: ['/new'] },
  { name: '/why', usage: '/why', description: 'Explain the last turn', surfaces: 'both' },
]
checkCommandTable(rows)             // [] when sound; else repeated names, colliding aliases, missing reasons
commandsFor(rows, 'cli')            // the rows a surface has; help is made from these (app-node `formatCommandHelp`)
dispatchKeysFor(rows, 'gui')        // ['/why']: the keys a surface must handle, aliases included
matchCommand(rows, '/memory forget digest 3', 'cli')   // { row, args: '3' }: longest matching name; undefined for a message
```

- **Surfaces:** `both`, or `<surface>-only` with a `reason` (the table does not check the surface name beyond the type). The surface names are the type parameter.
- **Not covered:** the handlers (each surface runs its own and renders what shared code returns) and help formatting (app-node).
- **Failure:** none. `checkCommandTable` reports; it does not throw.

## parts.comment_ops

The comments, decisions and corrections a person states in chat, per text: a comment is found by id or by the person's label (the latest wins); a decision ends the conflicts its comment was in on both sides; a conflict is always mutual; an op that cannot be applied is reported, never dropped. The merge keeps a change made to the same text in between.

- **Import:** `@buildaharness/runtime`: `findComment`, `applyCommentOps`, `mergeCommentRecords`
- **Types:** `CommentLike`, `CorrectionLike`, `CommentOp`, `CommentOpsRules`, `CommentOpsResult`, `MergeRecords`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** Ids and the stored shapes are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `findComment` | The comment named by id or label. | articleId: string, ref: string | none |
| `applyCommentOps` | The new state with a line per change and per skipped op. | articleId: string, now: string | none |
| `mergeCommentRecords` | What is to be saved put onto what is stored now. |  | none |

### Usage note

`applyCommentOps`, `findComment`, `mergeCommentRecords` (`comment-ops.ts`) keep the comments, decisions and corrections a person states in chat, per article. A comment is found by its id or by the person's label (the latest wins); a decision ends the conflicts its comment was in on both sides; a conflict is always mutual; an op that cannot be applied is reported, never dropped silently. `mergeCommentRecords(current, base, next, ids)` keeps a change made to the same article in between (what was read, what is to be saved, what is stored now). Ids and stored shapes are the app's.

## parts.connection_sharing

Two screens of one app served from the same origin (a chat and a writer) keep their model connections apart. This copies a connection from one to the other once, so a person who set up one is not asked again: the chat page's settings (provider, key or model proxy with its token, page-reading proxy, search key, repository token) into the other screen's own connection, and back. A page that already has its own connection is never touched; a copy is made once (a marker records it, also when the other screen was cleared on purpose). The storage is a key-value port that may throw; nothing here throws into the caller.

- **Import:** `@buildaharness/runtime`: `createConnectionSharing`
- **Types:** `ConnectionSharing`, `ConnectionSharingOptions`, `KeyValuePort`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A store that throws reads as nothing found and writes nothing; no error reaches the caller.
- **Limits:** The keys, the providers and the shape of the chat side are the app's. The part copies a connection; where it is entered and cleared is the screens'.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createConnectionSharing` | Sharing over a key-value port, the keys of the chat side, the other side and the marker, and the providers a direct connection may have. | chatKey: string, otherKey: string, seededKey: string, providers: array<string> | ConnectionSharing |
| `createConnectionSharing` | The connection in a chat page's saved settings, in the other screen's shape; none without a usable key (a proxy needs its address). | chat?: any | none |
| `createConnectionSharing` | The other screen's first start: a copy of the chat page's connection, once. |  | none |
| `createConnectionSharing` | The chat page's first start: a copy of the other screen's connection, only when the chat page has none of its own. |  | none |

### Usage note

```ts
const sharing = createConnectionSharing({ store: localStorage, chatKey: 'app.chat.config', otherKey: 'app.write.connection', seededKey: 'app.settings-shared', providers: ['anthropic', 'openai'] })
sharing.connectionFromChatOnce()   // the other screen's first start: the chat page's connection, copied once (a marker records it)
sharing.seedChatFromOther()        // the chat page's first start: the other screen's connection, only when the chat page has none
sharing.connectionFromChat(saved)  // the connection in a chat page's saved settings, in the other screen's shape
```

A page that already has its own connection is never touched. A store that throws reads as nothing found; no error reaches the caller. The keys and the shape of the chat side are the app's.

- **Outputs:** an `OwnConnection` (provider, key or model proxy address with its token, page-reading proxy, search key, repository token) or nothing; the chat side's settings object, written once.
- **Effects:** reads and writes the key-value store the app gives it, nothing else.
- **Failure:** none reaches the caller; a failing store reads as nothing found.
- Aielia's `shared-settings.ts` is this part with Aielia's keys; the stored values are the bytes it wrote before.

## parts.consent_gate

A gate that shows a notice until the user has accepted this version of it, records the accepted version through a store, and asks again for a new version. A session that cannot be asked (piped input, a browser tab) is never shown it.

- **Import:** `@buildaharness/runtime`: `hasConsented`, `recordConsent`, `runConsentGate`, `createStorageConsentStore`
- **Types:** `ConsentStore`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the accepted version, in the store
- **Ports it needs:** `store` (ConsentStore, required): Where the accepted version is kept.
- **Failure:** closed. A store that cannot be read counts as not accepted; one that cannot be written is ignored, so the notice returns next start.
- **Limits:** The notice text and its version number are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `hasConsented` | Whether the store holds exactly this version; an unreadable store is no. | version: string | boolean |
| `recordConsent` | Record this version with the time; a failing write is ignored. | version: string |  |
| `runConsentGate` | Show the notice if needed, then record it. True when it was shown and accepted. | version: string, canAsk: boolean | boolean |
| `createStorageConsentStore` | A store over a key-value storage such as localStorage: the version is the stored string. | key: string | ConsentStore |

### Usage note

```ts
const store = createStorageConsentStore(localStorage, 'app.termsAccepted')   // or app-node `fileConsentStore(path)`
await runConsentGate({ store, version: TERMS_VERSION, canAsk: isInteractive, show: async () => { /* print, wait for Enter */ } })
```

- **Rule:** the gate is passed when the store holds exactly this version; a new version asks once more. The text is the app's.
- **Effects:** one `write(version, acceptedAt)` after `show` resolves.
- **Failure:** a store that cannot be read counts as not accepted; one that cannot be written is ignored (the gate returns next start). A session that cannot be asked is never shown the notice.

## parts.design_menus

Menus of adjustments a person can ask for in a chat: categories holding aspects with options, offered as "Aspect: option" suggestions, a typed suggestion keeping its aspect (or its aspect with a value of the person's own) and any other words taken as the request, each turned into an ordinary chat message. The menu data and the wording of the message are the app's.

- **Import:** `@buildaharness/runtime`: `createMenus`, `menuItem`, `menuSlug`
- **Types:** `Menus`, `MenuItem`, `MenuWording`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: free words are always accepted.
- **Limits:** The data and words are the app's; the part holds no menu of its own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `menuItem` | One aspect from its label, its options written as "one\|two" and its category and kind. | label: string, options: string, group: string, kind: string | none |
| `createMenus` | The menu rules over a list of items and the words of the messages: find, choices, instruction and fromText. |  | none |

### Usage note

`menuItem(label, "one|two", group, kind)` makes an aspect with an id from its label. `createMenus(items, wording)` gives `find(id)`, `choices(group)` (every option as "Aspect: option"), `instruction(aspect, value, kind)` and `fromText(group, typed)`: typed text that is "Aspect: value" for an aspect of the group keeps the aspect, anything else goes to `wording.free`. The menu data and the wording are the app's.

## parts.doctor

The doctor: a list of checks run in order over ports, each giving pass, warn or fail with a label and a reason, and the plain-text report. Ready checks: an HTTP health endpoint, a command that must run, a folder that must exist, a folder that must be writable. A check that throws becomes a failure.

- **Import:** `@buildaharness/runtime`: `runDoctor`, `formatDoctorReport`, `summarizeDoctor`, `doctorStatus`, `checkHttpHealth`, `checkCommand`, `checkDirectoryExists`, `checkDirectoryWritable`
- **Types:** `DoctorCheck`, `DoctorStatus`, `DoctorItem`, `HttpHealthOptions`, `CommandProbe`, `PathKind`, `WritableBackend`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: a probe file written and removed in the checked folder; network: one GET to the checked address
- **Ports it needs:** `backend` (FsBackend, optional): The files, for the writable check.
- **Failure:** never. Every check returns a result; failures are results, not throws. runDoctor turns a throw from an item into a failure.
- **Limits:** The probes (spawn a process, stat a path) are the platform's; the part only judges what they report.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runDoctor` | Run the items in order and flatten their results; a throw becomes a failure named by the item. | items?: array<object> | array |
| `formatDoctorReport` | One line per check: a tick, a cross with the reason, or a mark for a warning. | checks: array<object> | string |
| `summarizeDoctor` | How many passed, warned and failed, and whether nothing failed. | checks: array<object> | pass: number, warn: number, fail: number, ok: boolean |
| `doctorStatus` | pass, warn or fail for one check. | check: object | string |
| `checkHttpHealth` | GET the address plus /health, hard-timed; healthy when the body says {status: "ok"}. | url: string, display?: string, timeoutMs?: number, path?: string, name?: string | label: string, ok: boolean, detail?: string, warn?: boolean |
| `checkCommand` | A command that must run: ok, exited with a code, not found or timed out, as the probe reports. | label: string | label: string, ok: boolean, detail?: string, warn?: boolean |
| `checkDirectoryExists` | A folder that must exist. | label: string | label: string, ok: boolean, detail?: string, warn?: boolean |
| `checkDirectoryWritable` | A folder that must be writable: writes and removes a probe file. | label: string, dir: string | label: string, ok: boolean, detail?: string, warn?: boolean |

### Usage note

```ts
const checks = await runDoctor([
  { label: 'proxy', run: () => checkHttpHealth(url, { fetch, display: redactUrlCredentials(url) }) },
  { label: 'claude', run: () => checkCommand('claude binary', probe) },
])
console.log(formatDoctorReport(checks))   // "  ✓ ..." / "  ✗ ... — reason" / "  ! ..." for a warning
summarizeDoctor(checks)                   // { pass, warn, fail, ok }
```

- **Effects:** the GET of `checkHttpHealth` and the probe file of `checkDirectoryWritable`; the spawn and the stat are the platform's, passed as probes.
- **Failure:** failures are results (`ok: false` with a reason). A throwing item becomes a failure named by its label.

## parts.documents

The documents of a folder as items a judgement can be run over: a walk with limits, text of plain text, markdown and HTML, and a gate that is asked before a document is read.

- **Import:** `@buildaharness/runtime`: `listDocuments`, `readDocument`, `documentModelInput`, `documentJudgeParts`, `excludingGate`, `escapeFileName`, `unescapeFileName`, `DOCUMENT_DEFAULT_EXTENSIONS`, `DOCUMENT_DEFAULT_SKIP_FOLDERS`
- **Types:** `DocumentRef`, `DocumentText`, `DocumentGate`, `DocumentExtractor`, `DocumentFolder`, `DocumentListing`, `DocumentRead`
- **Model calls:** 0. **Approval:** none. **Effects:** read; stores: files under the folder
- **Ports it needs:** `fs` (FsBackend, required): The folder's files.; `mayRead` (DocumentGate, optional): The permission rule.
- **Failure:** closed. A document that cannot be read is a refusal with a reason, not a throw. listDocuments throws for a backend without stat or a folder that cannot be resolved. A listing that stopped early says so in `truncated`. Throws: `Error`.
- **Outside text:** [{"field":"document","wrapped":false},{"field":"text","wrapped":true}]
- **Limits:** No Word or PDF reader here: give `extractors`. Text files only through the backend; a file with a NUL byte or U+FFFD is `not text`. Links are skipped, so a folder of links lists nothing. HTML is read up to maxHtmlChars. The judge basis is a hash of the document text by default, so any edit within maxChars is noticed (it reads each document once more); basis 'size' compares the file size alone, and then an edit that keeps the size is not noticed. A record kept under one basis is judged again once under the other.
- **Generated by the app generator as:** `step.list_documents` (step, `listDocuments`). A part with no template cannot be used in a design.
- **Support:** langgraph: partial, crewai: partial, mastra: partial, microsoft_agent_framework: partial

| Operation | What it does | Input | Output |
|---|---|---|---|
| `listDocuments` | The documents under the folder, by name, with what was left out and why. Links are never followed. | root: string, extensions?: array<string>, maxFiles?: number, maxDepth?: number, maxEntriesPerFolder?: number, maxFileBytes?: number, maxChars?: number, maxHtmlChars?: number, skipFolders?: array<string>, includeHidden?: boolean | documents: array<object>, skipped: array<object>, truncated?: string |
| `readDocument` | One document as text. The gate is asked first and a refused document is never opened. | root: string, ref: object | ok: boolean, document?: object, reason?: string |
| `documentModelInput` | What a model is shown of one document: its escaped name and text inside the outside-content tags, or a refusal with no text. | root: string, ref: object | ok: boolean, text?: string, reason?: string |
| `documentJudgeParts` | The id, basis, render and readId of a batch judgement over documents. The model is shown the id escaped; readId reads its answer back, so entryId can return the entry's text as it is. Optional second argument { basis: 'content' \| 'size' } (default 'content'): content is a hash of the text the model would see, so any edit is noticed; size is the file size alone. | root: string |  |
| `excludingGate` | A gate that refuses documents by folder name, file name or path prefix. | excluded: array<string> | DocumentGate |
| `escapeFileName` | A name safe to show: backslashes doubled, hidden and reordering characters as \u{..}. | name: string | string |
| `unescapeFileName` | The name a model was shown, read back as the real name. An ordinary name comes back unchanged. | shown: string | string |

### Usage note

```ts
const folder: DocumentFolder = { fs, root, mayRead: excludingGate(['private', 'taxes.txt']), extractors: { '.docx': async (path) => wordText(path) } }
const { documents, skipped, truncated } = await listDocuments(folder)
const r = await judgeBatch(documents, { ...documentJudgeParts(folder), system, listKey, entry, entryId, toRecord }, { ask, store })
const input = await documentModelInput(folder, documents[0]!)   // { ok: true, text } already wrapped, or { ok: false, reason }
```

- **List:** by name, so the same folder gives the same list. Skips, and reports, hidden names, `.git` and `node_modules` and the app's own folders, other extensions (default `.txt .md .markdown .html .htm`; an extractor adds its own), files over `maxFileBytes`, folders deeper than `maxDepth`, and names with `/`, `\` or NUL. Over `maxFiles` or `maxEntriesPerFolder` the listing is `truncated` and says why.
- **Links:** never followed, inside the folder or not, dangling or looping: an entry whose real path is not its own place is skipped. Without `realpath` on the backend this check does nothing. Read checks the path again, so a file swapped for a link after listing is refused.
- **Text:** plain text and markdown as written (byte-order mark, CR and control characters removed); HTML through `htmlToMarkdown` (scripts and styles dropped), read up to `maxHtmlChars` because that reader slows down quadratically on hostile markup. Cut at `maxChars` (`truncated: true`), never in a surrogate pair. A file with U+FFFD or a NUL byte is `not text` (`looksBinary`).
- **Word, PDF:** not read here. Give `extractors[ext] = (path, ref) => text`. chat-ui's `readFileText` (mammoth, pdf.js) works on a browser `File`, so it cannot be passed as is; an extractor reads the bytes itself.
- **Outside content:** every name and text is outside content. `documentModelInput` is the one way to a model: it asks the gate, then reads, then wraps name and text together, with the name escaped by `escapeFileName` (hidden and reordering characters as `\u{..}`). A refused or unreadable document gives a reason and no text.
- **Gate:** `mayRead` is the "may a model read this" rule (`ReadGate<DocumentRef>`), asked before listing and before every read. `excludingGate` refuses by folder name (any level), file name or path prefix, case-folded. Excluded paths still appear in `skipped` for the person; do not send `skipped` to a model.
- **Any source of items:** `judgeBatchFrom(source, spec, options)` lists an `ItemSource` (all pages) and judges what it lists; `documentItemSource(folder)` is the folder as one, and `mailThreadSource` (`@buildaharness/runtime/mail`) is the threads of a mailbox, with `mailJudgeParts` for what a model is shown of one (privacy gate checked again, text wrapped as outside text). For documents the result is the same as `judgeBatch` over the listing.
- **With `judgeBatch`:** `documentJudgeParts(folder)` gives `id` (the relative path), `basis` (the size: an edit that keeps the size is not noticed), `render`, and `readId`. A refused document is a skip with the gate's reason. The model is shown the id escaped, so `entryId` can return the answer's id as it is: `readId` (`unescapeFileName`, the inverse of `escapeFileName`) reads it back before matching, and an id that is not found that way is tried as written. Spread the parts and the answer is matched with no un-escaping in the app. An ordinary name is shown unchanged.
- **Not covered:** reading a binary file's bytes, watching a folder, following links on purpose.

## parts.env_flags

Reads an on/off setting from an environment variable the way every AUDIT_* switch does: on unless switched off (0, false, off, no, disabled), or off unless switched on (1, true, on, yes, enabled). A typo keeps the default.

- **Import:** `@buildaharness/runtime`: `flagDefaultOn`, `flagDefaultOff`, `flagEnv`
- **Types:** `FlagEnv`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws.
- **Limits:** Reads one variable. Settings that a person can change, with sources and cautions, are the features part.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `flagDefaultOn` | A switch that is on unless switched off. | name: string | boolean |
| `flagDefaultOff` | A switch that is off unless switched on. | name: string | boolean |

### Usage note

`flagDefaultOn(name, env?)` is on unless the value is `0`/`false`/`off`/`no`/`disabled`; `flagDefaultOff(name, env?)` is off unless it is `1`/`true`/`on`/`yes`/`enabled`. Any other value keeps the default. `env` is a port; without one the process's own is read (empty in a browser).

## parts.error_classes

What a thrown turn error means to a person: the words to show and whether trying again is worth offering. Patterns are ordered most specific first. A failure to start the model command, a runtime FlowExecutionError (a 401 or 403 means a wrong key on a direct backend and a wrong token on the proxy; a 5xx means unavailable), a host that cannot be reached, and a retryable fallback that carries the underlying message cut to 300 characters.

- **Import:** `@buildaharness/runtime`: `createErrorClassifier`, `MAX_FALLBACK_DETAIL_CHARS`
- **Types:** `ErrorClassification`, `ErrorClassifier`, `ErrorClassifierOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Never throws: anything unrecognised is the retryable fallback.
- **Limits:** The wording for the proxy and the missing command is the app's. Not an audit trail: the underlying message is shown, so do not use it for errors whose text may hold a secret.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createErrorClassifier` | A classifier for one app: `(error, backend?) => { message, retryable }`. The app gives the direct backends and the wording that names its proxy and its command. | directApiBackends: array<string>, missingCommand: string, proxyRejected: string, proxyUnavailable: string, proxyError: string, proxyUnreachable: string | ErrorClassifier |

### Usage note

`createErrorClassifier({ directApiBackends, missingCommand, proxyRejected, proxyUnavailable, proxyError, proxyUnreachable })` gives `(error, backend?) => { message, retryable }`. First match wins: a spawn ENOENT (a filesystem ENOENT is not one), a runtime `FlowExecutionError` (401 or 403 is a wrong key on a direct backend and a wrong proxy token otherwise; 5xx is unavailable and retryable; anything else an error), an unreachable host (`fetch failed`, `failed to fetch`, `networkerror`), then a retryable fallback with the underlying message cut to `MAX_FALLBACK_DETAIL_CHARS`. The fallback shows the underlying message: do not use it where that may hold a secret.

## parts.execution_mode

The mode a turn runs at, named and decided from four facts: a plan cancel handled in place (PLAN), a batch research list (RESEARCH), an approval gate (CONSEQUENTIAL), a trivial turn (FAST), anything else (TOOL), in that order. Each mode has a one-line statement of what it guarantees. A tracing form also reports the mode.

- **Import:** `@buildaharness/runtime`: `EXECUTION_MODE_GUARANTEES`, `classifyExecutionMode`, `classifyAndTraceExecutionMode`
- **Types:** `ExecutionMode`, `ExecutionModeInput`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.
- **Limits:** Pure; what each fact means to the app (what counts as trivial, when approval is needed) is the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `classifyExecutionMode` | The mode for a turn's facts. |  |  |

### Usage note

```ts
classifyExecutionMode({ isPlanCancelBypass, isBatchResearch, isTrivial, requiresApproval })  // 'PLAN' | 'RESEARCH' | 'CONSEQUENTIAL' | 'FAST' | 'TOOL'
```

- **Order:** plan cancel, batch research, approval, trivial, then tool. `EXECUTION_MODE_GUARANTEES` states what each mode promises.
- **Effects:** none; `classifyAndTraceExecutionMode` also calls a trace hook with the mode.
- **Not covered:** deciding the four facts (the app's).

## parts.fact_memory

The rules of a memory of facts about the user, without the storage: the write gate that redacts secrets and holds instruction-shaped claims, the route a candidate takes (durable, pending or session) by mode, a keyed fact replacing the one before it, rendering under a character budget, and an audit log with pre-images that can be undone; then a handoff digest of each conversation with a read-only recall tool over the digests, and a reviewer that, after a turn, proposes what held across turns, has it verified and hands it to the app to stage; then consolidation, one bounded model pass that proposes merges, supersessions and tightenings of the stored facts, plus a rule that proposes archiving a fact whose last sign of use is older than a retention window (it reads timestamps, never text). Proposals are only staged for the user; applying one is the app's write, through the one durable writer and its audit log. Also here: the repository over a key-value store with the transaction that lands several lists at once and the one-writer-at-a-time lock, the transition events (built from the audit entries, scrubbed when a fact is forgotten, replayed to check the log), the undo of one audit entry and the application of one accepted proposal as pure list changes, and the structural reading of a fact (tier it lands in, reliability, status label, migration of an old record). The app supplies the store, the clock and what a fact is made of, and reads the flag that turns consolidation on (it ships off).

- **Import:** `@buildaharness/runtime`: `MEMORY_WRITE_MODES`, `DEFAULT_MEMORY_WRITE_MODE`, `factLine`, `isUnconfirmed`, `withoutBlankKey`, `sameKeyAs`, `admitCandidate`, `excludeInjectedBlock`, `resolveWriteRoute`, `resolveMemoryWriteMode`, `renderFactsBlock`, `planSupersession`, `appendAuditEntries`, `checkUndoable`, `undoGroupMembers`, `withholdForgotten`, `commitDurable`, `mergeFacts`, `sameFact`, `factId`, `DigestStore`, `callDigest`, `writeDigest`, `conversationDigestId`, `endConversation`, `executeRecallTool`, `recallPointerBlock`, `storeDigestReader`, `RECALL_MEMORY_TOOL`, `FactMemoryReviewer`, `FactReviewTrigger`, `digestSystemPrompt`, `InMemoryDigestReader`, `EPISODIC_KEY_PREFIX`, `EPISODIC_INDEX_KEY`, `EPISODIC_CONVERSATION_PREFIX`, `DEFAULT_RETENTION_DAYS`, `DIGEST_SYSTEM_MARKER`, `DEFAULT_FACT_CATEGORIES`, `RECALL_TOOLS`, `RECALL_INDEX_LIMIT`, `RECALL_POINTER_LINE`, `DEFAULT_REVIEW_EVERY`, `MAX_REVIEW_OPS`, `proposeMemoryOps`, `verifyMemoryOps`, `buildUserDigest`, `proposeConsolidationOps`, `findArchiveCandidates`, `CONSOLIDATION_SYSTEM_PROMPT`, `DEFAULT_MEMORY_RETENTION_DAYS`, `MAX_CONSOLIDATION_PROPOSALS`, `MAX_PROPOSAL_TEXT`, `KeyValueFactRepository`, `FactTransaction`, `VersionConflictError`, `createWriteLock`, `eventFromAudit`, `decisionEvent`, `stampEvents`, `appendToEventLog`, `factKey`, `foldDurable`, `formatMemoryEvents`, `certaintyLabel`, `factStatusLabel`, `migrateFact`, `landingTier`, `factReliability`, `knownFactKeys`, `proposalSignature`, `planUndoEntry`, `candidateFromStatedFact`, `planProposalApplication`, `keyOfFactId`, `scrubForgotten`, `trimEvents`, `filterEvents`, `InMemoryEventSink`, `FactMemoryService`, `summarizeMemory`, `activeRemindersView`
- **Types:** `MemoryFactShape`, `FactStorePort`, `AdmitDecision`, `RenderedFacts`, `RenderOptions`, `SupersessionInput`, `AuditEntryOf`, `AuditDraftOf`, `SessionDigest`, `DigestReader`, `ReviewOp`, `VerifiedReviewOp`, `ReviewerMemoryPort`, `ProposalKind`, `ConsolidationProposal`, `ConsolidationState`, `RawProposal`, `ConsolidationInput`, `FactMemoryPorts`, `FactMemoryKeys`, `ServiceFact`, `ServicePending`, `ServiceRejected`, `ConsolidationRunResult`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the app's fact lists, through its store
- **Failure:** reports. The rules do not throw for a fact of the right shape; a missing judgement fails closed (session, not durable). commitDurable throws what the store throws. Throws: `Error`.
- **Limits:** The class FactMemoryService is exported too and is built with `new` (it is not a function, so it has no operation here): the orchestration of the memory over the app's ports (layer 5): record a turn's facts (the gate, an entry-time contradiction check against the stored facts, the uncertain guesses and the rejected ones, retraction and corroboration, keyed replacement, the route by mode), stage a reviewer's operations (a retire of the user's own words is refused, an unsupported one is kept for the session only, an abort before the write leaves nothing), submit a cross-turn candidate through the one entry point, run consolidation (a cost gate before any model call; nothing is applied), accept or dismiss a proposal, confirm or reject a pending guess one by one or by category, undo an audit entry or its group, forget or erase a fact, restore an archived one, load the facts with the prompt block and flush the usage counts. It writes the durable list only through the app's commit port, and runs no model call inside a transaction. Layers 1 to 5: no extraction of facts from a turn (the app builds the candidates), no storage of its own, no tiers (the app names its own) and no classifier (the app supplies the contradiction check and the consolidation proposals).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `admitCandidate` | The write gate for one candidate: admit, keep for the session only, flag for the pending queue, or drop. Never reads the wording; it reads the model's judgement. | candidate: object, gateOn: boolean | action?: "admit" \| "session" \| "flag" \| "drop", fact?: object |
| `resolveWriteRoute` | Where a candidate may land: durable, pending or session, from its source, durable bit and confidence, the mode and the writer. | mode: "auto" \| "staged" \| "user_only", writer: string, fact: object | string |
| `renderFactsBlock` | The facts block for the prompt under a character budget: by tier, then newest; what does not fit is counted. | facts: array<object>, budgetChars: number | block?: string, shown?: array<object>, droppedCount?: number |
| `planSupersession` | What a keyed durable write replaces: the entries to retire, the audit drafts with their pre-images, and the replacement that records what it supersedes. | fact: object, priorLive: array<object>, retiredAt: string, writer: string, turn: string, dedupe: boolean | retired?: array<object>, audits?: array<object>, replacement?: object |
| `appendAuditEntries` | The log after appending drafts with consecutive numbers, rotated but keeping any entry newer than the consolidation watermark. | log: array, drafts: array<object>, at: string, keep: number, watermark: number | array |
| `callDigest` | One bounded model call that writes the handoff digest of a conversation (what it was about, what was done, decided and left open, the next step) and, at the end of a session, the durable statements the user made. It fails closed: a missing secret or instruction judgement, an empty digest or an unusable redaction writes nothing. A secret is replaced by the model's secret-free digest; an instruction-shaped digest is kept but flagged. | messages: array<object>, prior?: any, extractFacts: boolean, digestId: string, sessionId: string | none |
| `executeRecallTool` | The read-only recall tool over the digests: with no id an index of the newest, with an id that digest. Everything recalled is wrapped as untrusted context, and a bad id or a failing reader comes back as an error text, never a throw. | input: any | string |
| `proposeMemoryOps` | One bounded model call over the user's own messages of a session (the injected memory block removed) that proposes what to remember or retire because of what held across turns. Nothing from the assistant's replies is a claim, a single one-off request is not a preference, and a failed call proposes nothing. | transcript: array<object>, injectedBlock: string, existingFacts: array<object>, digests?: array<string> | array |
| `verifyMemoryOps` | One bounded model call that checks each proposed entry against what the user actually said: supported, no broader than they stated, not a one-off turned into a rule. A failed call leaves the entries unchecked. | ops: array, transcript: array, injectedBlock: string, existingFacts: array | array |
| `proposeConsolidationOps` | One bounded model call over the stored facts (each with a ref, text, source and usage counters), the changes since the last pass and the budget; proposes merges (two or more facts that overlap), supersessions (obsolete facts replaced in meaning by another) and tightenings (one fact, fewer words). A proposal that names an unknown or reused ref, or has the wrong shape for its kind, is dropped on its own; at most 50 come back. Nothing is written. A failed or unusable call gives undefined, so the caller changes nothing and retries next time. | facts: array<object>, recentChanges: array<object>, budget: object, model?: string | array |
| `findArchiveCandidates` | The facts to propose archiving: live ones whose last injection (else the time they were stated) is older than the retention window. Reads timestamps only, never text; "injected" means it was in a prompt, which is weaker than used. | facts: array<object>, nowMs: number, windowDays: number | array |
| `summarizeMemory` | The memory view of a session: facts, reminders and pending guesses in full, and the last entries of the experience lists (decompositions, recovery sequences) cut to a preview limit, newest first. | previewLimit: number | none |
| `activeRemindersView` | The reminders not yet done, and the prompt block naming the last few of them (empty when none). | cap: number | none |
| `commitDurable` | The one way the durable list changes: replace it and record the change. | durableKey: string, next: array, drafts: array<object> |  |

### Usage note

The pure rules of a user-facts memory (layer 1 of `parts.fact_memory`), with no clock, ids or storage of their own. `admitCandidate(candidate, gateOn)` is the write gate: with it off the candidate passes unchanged; on, a model-inferred (or non-user-origin) candidate with no complete judgement fails closed to `session`, a secret is replaced by the model's secret-free text or dropped when nothing is left, an instruction-shaped claim is `flag`ged for the pending queue, and a non-user origin never promotes. `resolveWriteRoute(mode, writer, fact)` says `durable`, `pending` or `session` from the fact's source, durable bit and confidence (modes `auto`, `staged`, `user_only`; an unknown mode is the default). `renderFactsBlock(facts, budget, { tierOf, tierPriority })` renders under a character budget by tier, then newest, and counts what did not fit. `planSupersession` says what a keyed durable write retires (same key and project) and returns the audit drafts with pre-images and the replacement. `appendAuditEntries` numbers drafts after the log and rotates it, keeping any entry newer than the consolidation watermark; `checkUndoable`, `undoGroupMembers` and `withholdForgotten` read the log. `commitDurable(port, key, next, drafts, appendAudit)` is the one way the durable list changes. Storage is the app's `FactStorePort` (`list` and `put` by key). Extraction, tiers and the classifier stay in the app. The shared contract is `spec/memory-core.json`.

## parts.fact_memory_facade

The public face of a fact-memory service: the methods an app's memory class would repeat as one-liners over the shared service, the event and audit wiring and the session-edge digests (record facts, stage reviewer operations, load, forget, undo, consolidate and its proposals, the archive, confirm and reject pending entries singly or by category, the status, the event and audit readers and the digest calls). An app extends it with its own types and binds the three parts once. It also gives the read-only snapshots: the archive list, the memory summary (experience lists cut to a preview limit, newest first) and the full export (uncut, with digests, archive, audit log without forgotten pre-images and the governance state), over snapshot ports the app supplies.

- **Import:** `@buildaharness/runtime`: `FactMemoryFacade`
- **Types:** `FactMemoryFacadeParts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the app's fact lists, audit log and event log, through the shared service
- **Failure:** reports. Used before it is bound it throws; every other error is the shared service's, passed through unchanged. Throws: `Error`.
- **Limits:** A class to extend, not a function, so it has no operation here. The app keeps its constructor and ports, the single durable commit point and the audit funnel (a structural test pins both to one place in its text), the on/off switch and the snapshots that read its own experience store. No model call of its own. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

`FactMemoryFacade` is a class an app's memory class extends: the public methods that only delegate to the shared service, the event and audit wiring and the digests (`recordFacts`, `loadFacts`, `forgetFact`, `undoAudit`, `stageReviewerOps`, `runConsolidation`, the proposal and archive methods, `confirmPendingFact`/`rejectPendingFact` and the category forms, `getMemoryStatus`, `getEvents`, `getAuditLog`, `getDurableFacts`, `getKnownFactKeys`, the digest calls, `lastDroppedCount`, `writeCount`). The app's constructor builds `FactMemoryService`, `FactMemoryWiring` and `FactSessionDigests` from its ports and calls `bindFactMemory({ core, wiring, digests, repo, keys, migrate })` once; before that every method throws `fact memory is not bound`. The app's own types ride as type arguments. The single durable commit point and the audit funnel stay in the app's class.

## parts.fact_memory_wiring

The plumbing around a fact-memory service. Transactions: one writer at a time, all writes of an operation land together with the audit log first, events handed to extra sinks only after the commit and only for changes that were stored. Events: numbered (continuing the stored log or the last number handed out, so sinks keep counting when the stored log is off) and kept in a bounded stored log when on. Audit log: appended with consecutive numbers and rotated, keeping every entry newer than the consolidation watermark (read only when the log is long enough to rotate). Readers of both logs. Session-edge digests: one bounded fail-open call at a session end and one before a compaction (a compaction's own summary message is not read again), skipped without a user message and when memory is off, the cost of those calls counted.

- **Import:** `@buildaharness/runtime`: `FactEventTransaction`, `FactMemoryWiring`, `FactSessionDigests`
- **Types:** `FactWiringPorts`, `SessionDigestPorts`, `DigestWritingResult`, `DigestUsage`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the app's fact lists, audit log and event log, through its store
- **Failure:** reports. A sink that throws is ignored; a digest or flush that fails gives null or 0. A transaction rethrows what its task or the store throws. Throws: `Error`.
- **Limits:** The classes are built with `new` (they are not functions, so they have no operation here). The app supplies the store, the write lock, the transaction class, the clock, the keys, the flags and the model call that writes a digest; it keeps its fact type and the single durable commit point (the one place that writes the durable list, pinned by a structural test). No model call of its own: the digest call is the port. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

```ts
const wiring = new FactMemoryWiring({ repo, raw, lock, makeTransaction: (r) => new MemoryTransaction(r), clock, keys, auditKeep, eventsKeep, eventsStored: () => eventsOn() })
const digests = new FactSessionDigests({ isMemoryOff, makeStore, write, end, queueCandidates, summaryHeader })
```

- `FactMemoryWiring.transaction(task)`: one writer at a time (the app's lock), all writes of the task land together with the audit log first (it holds the pre-images), and the events the task collected go to the extra sinks only after the commit.
- `emitEvents` numbers events (continuing the stored log or the last number given, so sinks keep counting while the stored log is off) and keeps them in a bounded stored log when on. `appendAuditEntries` rotates the audit log but keeps every entry newer than the consolidation watermark. `getEvents` and `getAuditLog` read them.
- `FactSessionDigests`: `writeSessionDigest` (session edge) and `flushBeforeCompaction` are fail-open (null / 0), skipped without a user message and while memory is off; the cost of their calls is in `usage`.
- **Not here:** the fact type, the single durable commit point (the app keeps one place that writes the durable list), the flags, the model call that writes a digest.

## parts.failure_hint

What to try after a model call failed, chosen by the backend and never by the wording of the error: the backend that fails when the person is not signed in gets the sign-in hint, every other backend the check-your-key hint. The words are the app's.

- **Import:** `@buildaharness/runtime`: `failureHint`
- **Types:** `FailureHints`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** The words are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `failureHint` | The hint for the backend. | backend?: string, signInBackend?: string | string |

### Usage note

`failureHint(backend, { check, signIn }, signInBackend?)` (`failure-hint.ts`) is what to try after a model call failed, chosen by the backend and never by the wording of the error: the backend that fails when the person is not signed in (`claude-cli` by default) gets `signIn`, every other one gets `check`. The words are the app's.

## parts.features

Feature switches of an app: on/off switches, modes with named choices and bounded numbers, each with a default, who may change it, what it requires and a caution. The value is the operator's environment variable, else the user's saved choice, else the default; a change that is not allowed is refused with a reason.

- **Import:** `@buildaharness/runtime`: `createFeatures`, `resolveFeatures`, `parseFeatureValue`, `featureOn`, `featureMode`, `featureBudget`
- **Types:** `FeatureDef`, `FeatureKind`, `FeatureValue`, `FeatureSource`, `FeatureState`, `FeatureRow`, `FeatureChange`, `FeatureReset`, `Features`, `FeaturesOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the user's feature choices under one settings key
- **Ports it needs:** `store` (SettingsStore, required): Where the user's choices are kept.
- **Failure:** reports. set and reset return ok false with a reason for an unknown feature, a locked, pinned or operator feature, a missing requirement or a value that does not fit. A pin that is not clearly on or off holds a switch off. Definitions that repeat an id, require what does not exist or require each other in a circle throw when built. A store that fails throws. Throws: `Error`.
- **Limits:** A feature can say `requiresWarn` (an off requirement leaves its value and is reported by `warnings`, as Aielia's reasoning layers do) or `follows` another switch (it has no switch of its own). It decides what each feature is; what a feature does is the app's code, which asks featureOn, featureMode or featureBudget. Exports to a framework do not carry features.
- **Generated by the app generator as:** `wiring.features` (wiring, `createFeatures`). A part with no template cannot be used in a design.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createFeatures` | The features of an app over its settings store. | key?: string, env?: object | Features |
| `createFeatures` | Every feature's state, in order. |  | array |
| `createFeatures` | One line per switched-on feature of `requiresWarn` that does nothing because a switch it needs is off. |  | array |
| `createFeatures` | One feature's state. | id: string | id: string, value: any, source: "pinned" \| "user" \| "default", locked: boolean, reason?: string |
| `createFeatures` | Whether a switch is on. | id: string | boolean |
| `createFeatures` | The choice a mode is at. | id: string | string |
| `createFeatures` | The number a budget is at. | id: string | number |
| `createFeatures` | Rows for a settings screen: state, description, caution, who may change it, and why not now. |  | array |
| `createFeatures` | Save the user's choice, or refuse with a reason. A string is read as typed ("on", "gated", "12"). | id: string, value: any | ok: boolean, state?: object, notes?: array<string>, reason?: string |
| `createFeatures` | Remove the user's choice of one feature, or of all. | id?: string | ok: boolean, cleared?: array<string>, reason?: string |
| `resolveFeatures` | The same rule without a store: states from definitions, saved choices and the environment. | persisted?: any, env?: object | array |
| `parseFeatureValue` | Read a typed-in word for a feature, or say why it does not fit. | raw: string | ok: boolean, value?: any, reason?: string |
| `featureOn` | A switch's value in resolved states. | id: string | boolean |
| `featureMode` | A mode's value in resolved states. | id: string | string |
| `featureBudget` | A budget's value in resolved states. | id: string | number |

### Usage note

```ts
const features = createFeatures({ defs: FEATURES, store: settingsStore, env: process.env })
if (await features.on('semantic-compaction')) { /* ... */ }
const change = await features.set('plan-mode', 'gated')   // { ok: false, reason } when refused
const rows = await features.settings()                     // for a settings screen
```

- **Value:** the operator's environment variable (`pinned`) > the user's saved choice (`user`) > the default. A switch is off unless its default is true. States are `{ id, value, source, locked, reason? }`.
- **Kinds:** `switch` (on/off), `mode` (one of `choices`), `budget` (a number between `min` and `max`, optionally whole).
- **Who:** a `who: 'operator'` feature is read only from its variable; a stored value for it is ignored. A `locked` feature always has its default.
- **Requires:** a feature that differs from its default while a switch it `requires` is off reads as its default, with the reason; `set` refuses it. Turning a required switch off is allowed, and the result names the features that now read as off.
- **Never on by accident:** a pin that is not clearly on or off holds a switch off, with the reason; a stored value of the wrong type, a word that is not a choice or a number out of range is ignored, never coerced.
- **Persists** the user's choices as one object under the key `features` of the app's `SettingsStore`. `reset(id?)` removes them.
- **Failure:** `set` and `reset` return `{ ok: false, reason }` for an unknown id, a locked or pinned feature, an operator feature, a missing requirement or a bad value. A failing store throws its own error. `createFeatures` throws for definitions that repeat an id, require what does not exist or require each other in a circle.
- `resolveFeatures(defs, persisted, env)` is the same rule without a store; `featureOn`, `featureMode` and `featureBudget` read a value from resolved states.

## parts.file_app_stores

The four on-disk stores a file-backed assistant keeps under one data folder, one sub-folder each (transcripts, experience, checkpoints, reminders). The folder names are the stored layout that existing installs read, so they are fixed in one place. The file backend is a port.

- **Import:** `@buildaharness/runtime`: `createFileAppStores`
- **Types:** `FileAppStores`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: files under the data folder, through the backend, when the stores are used
- **Failure:** reports. Opening the experience store reads its folder; an error the backend throws is passed through. Throws: `Error`.
- **Limits:** Takes a backend and a folder, so it has no operation here. Which folder, which backend and what is built on top of the stores are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

```ts
const { memory, experienceStore, checkpointStore, reminderStore } = await createFileAppStores(backend, dataDir)
```

The four stores live in the fixed sub-folders `transcripts`, `experience`, `checkpoints` and `reminders` under `dataDir`: that is the layout existing installs read, so it is set here and nowhere else.

## parts.file_changes

Text files as a change-log subject, and snapshots of a workspace to see what a command changed, what undoing it needs (nothing when the walk was truncated; otherwise what to restore and remove, with the paths it could not capture listed), and the revert plan of a flat undo-log entry.

- **Import:** `@buildaharness/runtime`: `fileSubject`, `workspaceSnapshot`, `diffSnapshots`, `snapshotEntries`, `shellUndoOutcome`, `revertPlanOf`, `looksBinary`, `SNAPSHOT_MAX_FILE_BYTES`, `SNAPSHOT_MAX_FILES`, `SNAPSHOT_EXCLUDED_DIRS`
- **Types:** `WorkspaceSnapshot`, `WorkspaceDiff`, `ShellUndoOutcome`, `RevertPlan`, `RevertibleEntry`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: files under the root, through the subject
- **Ports it needs:** `fs` (FsBackend, required): The workspace files.
- **Failure:** closed. The subject reports a failed write per item and refuses a file that is not text. A snapshot too large, or a backend without stat, is marked truncated. Throws: `PathOutsideWorkspaceError`.
- **Limits:** Text only. Writing through the subject alone cannot be undone: use parts.change_log. The snapshot functions only read.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fileSubject` | One text file per id under the root. | root: string | Subject |
| `workspaceSnapshot` | Capture the text files. | workspaceRoot: string | WorkspaceSnapshot |
| `diffSnapshots` | What differs. | before: object, after: object | added?: array<string>, modified?: array<object>, deleted?: array<object>, unsnapshottableChanges?: array<string> |
| `shellUndoOutcome` | Whether a command can be undone from its before and after snapshots, and what to put back. | before: object, after: object | undoable: boolean, reason?: string, added?: array<string>, modified?: array<object>, deleted?: array<object>, unsnapshottableChanges?: array<string> |
| `revertPlanOf` | The files to restore and remove to undo one flat undo-log entry; nothing when it is not undoable. | entry: object | restore?: array<object>, remove?: array<string> |
| `snapshotEntries` | The difference as change-log entries. | before: object, after: object | entries?: array<object>, notUndoable?: array<object> |

### Usage note

```ts
const log = createChangeLog({
  kind: 'file', subject: fileSubject(fs, root), ceiling: 200,
  store: adapterLogStore(adapter, { prefix: 'changes:', retain: 20 }),
})
const preview = await log.preview([{ id: 'a.txt', next: () => 'new text' }])
const done = await log.apply(preview, { label: 'write a.txt', confirmed: true })   // confirmed: needed above one item
await log.undo((await log.latestUndoable())!.actionId)
```

- **Subject:** `read`, `write` (a result per change), `same`; optionally `halfway`, for a write of several steps whose own half-done state a later undo may continue from. `null` means "does not exist".
- **Apply:** rows that changed since the preview are left alone and reported. The record is stored as `applying` before the write; if it cannot be stored, nothing is written. A failed write logs whatever did change.
- **Undo:** an item that changed since is never overwritten; it is reported (`changed_since`, `not_found`, `failed`). Items already as they were count as restored, so a cut-off undo can be run again. A refusal is returned in `refused`.
- **Interrupted record:** settled from the current state when next listed or undone. One that cannot be read stays `applying`.
- **Effects done elsewhere** (a shell command): `workspaceSnapshot` before and after, `snapshotEntries`, then `log.record`. Entries marked `unchecked` are restored without the changed-since check, and the preview names them.
- **As an approved action:** `undoKind(log)`, payload `{actionId}`.
- **Data kept:** records hold prior content. Delete-all must call the store's `clear()` or clear the adapter. Retention counts every kind sharing a prefix.
- **Limits:** one process. Another writer between the last check and the write is not detected. `fileSubject` refuses a file that is not text: write it another way and `record` it as not undoable.

## parts.file_consent_store

A consent store kept in one JSON file: `{ version, acceptedAt }`. A missing, garbled or versionless file reads as none; the folder is made when missing.

- **Import:** `@buildaharness/app-node`: `fileConsentStore`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the consent file
- **Failure:** closed. An unreadable file reads as none. A write that fails throws; `recordConsent` ignores it.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fileConsentStore` | The store: read, write. | path: string | ConsentStore |

## parts.file_move

Moves files inside a folder: staged, shown exactly, applied against the fingerprint of what was shown, logged first, and undone only while each file is as the move left it.

- **Import:** `@buildaharness/runtime`: `createFileMover`
- **Types:** `MoveState`, `MoveRequest`, `MovePayload`, `MoveResult`, `MovePlan`, `FileMoverOptions`, `FileMover`
- **Model calls:** 0. **Approval:** built_in. **Effects:** reversible; stores: files under the folder, by rename; the log
- **Ports it needs:** `fs` (FsBackend, required): The folder's files.; `store` (ChangeLogStore, required): Keeps the log.
- **Failure:** closed. Refused at staging with an error (planMoves reports these per move instead, with the reason): a path outside the folder or through a link, a link, a folder, a missing file, a destination that exists, duplicates, chains, protected folders, an unsafe destination name. At approval: refused when anything changed, not_applied when nothing moved, a result with `failed` when some moves failed. Throws: `Error`, `NotAppliedError`.
- **Limits:** Only approval applies a move: use it through parts.approval, and never offer approve to a model. Files only, never overwriting. A backend without rename is refused. One process. A folder made for a destination is not removed by undo. A move onto a name taken after the last check can replace it on a backend whose rename replaces.
- **Generated by the app generator as:** `decision.file_move` (decision, `createFileMover`). A part with no template cannot be used in a design.
- **Support:** langgraph: partial, crewai: partial, mastra: partial, microsoft_agent_framework: partial

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createFileMover` | The move kind and undo kind for approvals, and the log. The move kind takes {moves: [{from, to}]}; the undo kind {actionId}. | root: string, maxMoves?: number, protectedFolders?: array<string> | FileMover |
| `createFileMover` | Checks wanted moves one by one with the rules staging uses and keeps those that pass, so one bad name does not refuse the rest. Nothing is moved or staged. Moves beyond maxMoves come back in `later`. | requests: array<object> | moves: array<object>, refused: array<object>, later: array<object> |

### Usage note

```ts
const mover = createFileMover({ fs, root, store: adapterLogStore(adapter, { prefix: 'moves:', retain: 20 }), fingerprint: nodeFileFingerprint })
const approvals = createApprovals({ store: fileStore(fs, `${root}/.pending-actions`), kinds: { move: mover.moveKind, undo: mover.undoKind } })
const p = await approvals.stage('move', { moves: [{ from: 'a.txt', to: 'done/a.txt' }] })   // show p.shown; nothing moved yet
const r = await approvals.approve(p.id, p.fingerprint)                                       // applied: { actionId, moved, failed }
const last = await mover.log.latestUndoable()
const u = await approvals.stage('undo', { actionId: last!.actionId })                        // shown as "done/a.txt -> a.txt"
```

- **Staging refuses (throws):** a path outside the folder as text or after links, a link (as source, or in the way of the destination, dangling ones included), a folder, a missing source, a destination that exists (a move never replaces), the same source or destination twice, a destination that is another move's source, a path inside `.git`, `node_modules` or the app's own folders (`protectedFolders`), more than `maxMoves` (default 200), and a destination name with control, hidden or reordering characters, a backslash, a trailing dot or space, or over 255 characters per name.
- **Shown:** `from -> to` for each file, with names escaped (`escapeFileName`), and each file as an item the person may untick. The fingerprint covers every source's content fingerprint, so a file edited, removed or replaced after staging makes `approve` answer `refused: changed`.
- **Applied:** the plan is checked again, the intent is logged before the first rename, then each file is renamed (never copy-and-delete: a backend without `rename` is refused at `createFileMover`). A move that fails is reported in `failed` and the file stays where it was; the rest are kept and logged (`partial`). Nothing moved is `not_applied`.
- **Undo:** `mover.undoKind`, or `mover.log.undo`. A file edited since (by content fingerprint), removed, or moved again is left alone and reported (`changed_since`, `not_found`); so is a move whose original place is now taken (`failed`). A log record is not trusted: both paths are checked again on each read and write.
- **Planning:** staging is all or nothing and throws on the first bad move. `mover.planMoves(requests)` checks each wanted move alone with the same rules, and returns `{ moves, refused, later }`: `moves` is a payload that stages (at most `maxMoves`), `refused` is `{ from, to, reason }` (a bad destination name, a missing source, a link, a destination that exists, a duplicate source or destination, a destination that is another planned file), `later` is what is over the limit. Reasons name files escaped. It moves and stages nothing, and staging checks again. So an app does not copy the mover's name rules.
- **Fingerprint:** default is size and SHA-256 of the text reading, which is exact for text only. For Word, PDF and images pass `nodeFileFingerprint` from app-node (bytes).
- **Limits:** one process. Another writer between the last check and the rename is not detected; where `rename` replaces an existing file, a destination created in that instant can be replaced. Folders made for a destination stay after an undo. Files only. Never offer `approve` to a model.

## parts.file_settings_store

A settings store kept in one JSON file: owner-only, written through a temp file and a rename, writes applied one after the other.

- **Import:** `@buildaharness/app-node`: `fileSettingsStore`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: the settings file
- **Failure:** open. A file that is not a JSON object warns and reads as empty, and the next write replaces it. Other file errors are thrown.
- **Limits:** Values are what JSON keeps. A second process writing the same file is not coordinated with.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fileSettingsStore` | The store: getSetting, setSetting. Writing undefined removes the key. | path: string | SettingsStore |

## parts.fill_empty

Drawing a first version of a sheet of settings from what a model read in a text: only the fields the person has not set are filled, the names filled are returned so they can be shown as drawn, and a sheet is drawn only when nothing is set yet and the text is long enough to describe.

- **Import:** `@buildaharness/runtime`: `fillEmptyFields`, `readText`, `hasWords`, `shouldFillFrom`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure.
- **Limits:** String fields only; the prompt and the model call are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fillEmptyFields` | The record with each empty field set from the model's text, and the names filled. |  | none |
| `hasWords` | Whether a text has at least a number of words. | text: string, min: number | boolean |
| `shouldFillFrom` | Whether to draw the sheet now. | text: string, minWords: number | boolean |

### Usage note

`fillEmptyFields(current, derived, fields)` sets every empty field from the model's text and returns the names it filled; a field with text is kept. `readText`, `hasWords(text, min)` and `shouldFillFrom({ anySet }, text, minWords)` decide when to draw a sheet at all (nothing set, text long enough).

## parts.first_run

The first-run flow as a state machine: list the providers, take a choice, show how to get a key, take the key (cleaned, shape-checked, optionally tested live, three attempts), and give the patch to save. A terminal runs it over a prompt port; a form feeds the same steps.

- **Import:** `@buildaharness/runtime`: `firstRunStart`, `firstRunAnswer`, `firstRunKeyTested`, `runFirstRun`
- **Types:** `FirstRunProvider`, `FirstRunCopy`, `FirstRunOptions`, `FirstRunState`, `FirstRunTurn`, `FirstRunIo`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever `save` writes, once, when a key was accepted; network: one key test, when `testKey` is given
- **Ports it needs:** `io` (FirstRunIo, required): Asking a question, showing a line, testing a key and saving the patch.
- **Failure:** reports. Skipping, giving up after three bad keys and saving are outcomes, not errors. A port that throws throws. Statuses: `skipped`, `no_key`, `saved`.
- **Limits:** Whether to run at all (already configured, not interactive) and the wording are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `firstRunStart` | The opening turn: welcome, provider list and the choice question. |  | state: any, lines: array<string>, ask?: string, testKey?: object |
| `firstRunAnswer` | The turn after the user's answer to the question asked. | state: any, answer: string | state: any, lines: array<string>, ask?: string, testKey?: object |
| `firstRunKeyTested` | The turn after the live key test the last turn asked for. | state: any, result: any | state: any, lines: array<string>, ask?: string, testKey?: object |
| `runFirstRun` | Run the flow to its end over a prompt port. |  | outcome: "skipped" \| "no_key" \| "saved", patch?: any |

### Usage note

```ts
const result = await runFirstRun(
  { providers, copy: { appName, welcome, skipped, noKey: (id) => [...], saved: (name) => [...] }, patchFor: (id, key) => ({ llmBackend: id, apiKey: key }) },
  { ask, log, testKey, save },   // prompt port: a terminal, or a form feeding `firstRunAnswer`
)                                // { outcome: 'skipped' | 'no_key' | 'saved', patch? }
```

- **State machine:** `firstRunStart`, `firstRunAnswer(state, answer)` and `firstRunKeyTested(state, result)` each return `{ state, lines, ask?, testKey? }`: what to show and what to ask next. A form drives them the same way; `runFirstRun` is the loop for a terminal.
- **Rules:** choose a provider (Enter or a number out of range skips), paste a key (cleaned, shape-checked offline, tested live when `testKey` is given), three attempts, then `no_key`. `unverified` lets the user continue.
- **Effects:** `save` is called once with the patch, only on `saved`. Nothing else is written. Whether to run at all (already configured, not interactive) is the caller's decision.
- **Failure:** a throwing port throws.

## parts.gesture_log

State for a touch layout, as plain values: where a dragged sheet settles (closed, half, full), what a horizontal swipe does (archive, later, or nothing under a threshold), a swipe log that undoes the latest swipe, and an approve, edit and skip queue that holds the current item while it is edited.

- **Import:** `@buildaharness/runtime`: `settleSheet`, `swipeOutcome`, `emptySwipeLog`, `applySwipe`, `undoSwipe`, `startTodoFlow`, `currentTodo`, `stepTodoFlow`, `SWIPE_THRESHOLD`
- **Types:** `SheetState`, `SwipeAction`, `SwipeRecord`, `SwipeLog`, `TodoFlowItem`, `TodoFlow`, `TodoFlowStep`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Cannot fail on typed input; a step on an empty queue changes nothing.
- **Limits:** Reversing a swipe at the provider is the caller's; the log only says what to reverse. Touch handling itself is the screen's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `settleSheet` | Where a sheet settles, from the covered fraction (0 to 1) and the release velocity (positive upward). | fraction: number, velocity?: number | string |
| `swipeOutcome` | The action of a horizontal drag: right archives, left sets aside, a short drag nothing. | dx: number, threshold?: number | string |
| `applySwipe` | The log with a swipe added; the undone list is cleared. | log: object, rec: object | done: array<object>, undone: array<object> |
| `undoSwipe` | The log without the latest swipe, and that swipe for the caller to reverse. | log: object | log: object, undone?: object |
| `startTodoFlow` | A queue of items to approve, edit or skip. | queue: array<object> | queue: array<object>, approved: array<string>, skipped: array<string>, editing?: string |
| `stepTodoFlow` | The queue after approve, edit, skip or done-edit; approve and skip move on, edit holds the current item. | f: object, step: "approve" \| "edit" \| "skip" \| "done-edit" | queue: array<object>, approved: array<string>, skipped: array<string>, editing?: string |

### Usage note

```ts
settleSheet(fractionCovered, velocity)        // 'closed' | 'half' | 'full'
swipeOutcome(dx)                              // 'archive' (right) | 'later' (left) | null under 80 px
const { log: next, undone } = undoSwipe(log)  // reverse `undone` at the provider
stepTodoFlow(startTodoFlow(queue), 'approve') // 'edit' holds the item until 'done-edit'
```

- **Effects:** none; every function returns a new value. Reversing a swipe is the caller's.

## parts.git_exclude

Keeps an app's own folders out of a workspace's git repository.

- **Import:** `@buildaharness/app-node`: `excludeFromGit`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the repository's info/exclude
- **Failure:** open. Never rejects: on any error nothing is reported as added.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `excludeFromGit` | Add to info/exclude. | workspaceRoot: string, dirs: array<string>, appName?: string | array |

## parts.goal_thread_record

The record of a new goal thread for the goal tree to mint: the goal text as success criteria and rationale, no tasks, not executing, in the stored key order. An app whose thread has more required fields spreads it and adds them.

- **Import:** `@buildaharness/runtime`: `newGoalThreadRecord`
- **Types:** `NewGoalThreadRecord`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws.
- **Limits:** The thread's stored shape beyond these fields and its validation are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `newGoalThreadRecord` | The thread record for what the goal tree knows of a new thread. | init: any | none |

### Usage note

`newGoalThreadRecord(init)` is the record of a new goal thread for `mintConcurrentReadyThread`, `startThread` and `reconcileSteering`: the goal text as success criteria and rationale, no tasks, not executing, in the stored key order.

## parts.goal_tree

Goals kept as threads with a status, a mode, tasks and links to their siblings, and one focus pointer: the scheduler that gives one thread focus (at most one is ACTIVE), the read view over the record, what a message that arrives mid-task does to the goals (note, later, new goal, cancel), and which goal a message belongs to. The app's goal record type is a parameter; a classifier judges a message's scope and urgency in one model call (an unusable answer queues the message instead of switching tasks, and a correction to the task in flight is always immediate), and its answer is what the steering function takes; when a goal is done, or a turn ends, one model call proposes up to three next steps, each with a confidence that decides whether it is kept, asked about or only shown, built from a bounded summary of the earlier conversation, the steps taken and every other goal. Whether suggestions are on is the app's flag.

- **Import:** `@buildaharness/runtime`: `getActiveThread`, `tasksForGoal`, `readyThreads`, `mintConcurrentReadyThread`, `abandonThread`, `addThreadSuggestions`, `selectActiveThread`, `goalStatusForPlanMode`, `goalThreadFromPlan`, `goalGraphFromPlan`, `forceActivateThread`, `focusThread`, `startThread`, `syncThreadFromTaskGraph`, `classifyThreadVisibility`, `summarizeGoalTasks`, `goalThreadView`, `goalGraphView`, `createGoalTreeStore`, `matchGoalIdentity`, `chooseGoalForMessage`, `reconcileSteering`, `GOAL_MATCH_PROMPT`, `classifyScopeUrgency`, `FAIL_SAFE_CLASSIFICATION`, `proposeGoalNextSteps`, `proposeTurnNextSteps`, `classifySuggestionPromotion`, `suggestionLanguage`, `summarizeNextStepConversation`, `summarizeNextStepGoals`, `summarizeNextStepSources`, `buildNextStepContext`, `MessageInbox`, `createInboxReconciler`
- **Types:** `GoalStatus`, `GoalSiblingRelation`, `GoalMode`, `GoalTaskStatus`, `GoalTask`, `GoalSuggestion`, `GoalThreadBase`, `GoalGraphBase`, `NewGoalThreadInit`, `SchedulerSelection`, `TaskGraphTask`, `GoalThreadVisibility`, `GoalTaskSummary`, `GoalThreadView`, `PlanForGoal`, `GoalThreadFromPlan`, `GoalGraphView`, `GoalTreeStoreOptions`, `GoalTreeStore`, `GoalCandidate`, `GoalIdentityMatchResult`, `SteeringScope`, `SteeringUrgency`, `SteeringDecision`, `ScopeRelation`, `Urgency`, `ScopeUrgencyClassification`, `ScopeUrgencyContext`, `NextStepContext`, `NextStepGoalRecord`, `NextStepSource`, `NextStepThread`, `NextStepDeps`, `SuggestionConfidence`, `SuggestionPromotion`, `NextStepSuggestion`, `SuggestedNextStepNode`, `InboxMessage`, `Delivery`, `InboxReconciler`
- **Model calls:** 0, or 1 for each goal match, steering classification or next-step proposal. **Approval:** none. **Effects:** reversible; stores: one goal record per session in memory and, optionally, a file
- **Ports it needs:** `memory` (MemoryAdapter, required): Where each session's record is kept.; `llmClient` (ILLMClient, required): The model that matches a message to a goal.
- **Failure:** reports. The scheduler, view and reconcile functions return a new record and do not throw on a well-formed one. A failed goal match, an unknown id and an ambiguous answer all mean no match. A failed file write is logged and the memory record is still written. Statuses: `no match`. Throws: `Error`.
- **Limits:** The plan record is the app's, and so is the flag for suggestions. Time and ids come from Date and crypto.randomUUID, so a test fixes them. One writer at a time per session: no lock.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `getActiveThread` | The thread that has focus: found by the pointer, and only when its own status is still ACTIVE. | record: object |  |
| `tasksForGoal` | The tasks of one goal. | record: object, goalId: string | array |
| `readyThreads` | The threads the scheduler could give focus: READY and not being drafted or waiting for approval. | record: object | array |
| `selectActiveThread` | A thread that has focus keeps it; with none, the READY thread that has waited longest gets it; with none eligible nothing changes. | record: object | record: object, activeThreadId: string,null, switched: boolean |
| `forceActivateThread` | Focus on a thread now when it is eligible; otherwise the ordinary selection. | record: object, threadId: string | record: object, activeThreadId: string,null, switched: boolean |
| `focusThread` | The user's switch to a goal: a READY, PAUSED or drafting thread gets focus (a drafting one becomes active) and the one that had it is paused. A BLOCKED, DONE, ABANDONED or focused thread is left as it is. | record: object, threadId: string | record: object, activeThreadId: string,null, switched: boolean |
| `startThread` | A new goal that takes focus at once; the one that had it is paused and linked as a concurrent sibling. The text is cut to one short line. | record: object, description: string | record: object, activeThreadId: string,null, switched: boolean |
| `mintConcurrentReadyThread` | A separate new goal, READY in drafting mode, never given focus; the thread to pause, when ACTIVE, is paused and linked to it. | record: object, description: string, pauseThreadId?: string | threads: array<object>, activeThreadId: string,null, createdAt: string, updatedAt: string |
| `abandonThread` | Marks a thread ABANDONED; it stays in the list as a trail. | record: object, threadId: string | threads: array<object>, activeThreadId: string,null, createdAt: string, updatedAt: string |
| `addThreadSuggestions` | Appends next-step suggestions to a thread, skipping ones it already has (trimmed, any case) and session-only ones. | record: object, threadId: string, suggestions: array<object> | threads: array<object>, activeThreadId: string,null, createdAt: string, updatedAt: string |
| `syncThreadFromTaskGraph` | Copies the task statuses of a run onto a thread by id; the thread is DONE when every task not cancelled is COMPLETE (an empty list is not done). | record: object, threadId: string, taskGraphTasks: array<object> | threads: array<object>, activeThreadId: string,null, createdAt: string, updatedAt: string |
| `goalGraphView` | A read-only view of the record: each thread with its visibility bucket (suggested, done, fresh, carried over), task counts and suggestions; the empty view for none. | record?: object | GoalGraphView |
| `reconcileSteering` | What a message that arrives mid-task does to the goals, given its scope and urgency: note it in the running turn, run it later, make a new goal (with focus at once when urgent and eligible), or cancel the current one. | record: object, message: string, scope: "SAME_TASK" \| "SAME_GOAL_NEW_TASK" \| "NEW_GOAL" \| "CANCEL_CURRENT", urgency: "IMMEDIATE" \| "DEFERRED" | to: "note" \| "later", record?: object, cancelCurrent?: boolean |
| `matchGoalIdentity` | Whether a message continues one of the candidate goals. One model call, only when there is a candidate. | message: string, candidates: array<object>, model?: string, system?: string | matchedGoalId: string,null, ambiguous: boolean |
| `classifyScopeUrgency` | Judges a message that arrives mid-task along two axes: how it relates to the task in flight (same task, new task under the same goal, new goal, cancel) and how urgent it is. One model call. A correction to the task in flight is always immediate; an unusable answer or an unknown value gives same-goal new task, deferred, so the message is queued instead of switching tasks. The answer is what reconcileSteering takes. | message: string, currentGoalDescription: string,null, model?: string | scopeRelation: "SAME_TASK" \| "SAME_GOAL_NEW_TASK" \| "NEW_GOAL" \| "CANCEL_CURRENT", urgency: "IMMEDIATE" \| "DEFERRED" |
| `proposeGoalNextSteps` | Up to three next steps for a goal that is DONE, with the bigger picture when given; each has a confidence that decides its promotion (high kept, medium asked about, low only shown). No call when suggestions are off or the thread is not DONE; a failed call gives an empty list. | thread: object, enabled: boolean, model?: string, bigPicture?: object | array |
| `proposeTurnNextSteps` | Up to three options shown under a reply, each a message the user could send as it is, most confident first; nothing is kept past the turn. No call when suggestions are off or the request or reply is empty. | turn: object, enabled: boolean, model?: string, bigPicture?: object | array |
| `classifySuggestionPromotion` | The promotion for a confidence: high auto, medium pending confirmation, low session only. | confidence: "high" \| "medium" \| "low" | string |
| `suggestionLanguage` | The language the suggestions are written in: English is named when the user's own text has at least two common English words, otherwise the language of the user's messages. | userTexts: array<string> | string |
| `summarizeNextStepConversation` | The last eight user and assistant messages, oldest first, each cut to 500 characters; tool and empty messages are skipped and the exchange being suggested for is dropped. | transcript: array<object>, currentExchange?: object | array |
| `summarizeNextStepGoals` | Every goal thread but the abandoned ones with its tasks (cancelled left out), the focus thread and unfinished ones first, at most eight goals; other goals carry up to three of the next steps already proposed for them. | record: object, focusThreadId?: string | array |
| `summarizeNextStepSources` | The files read and searches made while producing a reply, as "tool path" lines, at most twelve. | sources?: array<object> | array |
| `buildNextStepContext` | The bigger picture for a proposal: bounded conversation, goals and steps, each left out when empty. | transcript?: array<object>, currentExchange?: object, goalGraph?: object, focusThreadId?: string, sources?: array<object> | conversation?: array<object>, goals?: array, stepsThisTurn?: array<string> |
| `chooseGoalForMessage` | Which goal a message belongs to: a match gives that thread focus, no match or an ambiguous one starts a new thread, no open thread means no model call. Returns the thread and the record to save (none when nothing changed). | record: object, message: string | threadId?: string, record?: object |
| `createGoalTreeStore` | The record of each session kept in memory and, optionally, as a file (the file wins on load; a corrupt file is logged and ignored); an older kind of state is migrated once. | logPrefix?: string, noun?: string | GoalTreeStore |
| `createGoalTreeStore` | A session's record, or null. | sessionId: string | none |
| `createGoalTreeStore` | Write the record to the file (a failure is logged) and to memory. | sessionId: string, record: object |  |
| `createGoalTreeStore` | Delete the record from memory and the file; never throws on the file. | sessionId: string |  |

### Usage note

```ts
const store = createGoalTreeStore<MyRecord>({ memory, memoryKey: (s) => `goals:${s}`, files, parse })   // files: a keyed record store, optional
let record = (await store.load(sessionId)) ?? emptyRecord
const chosen = await chooseGoalForMessage(record, message, (m, c) => matchGoalIdentity(m, c, client), makeThread)
const decision = reconcileSteering(record, 'never mind', 'CANCEL_CURRENT', 'IMMEDIATE', makeThread)   // note | later, a record to save, cancelCurrent
const view = goalGraphView(record)                    // read-only: visibility bucket, task counts, suggestions
```

- **What it holds:** a record with `threads` (each: id, status READY / ACTIVE / BLOCKED / PAUSED / DONE / ABANDONED, mode, tasks, sibling links, `successCriteria`, optional next-step suggestions) and a focus pointer `activeThreadId`. The app's own record type is the type parameter: the functions need only `GoalThreadBase` and `GoalGraphBase`, and `makeThread(init)` builds the app's thread (`NewGoalThread`; the key order it uses is the stored file's).
- **Scheduler:** `selectActiveThread` (a thread that has focus keeps it, else the READY thread that has waited longest), `forceActivateThread`, `focusThread` (the user's switch: READY, PAUSED or drafting threads only), `startThread` (a new goal takes focus; the old one is paused as a concurrent sibling), `syncThreadFromTaskGraph` (task statuses back onto a thread by id; DONE when every counted task is COMPLETE). These are the only writers of the pointer. At most one thread is ACTIVE.
- **Other writes:** `mintConcurrentReadyThread` (a drafting READY thread, never given focus), `abandonThread`, `addThreadSuggestions`.
- **Steering:** `reconcileSteering(record, message, scope, urgency, makeThread)` says what a mid-task message does. `classifyScopeUrgency(message, { currentGoalDescription }, llm)` (`scope-urgency.ts`) judges the message in one call and returns what `reconcileSteering` takes: a correction to the task in flight (`SAME_TASK`) is always `IMMEDIATE`, and an unusable answer gives `FAIL_SAFE_CLASSIFICATION` (`SAME_GOAL_NEW_TASK`, `DEFERRED`), which queues the message instead of switching tasks.
- **Next steps:** `proposeGoalNextSteps(thread, llm, enabled, model, onUsage, bigPicture, deps)` (`goal-next-step.ts`) proposes up to three steps for a DONE thread, each with a confidence that maps to a promotion (`high` auto, `medium` pending confirmation, `low` session only); `proposeTurnNextSteps` does the same at the end of a turn, ordered most confident first and never persisted. With `enabled` false, or a thread not DONE, no call is made; a failed call gives an empty list. `buildNextStepContext({ transcript, currentExchange, goalGraph, focusThreadId, sources })` builds the bounded bigger picture (last 8 messages, 8 goals, 8 tasks each, 12 steps). The goal record and sources are read structurally, so the app's types pass in; `deps` fixes the clock and ids.
- **Matching:** `matchGoalIdentity` (one model call; no match on a failure, an unknown id or an ambiguous answer) and `chooseGoalForMessage` (match focuses, no match starts a thread, no open thread means no call). `GOAL_MATCH_PROMPT` is the default question.
- **Store:** `createGoalTreeStore` keeps the record in memory and optionally as a file (the file wins on load; a corrupt file is logged and ignored); `migrateLegacy` builds a record from older state once.
- **Effects:** the store writes memory and the file; everything else returns a new record and writes nothing. Time and ids come from `Date` and `crypto.randomUUID`.
- **Not covered:** the plan record, the flag that switches suggestions on, and any screen.

## parts.grounded_sketch

One lightweight plan sketch for a request, as advice and never a commitment: an optional bounded read-only investigation becomes a grounding text, one model call makes the sketch, the listener hears that one was made, and the result (or the lack of one) becomes the app's reply. It stores no plan and stages nothing for approval.

- **Import:** `@buildaharness/runtime`: `runGroundedSketch`
- **Types:** `GroundedSketchPorts`
- **Model calls:** 1 (the sketch, a port), plus whatever the investigation port does. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (GroundedSketchPorts, required): The investigation, the sketch call, the trace and the two replies.
- **Failure:** caller. An error of a port goes out unchanged.
- **Limits:** The investigation, the call, the trace and the wording are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runGroundedSketch` | The reply for the request. | request: string | none |

### Usage note

`runGroundedSketch(request, ports)` (`grounded-sketch.ts`) is one lightweight plan sketch as advice, never a commitment: an optional bounded read-only investigation becomes a grounding text, one model call makes the sketch, the listener hears that one was made, and the result or the lack of one becomes the app's reply. It stores no plan and stages nothing for approval.

`loadChainedApproval(ports, sessionId, nextPendingActionId, previousOutcome)` gives the prompt for the action chained to a resolved one (`chainedApprovalReason` led by the previous outcome, the debug-log line, the app's needs-approval result). Undefined when the linked record is missing, cannot be loaded (reported, never thrown) or is of a kind never chained.

`resolveCategoryFlow(rules, ports, bundle, model)` resolves one category from a table of data (`IssueRules`): `accept_all` accepts every waiting suggestion; `update` counts what it will touch, applies a change to the record and reports `n verb`; `check` runs at most `limit` support checks and saves once if any ran; `suggest` picks the items, says `empty` when there are none, otherwise asks for suggestions with `instruction` (`{lines}` replaced by one line per item) and the refs, and reports how many were added (a `failed` status gives the ports' `failed` note). The wording is the table's; the model calls are the ports'.

## parts.harness_checks

The semantic checks of one harness run, by name: a contradiction check, a change reviewer, a failure matcher, a criterion-coverage check, a constraint judge, a task-completion check, competing hypotheses with their judge, a reviewer revision, standing constraints and a token budget. Each check is one port, typed from the harness's own options, with one gate; a check whose gate is off is never read and leaves its key present with undefined, a group of keys exists only while its gate holds. Returns the entries by name for the options builder, so the app keeps the order of the keys.

- **Import:** `@buildaharness/runtime`: `semanticCheckEntries`
- **Types:** `SemanticChecks`, `SemanticCheckGates`, `SemanticCheckExtras`, `SemanticCheckEntries`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws on its own; a check is called only while its gate holds.
- **Limits:** What each check asks the model, the flags and the plan behind the gates and the wording of notes are the app's. It adds no model call. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `semanticCheckEntries` | The entries for each semantic check by name, from the checks, the gates and the extras (the hooks and values that ride with a group). |  | SemanticCheckEntries |

### Usage note

```ts
const sem = semanticCheckEntries(o, { contradiction, changeReview, failureMatch, criterionCoverage, constraintJudge, taskCompletion, hypotheses, hypothesisJudge, reviewerRevision },
  { contradiction: wired('semantic_contradiction'), /* one gate per check */ callerConstraints: constraints.length > 0, tokenBudget: total !== undefined && used },
  { onSemanticHypothesis, onReviewerRevision, callerConstraints: constraints, onConstraintRevision, tokenBudget: { total, used } })
o.assemble([/* ... */, sem.contradictionChecker, sem.semanticChangeReviewer, sem.hypotheses, /* ... */])
```

- The semantic checks of one harness run by name: one port per check (typed from the harness's own option types) and one gate per check. A check whose gate is off is never read and leaves its key present with `undefined`; the groups (`hypotheses`, `reviewerRevision`, `callerConstraints`, `tokenBudget`) add their keys only while on.
- The part returns the entries by name, so the app keeps the order of the keys it needs.
- **Not here:** what a check asks the model, the flags and the plan that decide the gates, the notes. No model call of its own.

## parts.harness_options

Puts the options of one harness run together. The harness takes one object with dozens of hooks and switches that an app wires from its own flags; the part holds how the object is built: a switch that is off leaves its key present with undefined (the harness reads that as not wired), a hook is built only when its condition holds, a group of keys exists only while its condition holds, entries apply in order, and the harness's layer reports and the supervisor's lines are forwarded as layer-activity events to the app's one event channel (a line cut to 200 characters). Typed over the options type the caller gives, so each key must be given what the harness expects.

- **Import:** `@buildaharness/runtime`: `harnessOptionsBuilder`, `forwardLayerActivity`, `layerLine`
- **Types:** `HarnessOptionEntry`, `HarnessOptionsBuilder`, `LayerReport`, `LayerEvent`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws on its own; a function the app gives is called only while its condition holds.
- **Limits:** Which hooks exist, the flags that switch them, what each hook does and the events are the app's: they are passed in. It adds no model call. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `harnessOptionsBuilder` | The typed helpers for one options type: set(key, value), gated(key, on, make), flag(key, on), flags(table of [key, on]), group(on, make) and assemble(entries). |  | HarnessOptionsBuilder |
| `forwardLayerActivity` | The hook that passes each layer report to the app's event channel; nothing without a channel. |  |  |
| `layerLine` | The layer-activity event for one line of a named layer, its reason cut to a length (default 200). | layer: string, fired: boolean, reason: string, max?: number |  |

### Usage note

```ts
const o = harnessOptionsBuilder<HarnessRunOptions>()
const options = o.assemble([
  o.set('max_steps', 5),
  o.flag('skipVerification', !verificationOn),                 // key present: true, or undefined
  ...o.flags([['skipReviewerPass', !reviewerOn], ['retryFailedTask', retryOn]]),   // a table of switches, each as flag(key, on)
  o.gated('contradictionChecker', wired, () => checker),       // built only while wired
  o.group(hasConstraints, () => ({ callerConstraints, onConstraintRevision })),   // keys exist only while on
  o.set('onLayerActivity', forwardLayerActivity((event) => trace(event))),
])
```

- **Rules:** entries apply in order; an off `gated` or `flag` leaves its key present with `undefined` (the harness reads that as not wired); an off `group` adds no keys. The condition is read for truthiness.
- `forwardLayerActivity(emit)` passes each layer report on as a `layer_activity` event; `layerLine(layer, fired, reason, max = 200)` builds the event for one line of a layer's own report (the supervisor's).
- **Not here:** which hooks exist, the flags that switch them, what a hook does. Support in the four frameworks: missing.

## parts.harness_proposer

The tool executor a one-loop harness run drives: once per main-loop iteration it runs one step of the tool loop and answers the harness with continue, complete (the answer) or failed (the iteration budget, kind exhausted); a pause for approval is a thrown error the app builds, which the harness rethrows unexamined, so it is never taken for a tool failure. The flat proposer holds the per-attempt iteration budget (reset per plan step), the one answer decomposed subtasks share, step instructions sent once per task, supervisor findings and mid-turn notes put in front of the model, the fold of the harness's control state into the turn's (the more restrictive wins), and one re-answer after a source-weighing note. The batch proposer runs probe, calibrate, confirm, resolve and synthesize, one phase per iteration. Also the traced tool policy: the policy and one trace event per decision.

- **Import:** `@buildaharness/runtime`: `createFlatProposer`, `createBatchProposer`, `tracedToolPolicy`
- **Types:** `FlatProposerPorts`, `BatchProposerPorts`, `ProposerStep`, `ProposerControlPlane`, `ProposerNotes`, `NoteKind`, `ToolPolicyDecision`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (FlatProposerPorts, required): The tool step, wording of the notes, source weighing and the pause error: all the app's.
- **Failure:** reports. A pause is thrown as the error the app builds; an exhausted iteration budget is a failed result of kind exhausted. Statuses: `continue`, `complete`, `failed`. Throws: `Error`.
- **Limits:** It adds no model call: the step, the notes and the weighing are the app's. What a tool is and how a call is gated or staged stays in the tool loop's ports. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createFlatProposer` | The proposer of one turn from its ports: the tool step, the fallback reply, the wording of each note, source weighing, and how a pause is stored and thrown. |  |  |
| `createBatchProposer` | The batch proposer: the proposer, the sources found and the budget trace. |  |  |
| `tracedToolPolicy` | The app's policy with one trace event per decision. |  |  |

### Usage note

```ts
const proposer = createFlatProposer<MyResult>({ messages, maxIterations, controlPlane, step, fallback, notes, persistPause, pauseError, weighAnswer })
const { proposer: batch, sources, getBatchBudget } = createBatchProposer({ items, userMessage, resolveItem, resolveRemaining, synthesize, storeConfirmation, confirmationError })
const policy = tracedToolPolicy(evaluate, trace, (tool, d) => ({ kind: 'tool_policy_decision', tool, decision: d.decision, reason: d.reason }))
```

- The `toolExecutors.default` of a one-loop harness run: one tool-loop step per main-loop iteration, answered to the harness as `continue`, `complete` (the answer) or `failed` (the iteration budget, kind `exhausted`); a pause is a thrown error the app builds (`pauseError`), which the harness rethrows unexamined.
- The flat proposer holds the iteration budget (reset to 1 per plan step), one answer shared by decomposed subtasks (a task asked again gets a fresh call), step instructions (once per task), supervisor findings and mid-turn notes put in front of the model (wording is the app's, `notes`), the fold of the harness's own control state into the turn's (the more restrictive wins; skipped when the state is pinned), and one re-answer after `weighAnswer` returns a note.
- The batch proposer runs probe, calibrate, confirm (a pause when the projection is large), resolve, synthesize, one phase per iteration.
- `tracedToolPolicy` is the policy plus one trace event per decision, the same for the manual loop and a backend's gate hook (which fails open in the app, not here).
- **Not here:** the tool step, the wording, source weighing, how a pause is stored. No model call of its own.

## parts.harness_run_assembly

The options of one harness run in one table: the app's model-backed checks by name with the gates that decide which are wired, its switches, the supervisor's decider and question channel (each decision reported as one event), the layer policy and the hook that asks which plan a layer reads, and the hooks it wants told. A switch or check that is off leaves its key present with undefined; the keys come in a fixed order.

- **Import:** `@buildaharness/runtime`: `assembleHarnessRunOptions`
- **Types:** `HarnessRunAssemblyPorts`, `HookLayer`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. No failure of its own.
- **Limits:** What each check asks the model, the flags and plans behind the gates and the event shape are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `assembleHarnessRunOptions` | The harness run options from the app's checks, gates, switches, supervisor and hooks. |  |  |

### Usage note

`assembleHarnessRunOptions({ initialTasks, maxSteps, factExtractor, complexitySignal, layerPolicy, reevaluateLayerPolicy?, hooks, emit?, switches, runInvestigation?, supervisor, changeReviewFacts, onReviewConflict?, onFailureModeSwitch?, onLearnedStrategySwitch?, isCheckableCriterion?, onTaskNotAccomplished?, shouldPause?, askMode, updateChannel?, onUpdateChannelError, checks, gates, extras? })` returns the `HarnessRunOptions` of one run, keys in the order the harness has always been given them. It is `harness_options` and `harness_checks` put together: a switch (`switches` table) or a check whose gate is off leaves its key present with undefined; `hooks` answers the layer hook from the failure plan for `failure_match` and the live plan for every other layer; the supervisor's decider and question channel are wired together while `supervisor.on` holds, and each decision or question is one `layerLine('supervisor', ...)` on `emit`; `askMode` becomes `'enabled'`/`'disabled'`; a failed mid-turn update check is reported through `onUpdateChannelError` as `mid-turn update check failed: <message>`. What each check asks the model, the flags and plans behind the gates, and the event shape are the app's. Held by `packages/aielia/src/harness-bridge.differential.test.ts` and `harness-bridge-options.differential.test.ts`.

## parts.harness_stage_ports

The inputs of the harness stage of a turn over its reads and ports: what a harness-driven proposer gathered (its sources, its batch budget) is read back after the run, each result builder (paused, finished) is given those reads, the usage so far and the usage sink, the review notice is added only when a note was never drained, an escalation with questions is staged only when asking is on, the tool loop stopping for approval does its first step and then builds its result, and the cleanup runs last in every case.

- **Import:** `@buildaharness/runtime`: `harnessStageInputs`, `runHarnessStageWithPorts`
- **Types:** `HarnessStageReads`, `HarnessBuildBase`, `HarnessStagePorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the run and the builders do, through the ports
- **Failure:** reports. An error that is not an escalation or a tool loop stop goes out unchanged after the cleanup.
- **Limits:** The harness options, the result shapes and the tool loop's stop are the app's, generic over the outcome, result, source, budget and stop types. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `harnessStageInputs` | The inputs of the shared harness stage. |  | HarnessStageInputs |
| `runHarnessStageWithPorts` | Runs the harness stage over the ports. |  |  |

### Usage note

`harnessStageInputs(ports)` (and `runHarnessStageWithPorts`) builds the inputs of the shared harness stage: sources and batch budget a proposer gathered are read back after the run (an empty list means none), result builders get those reads with the usage so far and its sink, the review notice is added only when a note was never drained, and the tool loop stopping for approval goes through `asLoopStop`, `beforeStopResult` and `stopResult`. Generic over the outcome, result, source, budget, usage and stop types.

## parts.harness_turn

Runs one turn through the 11-layer harness and returns it structured: completed with the harness result, or paused with its checkpoint. Keeps the checkpoint at every iteration, resumes the run a crash or a pause left behind, counts resume attempts before each try and discards a checkpoint that has failed twice, and cleans up checkpoint and counter when the turn ends for good. Collects the layer reports and the last verification result.

- **Import:** `@buildaharness/runtime`: `runHarnessTurn`, `discardPausedHarnessRun`, `harnessTurnStatus`, `clearHarnessTurn`, `harnessTurnRunId`, `resumeAttemptsKey`, `RESUME_ATTEMPT_CAP`
- **Types:** `HarnessTurnParams`, `HarnessTurnOutcome`, `HarnessTurnStores`, `HarnessTurnStatus`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the harness checkpoint; the resume-attempt counter; the experience store, when learning is on
- **Ports it needs:** `params` (HarnessTurnParams, required): The turn's parameters, with three stores among them: `checkpointStore` (where the run's checkpoint is kept, under `harness-checkpoint:turn:<sessionId>`), `memory` (the resume-attempt counter, under `resume-attempts:<sessionId>`) and `experienceStore` (what the recovery layer learns from and teaches; optional).; `stores` (HarnessTurnStores, optional): `{ checkpointStore, memory }`, to drop a paused run.
- **Failure:** reports. A harness run that throws is rethrown after the cleanup; a pause is a result, not an error. Statuses: `paused`, `completed`. Throws: `Error`.
- **Limits:** It adds no model call of its own: the layers' calls come from the hooks in the options, which the app builds (each behind its own switch). It does not choose what a plan pause is, which facts seed the beliefs or how a classification maps to risk: those are the app's. The 11 layers are a Node library; a Python framework would need the service, so support stays missing in all four frameworks.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runHarnessTurn` | Run the turn, or resume the stored run of the session. An intentional pause (the options' shouldPause) keeps the checkpoint; any other end, or a throw, removes it and the counter unless keepCheckpointOnError says to keep it. Errors (an escalation halt among them) are rethrown unchanged. |  | status: "paused" \| "completed", lastVerification?: object, layerActivity: array<object> |
| `discardPausedHarnessRun` | Drop the paused run of a session: its checkpoint and its attempt counter. | sessionId: string |  |

### Usage note

```ts
const outcome = await runHarnessTurn({
  sessionId, objective: message, successCriteria: ['Respond helpfully.'],
  checkpointStore, memory, experienceStore,
  options: () => buildRunOptions(),          // your hooks and flags; built inside the guarded section
  proposer: (toolCtx) => stepOneIteration(toolCtx),   // or () => draftReply
  onCheckpoint: (cp) => showProgress(cp),
  keepCheckpointOnError: (err) => err instanceof EscalationHalt && hasQuestions(err),
})
if (outcome.status === 'paused') keep(outcome.checkpoint)   // the next call resumes it
```

- One run per session: run id `turn:<sessionId>`, checkpoint `harness-checkpoint:turn:<sessionId>`, counter `resume-attempts:<sessionId>` (all three formats are what Aielia already stores).
- Before a resume the counter goes up; a resume that returns clears it. A checkpoint found with the counter at the cap (`RESUME_ATTEMPT_CAP`, 2) is discarded (`onCheckpointDiscarded`) and the turn starts fresh.
- A paused result keeps the checkpoint. Completion, or a throw, deletes checkpoint and counter, unless `keepCheckpointOnError` says to keep it. The error is rethrown unchanged, an `EscalationHalt` included.
- `options` stays the app's: the part adds `runId`, `experienceStore`, the proposer, and `onCheckpoint`/`onLayerActivity`/`onVerification`, which keep what they are given and then call the same hooks of `options`. It makes no model call itself.
- `discardPausedHarnessRun({ checkpointStore, memory }, sessionId)` drops a paused run.

## parts.harness_turn_context

What one harness turn needs around its options. Escalation plans: resolved once from the opening state, the failure-matcher layer judged as it stands after one failure and first in the call budget (adaptive), the adaptive decision recorded next to a shadow run, a live plan re-resolved with fresh failure counts. Fact seeding: prior eligible facts re-seeded once (the last N, not new), then only this turn's facts (new), plus the deduplicated list a change is held against. Telemetry: one outcome row per turn under a unique id, a shadow row, a feedback row against the previous turn, never throwing. Per-layer model-use counting and the notes of tasks the completion check refused.

- **Import:** `@buildaharness/runtime`: `resolveTurnPlans`, `createFactSeeder`, `reviewFactStatements`, `createTurnTelemetry`, `createLayerUse`, `createTaskNotes`
- **Types:** `ResolvePlan`, `TurnPlansOptions`, `TurnPlans`, `FactSeedOptions`, `TelemetrySink`, `TurnTelemetryOptions`, `MeasuredUse`, `TurnTelemetry`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the telemetry rows the sink writes
- **Failure:** reports. Never throws on its own; a sink that throws is swallowed.
- **Limits:** How a plan is resolved, which facts are eligible and where rows are stored are the app's: they are passed in. It adds no model call. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `resolveTurnPlans` | The plan, the failure plan, the shadow decision and the live plan of a turn, from a resolver the app binds to its signals. |  | TurnPlans |
| `createFactSeeder` | The harness fact extractor: prior eligible facts once, then this turn's facts on every call. |  |  |
| `reviewFactStatements` | The earlier eligible facts as statements, the last N, each once. |  |  |
| `createTurnTelemetry` | Records the outcome row of a finished turn (and the shadow row), and a feedback row against the previous turn, to a sink; a throwing sink is swallowed. |  | TurnTelemetry |
| `createLayerUse` | Counts the calls and tokens of each layer's hook and passes the usage on. |  |  |
| `createTaskNotes` | The reasons the completion check gave for each refused task, and the harness hook that fills them. |  |  |

### Usage note

```ts
const plans = resolveTurnPlans({ mode, runState, resolve: (m, state, extra) => resolveEscalationPlan(m, signals, state, undefined, { ...budget, ...extra }) })
const seed = createFactSeeder({ facts, current, text: (f) => f.text, isPriorEligible, keepCurrent, cap })
const telemetry = createTurnTelemetry({ sink: (row, key) => store.update(key, row) })
const { layerUse, usageFor } = createLayerUse(onUsage)
const { notes, onNotAccomplished } = createTaskNotes()
```

- `resolveTurnPlans`: the plan from the opening state; under adaptive a failure plan (resolved as after one failure, the failure layer first in the call budget, because the layer is only asked about once a task has failed); under shadow the adaptive decision for that layer; `live()` and `reevaluate(failures)` for a plan that changes mid-turn.
- `createFactSeeder`: the harness's `factExtractor`. First call: prior eligible facts (last `cap`, not new) then this turn's (new); later calls, this turn's only. `reviewFactStatements` is the deduplicated list a change is held against.
- `createTurnTelemetry`: one outcome row per turn under a unique id, a shadow row when the plan has one, a feedback row against the previous turn. A sink that throws is swallowed; telemetry never affects the turn.
- **Not here:** how a plan is resolved (the port), which facts are eligible (the tier rule), where rows go. No model call.

## parts.harness_turn_signals

The per-turn pieces of a harness run that read the turn's classification and the session, in no app's own types. The complexity signal: risk (mapped by the app), task count, durable plan, which tools are consequential (write, execute or unknown effect), the tools exercised, the classifier's verdicts and the run state. The filter that keeps a conflict already surfaced this session from being surfaced again (its signature is its beliefs' statements, sorted). The live progress record of a checkpoint: steps used, the node just run and, with a durable plan, its position and each task's status.

- **Import:** `@buildaharness/runtime`: `buildTurnSignals`, `filterNewContradictions`, `checkpointProgress`
- **Types:** `SignalClassification`, `TurnSignalInput`, `NotifiedContradictionPorts`, `CheckpointShape`, `CheckpointProgress`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A throw in a port is passed through unchanged.
- **Limits:** The classification is read structurally (an app's own has at least these fields); the risk mapping, the tool effects, the plan and the session store are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `buildTurnSignals` | The turn's complexity signal from the classification, the tasks, the tool effects and what was exercised. |  |  |
| `filterNewContradictions` | Keep the conflicts not surfaced before this session, remembering each one kept. |  |  |
| `checkpointProgress` | What a caller sees while a run is going. |  | CheckpointProgress |

### Usage note

`buildTurnSignals({ classification, toTaskRisk, tasks, hasDurablePlan, toolEffects, exercised, untrustedContentInContext })` is the turn's complexity signal: risk (through the app's mapping), task count, durable plan, the tools whose effect is write, execute or unknown (consequential), the tools exercised, the classifier's verdicts and the run state (each finished task an outcome, a failed one a failure). `filterNewContradictions(contradictions, statementById, { seen, record, has })` keeps the conflicts not surfaced before this session and remembers each one kept; the signature is the beliefs' statements (an id with none stands for itself), sorted and joined. `checkpointProgress(checkpoint, { maxSteps, hasPlan, planPosition })` is what a caller sees while a run is going: steps used, the node just run and, with a durable plan, its position and each task's status.

## parts.id_migration

Giving stored ids of an old form the new form inside one format version: a list's ids that are a prefix and a number (`wc3`, which repeated from text to text) become the form that names their text (`wc3@<text id>`), and every field that refers to them follows. Safe to run again: an id already in the new form stays, a new id that is already taken keeps the old one, and a record with nothing to rename comes back as it was. Meant for the settle step of the versioned format part.

- **Import:** `@buildaharness/runtime`: `migrateIds`
- **Types:** `IdMigrationRule`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: an id that cannot be renamed safely is kept.
- **Limits:** Ids of one list at a time; run it once for each list. It does not reorder anything.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `migrateIds` | The metadata with the ids of one list given the new form, and the fields that hold them rewritten to follow. | meta: any | none |

### Usage note

`migrateIds(meta, { list, prefix, make, follow? })` gives the ids of one list kept in an old form (`wc3`: the prefix and a number) the new form `make(n, meta.id)` (`wc3@a-1a2b`), and rewrites the fields that hold them (`follow: [{ list: 'suggestions', field: 'commentIds' }]`). It is a `settle` step of `defineFormat`: the format version does not change. Safe to run again: an id already in the new form stays, a new id that is already taken keeps the old one, and when nothing is renamed the same object comes back. Pure.

## parts.idea_list

A record's list of ideas: an idea needs text, may be tied to a known section, may not repeat one that is not dropped; setting the state to open forgets where it was used; an edit may clear the section. Generic over the idea type; words and state names are passed in.

- **Import:** `@buildaharness/runtime`: `nextIdeaId`, `addIdeaToList`, `setIdeaStateIn`, `editIdeaIn`
- **Types:** `IdeaLike`, `IdeaWords`, `IdeaListResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** What an idea is and its wording are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `nextIdeaId` | The next free idea id. |  | string |
| `addIdeaToList` | The list with the idea, or the reason it was refused. |  | none |
| `setIdeaStateIn` | The list with the idea's new state. | id: string, state: string | none |
| `editIdeaIn` | The list with the idea edited. | id: string | none |

### Usage note

`addIdeaToList`, `setIdeaStateIn`, `editIdeaIn`, `nextIdeaId` (`idea-list.ts`) keep a record's list of ideas: an idea needs text, may be tied to a known section, may not repeat one that is not dropped, and putting it back to open forgets where it was used. Generic over the idea type; the words and the state names are passed in.

## parts.impact_resolution

What else a change touches, around the model's judgement: where to look first (the items linked to a changed one), how much of each section is shown, and applying the answer: invented ids are skipped and reported, an item is flagged for review but never cleared, a changed item is never flagged itself, a proposed link is added only when both ends exist and it is new; a changed source's per-claim judgement marks a claim for a re-check and flags its section when likely wrong.

- **Import:** `@buildaharness/runtime`: `openingOf`, `linkedItemIds`, `applyImpact`, `applySourceImpacts`
- **Types:** `ImpactPorts`, `ImpactResult`, `SourceImpactEntry`, `SourceImpactPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (ImpactPorts, required): The record's own rules as typed functions.
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** The prompt, the record and every rule of what flagging means are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `openingOf` | The start of a text with how much was left out. | text: string, max: number | string |
| `linkedItemIds` | The ids linked to the changed ones. | kinds: array<string>, type: string, changed: array<string> | none |
| `applyImpact` | The record with the flags and links, and what was skipped. | changed: array<string> | none |
| `applySourceImpacts` | The record with the claims marked and the impacts. |  | none |

### Usage note

`applyImpact(meta, answer, changed, ports)`, `applySourceImpacts`, `linkedItemIds`, `openingOf` (`impact-resolution.ts`) are everything around the judgement of what else a change touches. The model's `affected` list flags items for review (ids it made up are skipped and reported, a changed item is never flagged itself, an item is flagged once, and a refusal of the app's rule is reported); its `newLinks` are added only when both ends exist and the link is new. A changed source's per-claim judgement marks a claim for a re-check and, when likely wrong, flags its section. The prompt and the record are the app's.

## parts.injected_failure

A proposer wrapper for benchmarks that makes a stall on purpose: it seeds recurring same-class failure records and an observation on the first call, reports failed executions for the first iterations, lets the real proposer run a bounded number of times, then replays its last answer as completed. Eval support only.

- **Import:** `@buildaharness/runtime`: `injectFailureIntoProposer`
- **Types:** `InjectedFailureSettings`, `InjectedFailureWords`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the run's live failure history and world model, in memory
- **Failure:** never. Throws only what the real proposer throws.
- **Limits:** For measuring recovery; the class name and texts are the benchmark's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `injectFailureIntoProposer` | The wrapped proposer. | failIterations: number, seedFailures: number, maxRealCalls?: number, symptom?: string | none |

### Usage note

`injectFailureIntoProposer(proposer, settings, words)` (`injected-failure.ts`) wraps a proposer so a benchmark gets a stall on purpose: recurring failure records and an observation seeded on the first call, failed executions for the first iterations, a bounded number of real calls, then the last answer replayed as completed. Eval support only.

## parts.input_editor

The state and key handling of a multi-line input box with history: one state value (draft, cursor, sent lines, recall position, the draft kept while recalling), and `applyKey` giving the next state and, when Enter sent the draft, the line to send. Enter after a backslash makes a newline; Up and Down move between wrapped rows first and recall earlier lines only at the first or last row; while a question is asked there is no recall and the answer is not kept. Typing, paste (line ends normalised) and dropping the draft when a question appears or goes away.

- **Import:** `@buildaharness/runtime`: `emptyInputEditor`, `clearDraft`, `insertEditorText`, `pasteText`, `applyEditorKey`
- **Types:** `InputEditorState`, `EditorKey`, `EditorSubmit`, `EditorStep`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Every key gives a next state; an ignored key gives the same state.
- **Limits:** The surface keeps the state value, draws the box and calls its send callbacks. Layout is `text_edit_buffer`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `emptyInputEditor` | An empty draft with no history. |  | none |
| `clearDraft` | The draft dropped with the history kept. |  | none |
| `insertEditorText` | Text inserted at the cursor. | text: string | none |
| `pasteText` | Pasted text inserted at the cursor, line ends normalised to a newline. | text: string | none |
| `applyEditorKey` | One key press: the next state and the line sent, if Enter sent one. | input: string, wrapWidth: number, promptActive: boolean | none |

### Usage note

The state and key handling of a multi-line input box with history, as plain functions over one `InputEditorState` (`value`, `cursor`, `history`, `historyIndex`, `pendingDraft`). `applyEditorKey(state, input, key, wrapWidth, promptActive)` gives the next state and, when Enter sent the draft, the line to send (`{ kind: 'chat' | 'prompt', line }`). Enter after a backslash makes a newline; Up and Down move between wrapped rows first and recall earlier lines only at the first or last row; while a question is asked there is no recall and the answer is not kept in history. `insertEditorText`, `pasteText` (line ends normalised) and `clearDraft` (drop the draft, keep the history) cover typing, paste and a question appearing. The layout is `text-edit-buffer`; the surface keeps the one state value and draws it.

```ts
const [editor, setEditor] = useState(emptyInputEditor)
useInput((input, key) => { const step = applyEditorKey(editor, input, key, width, asking); setEditor(step.state); if (step.submit) send(step.submit) })
```

## parts.instruction_fragments

Four size-capped slots of instruction text, one per phase (plan step, verification, failure recovery, tool use), loaded once at session start through the app's loader. A protected base paragraph follows every non-empty block and no fragment can remove it. With every slot empty the prompt is returned untouched, the same string. Judge and classifier prompts get no slot.

- **Import:** `@buildaharness/runtime`: `FRAGMENT_PHASES`, `FRAGMENT_SLOT_CAP`, `PROTECTED_BASE_PARAGRAPH`, `EMPTY_FRAGMENTS`, `sanitizeFragment`, `parseFragments`, `loadInstructionFragments`, `renderFragmentBlock`, `withInstructionFragments`
- **Types:** `FragmentPhase`, `InstructionFragments`, `FragmentLoader`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** open. A malformed fragment set, or a loader that fails, is the empty set: the prompt passes through.
- **Limits:** Where the fragments are stored and who adopts them is the app's. The only entry point is `withInstructionFragments`, called on the assistant's own system prompt.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `sanitizeFragment` | A fragment with anything that could close or fake the block removed, the protected paragraph removed, spaces collapsed and the length capped at 600. | raw: any | string |
| `parseFragments` | A clean set from whatever a loader returned; anything malformed is the empty set. | raw: any | InstructionFragments |
| `loadInstructionFragments` | Reads the set once. A loader that throws or returns junk gives the empty set. |  | InstructionFragments |
| `renderFragmentBlock` | The block for one phase, or an empty text when that phase's slot is empty. | fragments?: object, phase: string | string |
| `withInstructionFragments` | The prompt with the phase's block added; the same prompt when the slot is empty. | prompt: string, fragments?: object, phase: string | string |

### Usage note

Four slots of at most `FRAGMENT_SLOT_CAP` characters, one per `FRAGMENT_PHASES` entry. `sanitizeFragment` removes brackets, a pasted `PROTECTED_BASE_PARAGRAPH` and extra spaces; `parseFragments` and `loadInstructionFragments(loader)` give the empty set for anything malformed or a loader that throws; `renderFragmentBlock` and `withInstructionFragments(prompt, fragments, phase)` add the block (followed by the protected paragraph) for one phase, and return the same prompt when the slot is empty. Call it on the assistant's own system prompt only, never on a judge or classifier prompt.

## parts.intent_classifier

Reads what a user message asks for with one model call whose answer has many fields. The app gives the prompt, the answer schema, how its fields are read and the safe answer; the part makes the call and, when anything goes wrong (the call, the reply, the shape), gives the safe answer, which names the risk as unknown and asks for approval, never one that looks safe. It also holds the risk vocabulary (an unknown risk counts as high for a task graph) and the readers every such classifier needs: index lists, enums, trimmed strings, and a task list made safe for a task graph. A design can also declare the other judgements of the answer as data (flags, choices, string lists, index lists, a name from a list, a task list, each with the conditions under which it counts) and the notes that tell the classifier what the session already holds (a plan is active, constraints in force, keys of stored facts); the part builds the schema, reads the answer by one set of rules and gives the careful answer on failure.

- **Import:** `@buildaharness/runtime`: `classifyIntent`, `failSafeRisk`, `buildIntentPrompt`, `toTaskRiskLevel`, `readIndexList`, `readTrimmedStrings`, `readOneOf`, `hasDependencyCycle`, `sanitizeTaskDependencies`, `judgementSchema`, `failSafeJudgements`, `readJudgements`, `intentContextCounts`, `renderIntentContext`, `buildIntentPromptFromNotes`, `mergeStandingConstraints`, `applyConstraintJudgements`, `MAX_STANDING_CONSTRAINTS`
- **Types:** `IntentRequest`, `IntentRiskLevel`, `TaskRiskLevel`, `JudgementSpec`, `JudgementWhen`, `JudgementContext`, `IntentContextNote`, `IntentContextState`
- **Model calls:** 1. **Approval:** none. **Effects:** none
- **Ports it needs:** `client` (ILLMClient, required): The model; its callChatStructured gets the schema.
- **Failure:** reports. Never throws for a model or reading failure: the app's safe answer is returned. A stop (an aborted signal) throws TurnAbortedError. Throws: `TurnAbortedError`.
- **Limits:** The prompt, the fields, what a failed classification looks like beyond its risk, and what each field means to the app are the app's. A stalled call is retried by the client's own policy, not here. Exports to a framework do not carry it yet (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `classifyIntent` | One model call: the classification, or the safe answer. | message: string, model?: string |  |
| `failSafeRisk` | The risk fields of a failed classification: unknown, approval required. | reason: string | riskLevel?: "UNKNOWN", riskReason?: string, requiresApproval?: boolean |
| `buildIntentPrompt` | The system prompt followed by the notes that depend on this message. | system: string, context: string | string |
| `toTaskRiskLevel` | The risk level a task graph knows: unknown becomes high. | riskLevel: "LOW" \| "MEDIUM" \| "HIGH" \| "UNKNOWN" | string |
| `readIndexList` | Each whole number from 1 to max once; anything else dropped. | value: object, max: number | array |
| `readTrimmedStrings` | Non-blank strings, trimmed, at most limit. | value: object, limit: number | array |
| `readOneOf` | The value when it is one of the allowed ones, else the fallback. | value: string, fallback: string | string |
| `hasDependencyCycle` | Whether following dependencies from some task comes back to it. | tasks: array<object> | boolean |
| `sanitizeTaskDependencies` | A model task list made safe for a task graph: first of a repeated id, no dangling or self dependency, listed order on a cycle. | tasks: array<object> | array |

### Usage note

`classifyIntent({ client, message, system, schema, read, failSafe, model?, onUsage?, signal? })` is one structured model call for a message whose answer has many fields. `system` and `schema` may be functions (run inside the guarded call). `read` returns the classification or `null`; any failure of the call, the JSON or `read` gives `failSafe(cause)`, never an answer that looks safe. A stop throws `TurnAbortedError`.

- `failSafeRisk(reason, cause?, explain?)` gives `{ riskLevel: 'UNKNOWN', riskReason, requiresApproval: true }` for the failed classification; `toTaskRiskLevel` maps `UNKNOWN` to `HIGH` for a task graph. `buildIntentPrompt(system, context, ...notes)` joins the prompt and the notes.
- Readers: `readIndexList(value, max)`, `readTrimmedStrings(value, limit)`, `readOneOf(value, allowed, fallback)`; `sanitizeTaskDependencies(tasks)` (first of a repeated id, no dangling or self dependency, listed order on a cycle) and `hasDependencyCycle`.
- Retrying a stalled call is the client policy's job. Support in the four frameworks: missing.

## parts.issue_batches

What needs the person's attention in batches: count them, say them as plain lines for the answering model (a few per group, how many more are open, then those that need the person's choice), test whether a span touches a stretch of text, shorten a label, and pick the next claims to check (factual ones no check backs yet in text order up to a limit; named ones even when backed).

- **Import:** `@buildaharness/runtime`: `clipItemLabel`, `issueCount`, `spanTouches`, `renderIssueLines`, `pickCheckTargets`
- **Types:** `IssueItemLike`, `IssueBatchLike`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** Which item belongs to which batch is the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `clipItemLabel` | A label cut with an ellipsis. | text: string, max?: number | string |
| `issueCount` | The items in all batches. |  | number |
| `spanTouches` | Whether the span touches the range. |  | boolean |
| `renderIssueLines` | The batches as plain lines. | choiceLabel: string, perGroup?: number | string |
| `pickCheckTargets` | The ids to check and how many were left over. | limit: number | none |

### Usage note

`issueCount`, `renderIssueLines`, `spanTouches`, `clipItemLabel`, `pickCheckTargets` (`issue-batches.ts`) work on what needs the person's attention in batches: count them, say them as plain lines for the answering model (a few per group, how many more are open, then those that need the person's choice), test whether a span touches a stretch of text, and pick the next claims to check (factual ones no check backs yet, in text order, up to a limit, named ones even when backed). Which item is in which batch is the app's.

## parts.job

Runs work as a job with progress, soft and hard stop, cost and time, and notices a job that never ended.

- **Import:** `@buildaharness/runtime`: `createJobRunner`
- **Types:** `Job`, `JobRunner`, `JobContext`, `JobEvent`, `JobProgress`, `JobOutcome`, `InterruptedJob`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: a marker of running jobs, with the label; the activity log
- **Ports it needs:** `pending` (SettingsStore, optional): Its `store` holds the marker of a running job.
- **Failure:** reports. A job never rejects: its outcome is done, stopped or failed. A failed record never fails the job. Statuses: `stopped`, `failed`.
- **Limits:** The work is code, with whatever effects it has. Resuming work is not covered.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createJobRunner` | The runner. |  | JobRunner |
| `createJobRunner` | Start a job. | kind: string, label?: string, onHardStop?: "abandon" \| "wait" | Job |
| `createJobRunner` | A job that started and never ended. |  | kind?: string, label?: string, startedAt?: string |
| `createJobRunner` | Forget it. |  |  |

### Usage note

```ts
const runner = createJobRunner({ spend: meter, activity: createActivityLog(store, 'app:activity'), pending: { store, key: 'app:pending' } })
const job = runner.start('verify', async (ctx) => {
  for (const [i, claim] of claims.entries()) {
    ctx.checkpoint()
    ctx.progress({ kind: 'count', label: 'Checking', done: i, total: claims.length })
    await check(claim, ctx.signal)
  }
}, { label: 'Check claims' })
job.subscribe(render)
job.stop('soft')                   // or 'hard'
const outcome = await job.done     // 'done' | 'stopped' | 'failed', with ms, usd, calls; never rejects
```

- **Stop:** `soft` ends at the next `checkpoint`. `hard` also aborts `signal` and ends the wait at once; the work may still finish, its reports are dropped and its next `checkpoint` throws. With `onHardStop: 'wait'` a hard stop aborts the signal but waits for the work.
- **Done despite a stop:** `stopRequested` is true.
- **Records:** kind, end, time and cost only; never the label or an error. `job.recorded` resolves when written. A failed write never fails the job.
- **Interrupted:** `interrupted()` names a job that never ended; `clearInterrupted()` once told. Another open window's running job looks interrupted. The marker holds the label.
- **Cost:** the difference of two spend readings, so jobs running together count each other's calls.
- **Also:** `summarizeActivity`, `activityReport`, `typicalMs`, `usuallyText`, `checklistAt`, `stageSentence`, `elapsedText`, `recentResults`. Resuming work is not covered.

## parts.json_config_store

Settings kept in one JSON file: merged on save, written whole and owner-only.

- **Import:** `@buildaharness/app-node`: `jsonConfigStore`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: the config file, which may hold secrets in plain text
- **Failure:** open. A corrupt file warns and reads as empty, and the next save replaces it. Other file errors are thrown.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `jsonConfigStore` | The store. | path: string | ConfigStore |
| `jsonConfigStore` | Read. |  |  |
| `jsonConfigStore` | Merge and write. | patch: object |  |

## parts.jsonl_log

An append-only log of events, one JSON object per line (`at`, `sessionId`, `kind`, `content`), in a file only its owner can read. The content is not scrubbed, so a caller turns it on deliberately. The folder is made and a file left by an older version is restricted on the first write. A logging problem is given to the app's error hook and never reaches what is being logged.

- **Import:** `@buildaharness/runtime`: `createJsonlLogger`
- **Types:** `JsonlLogFiles`, `LoggedEvent`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: one line appended per event, in the log file
- **Ports it needs:** `files` (JsonlLogFiles, required): The file calls of the platform (owner-only folder, append, restrict).
- **Failure:** open. A failed write goes to the error hook and is not thrown.
- **Limits:** Plain content, no redaction and no rotation. Reading the log back is not part of it.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createJsonlLogger` | A function that appends one line per event to the file. | filePath: string |  |

### Usage note

`createJsonlLogger(files, filePath, { now?, onError? })` gives a function that appends `{ at, sessionId, kind, content }` as one line. `files` is the platform: `makePrivateFolder`, `append` (owner-only file) and `restrict`. The folder is made and the file restricted before the first line, and again on the next line if that failed. Any failure goes to `onError` and never throws. The content is not scrubbed.

## parts.judge

One fixed question to a model as a definition: prompt, answer shape, how to read it and the verdict when there is no usable answer, with a marker phrase for side-call policy.

- **Import:** `@buildaharness/runtime`: `defineJudge`, `judgeMarkers`
- **Types:** `Judge`, `JudgeCall`, `JudgeDefinition`
- **Model calls:** 1, none when skip answers. **Approval:** none. **Effects:** none
- **Failure:** caller. The definition states the fail-safe verdict; an abort always throws. Throws: `TurnAbortedError`.
- **Limits:** The prompt and the reading of the answer are the definition's: a design needs a data form of `read`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `defineJudge` | Define a judge, then call it with an input and a model. | marker: string, system: string, schema: object | none |

### Usage note

```ts
const taskDone = defineJudge<{ task: string; output: string }, { done: boolean; reason?: string }>({
  marker: 'You judge whether an assistant actually accomplished a task',  // a phrase inside `system`
  system: PROMPT,
  schema: SCHEMA,
  input: (i) => ({ task: i.task, output: i.output }),
  read: (parsed) => { const { done } = parsed as { done?: unknown }; return typeof done === 'boolean' ? { done } : undefined },
  unusable: { failOpen: () => ({ done: true }) },   // or { failClosed: ... }
  skip: (i) => (i.output.trim() ? undefined : { done: true }),  // no call when there is nothing to judge
})
const verdict = await taskDone({ task, output }, { client, model, onUsage, signal })
```

- **Inputs:** the definition (prompt, schema, how to build the user message, how to read the answer, the fail-safe verdict, an optional skip) and, per call, `{ client, model?, onUsage?, signal?, retryReminder? }`.
- **Output:** the verdict `read` returns, or the fail-safe verdict. `read` and the fail-safe also receive the input.
- **Effects:** one model call (askModel), none when `skip` returns a verdict.
- **Failure:** as askModel with a stated choice; an abort throws `TurnAbortedError`. `defineJudge` throws when the marker is not in the prompt.
- **Marker:** `judge.marker` is the phrase a scripted client or a spending policy recognises the call by; `judgeMarkers(judges)` lists them.

## parts.judge_batch

Judges many items, one model call per batch, writing a record per answered item. Running again skips what is already judged.

- **Import:** `@buildaharness/runtime`: `judgeBatch`, `judgeBatchFrom`, `estimateBatch`, `judgedRecords`, `readBatchEntries`
- **Types:** `JudgeSpec`, `JudgeOptions`, `JudgedBatch`, `JudgeError`, `JudgeStatus`
- **Model calls:** one per batch (batchSize, default 20). **Approval:** none. **Effects:** reversible; stores: one record per item, in the record store
- **Ports it needs:** `store` (RecordStore, required): Keeps the records; it must persist for a run to resume.; `ask` (TextModel, required): The model as a function, (system, user, options?) => text. It has no schema or usage report, unlike the node model port.
- **Failure:** reports. A model failure never throws: it is reported per item, and `firstError` gives the first error text and kind (call_failed, spend_cap, unreadable; the text is outside text). A reached spending cap stops the run. A store or callback failure throws. Statuses: `stopped`, `aborted`, `budget_exhausted`, `spend_cap`, `unanswered`, `failed`, `notAsked`, `skipped`, `failedCalls`, `firstError`.
- **Limits:** A caller that must fail on a particular error (a missing key) checks before the run or reads firstError: the run itself never throws for it. render, entry, entryId, toRecord and basis are functions: a design needs a fixed, data-configured form of them. The designed temperature does not reach every model in every export: in LangGraph, langchain-openai omits it for gpt-5 models (they accept only their default, and sending another value is rejected), so those calls run at the model's default temperature.
- **Generated by the app generator as:** `step.judge_batch` (step, `judgeBatch`). A part with no template cannot be used in a design.
- **Support:** langgraph: partial, crewai: partial, mastra: partial, microsoft_agent_framework: partial

| Operation | What it does | Input | Output |
|---|---|---|---|
| `judgeBatch` | Judge the items. | items: array, system: string, listKey: string, batchSize?: number, concurrency?: number, again?: boolean | status?: "complete" \| "stopped" \| "aborted" \| "budget_exhausted" \| "spend_cap", written?: array<object>, settled?: array<string>, alreadyDone?: array<string>, skipped?: array<object>, unanswered?: array<string>, failed?: array<string>, notAsked?: array<string>, failedCalls?: number, firstError?: object |
| `estimateBatch` | How much work a run would be. Calls no model and writes nothing. | items: array, batchSize?: number, again?: boolean | total?: number, alreadyDone?: number, toJudge?: number, calls?: number |
| `judgedRecords` | The items that have a record on their current basis, with the record: what a later step may act on. Returns an array of { item, id, record } (item: the item as given; id: spec.id(item); record: what toRecord kept). A record made on an older basis is left out. | items: array | array |
| `readBatchEntries` | The readable entries of one answer. | text: string, listKey: string | array |

### Usage note

```ts
const r = await judgeBatch(threads, {
  id: (t) => t.id,
  render: async (t) => mayRead(t) ? { text: wrapped(t) } : { skip: 'excluded' },
  system: PROMPT, listKey: 'triage',
  entry: EntrySchema, entryId: (e) => e.threadId,
  toRecord: (e) => ({ ...e }),
}, { ask, store: adapterRecordStore(adapter, 'triage:'), batchSize: 20, concurrency: 3 })
```

- **Spec:** also `settle` (decided without a model), `basis` (judge again when it changes) and `userMessage` (default: texts joined by `=====`). `toRecord` returns `undefined` for "answered, nothing to keep" and `null` for "not usable".
- **Resume:** running again skips items that have a record on the same basis, so it needs a persistent store. `again: true` judges them anyway.
- **Pinned:** a record the store reports as `pinned` is not overwritten, whether pinned before or during the call.
- **Failure:** never throws for a model failure. `failed` (the call threw), `unanswered` (no usable entry) and `notAsked` are kept apart; `failedCalls` also counts unreadable answers. `firstError` is the first error of the run, `{ kind: 'call_failed' | 'spend_cap' | 'unreadable', message }` (a missing key is a `call_failed` with its text; the message is outside text, show it as such); `onBatch` gets the same as `batch.error`. A caller that must stop on one kind of error (a missing key) checks before the run. A `SpendCapReachedError` stops the run (`spend_cap`). A store failure throws.
- **Stop:** `shouldStop` sends no further batch; `signal` ends the wait and nothing more is written; `budget` counts one call per batch.
- **Spec:** `readId(shown)` turns the id the model was shown back into the item's id (see Documents of a folder).
- **Also:** `estimateBatch`, `readBatchEntries`, `memoryRecordStore`, and `judgedRecords(items, spec, store)`, the items whose record is on their current basis, with the record: what a later step (a move plan, a report) may act on, never an answer about an item as it was. What to do with them (a predicate, a destination) is the app's own two lines.
- **`ask`** is a `TextModel`: the run's `signal` arrives as `options.signal`.
- **Not covered:** retries, tool loops. Wrapping outside text is `render`'s job.

## parts.judge_injection

Asks a model whether outside text tries to steer an assistant. It only reports.

- **Import:** `@buildaharness/runtime`: `judgeInjection`, `detectInjectionEscalated`
- **Types:** `JudgeInjectionOptions`, `InjectionDetection`, `EscalatedInjectionOptions`
- **Model calls:** 0 or 1. **Approval:** none. **Effects:** none
- **Ports it needs:** `client` (ILLMClient, required): The model.
- **Failure:** caller. onUnusable is required: a verdict of the caller's choosing, or 'throw'. Throws: `ModelAnswerError`, `TurnAbortedError`.
- **Outside text:** [{"field":"reason","wrapped":false}]
- **Limits:** The system prompt is built in and not exported, so an export cannot carry it.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `judgeInjection` | Judge one text. | text: string, model?: string | flagged: boolean, reason?: string |
| `detectInjectionEscalated` | The app's own free first pass, then (only if it found nothing, the judge is on and the text is long enough to hide an attempt) one judgement. A flag from the first pass is final and costs no call; a failing judge reads as not flagged. | text: string | flagged: boolean, reason?: string |

### Usage note

```ts
const injection = await judgeInjection(page, client, { onUnusable: { failOpen: () => ({ flagged: false }) } })
const forModel = wrapUntrusted(withInjectionWarning(page, injection))
```

- `wrapUntrusted(text)` puts the text between `<untrusted_external_content>` tags and neutralises any such tag inside it. `defangUntrustedTags(text)` does only the second. Cannot fail.
- Tell the model what the tags mean: put `UNTRUSTED_CONTENT_PROMPT`, or your own wording, in its system prompt. The wrapper alone does nothing, and neither is a guarantee: an effect proposed after reading outside text still needs its own check.
- `judgeInjection(text, client, { onUnusable, model?, onUsage?, signal? })` is one model call. No word lists. An answer without a boolean `flagged` is unusable. It reports only.
- `withInjectionWarning(text, detection)` prefixes a warning to flagged text; the text is kept.

###### May a model read this

```ts
const input = buildModelInput(
  message,
  (m) => (allowed(m) ? { ok: true } : { ok: false, reason: 'excluded' }),
  (m) => `Subject: ${m.subject}\n\n${m.body}`,
)
if (input.ok) prompt.push(input.text)   // already wrapped
```

A refused item is never rendered and yields no text. A gate or renderer that throws propagates. The gate is synchronous: load stored settings first. The part guards only what goes through it; an app that wants a single choke point enforces that itself (Aielia Email does, with a source-scan test).

## parts.keyed_queue

Runs operations one after another per key and together across keys, so two steps on one record (read, wait for a model, save) cannot save over each other. A wrapper queues every method of an object by a key taken from the call; reads can be left out; the number of waiting operations can be asked.

- **Import:** `@buildaharness/runtime`: `createKeyedQueue`, `serializeByKey`
- **Types:** `KeyedQueue`, `SerializeOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. A task that fails rejects its own promise; the next task of the key still runs.
- **Limits:** In memory, one process: the queue lives as long as the object. It does not queue across tabs or processes.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createKeyedQueue` | A queue: run(key, task), pending(key?) and idle(key?). |  | none |
| `serializeByKey` | The object with every method call queued by key; a method returns a promise either way, a call with no key runs at once, and the object's own calls on itself are not queued again. |  | none |

### Usage note

`createKeyedQueue()` runs `run(key, task)` after every earlier task of the same key has settled (a failure does not stop the next); different keys run together. `pending(key?)` counts waiting and running tasks, `idle(key?)` resolves when they have settled. `serializeByKey(object, { keyOf, readOnly, queue })` wraps every method: the key is `keyOf(method, args)` (default the first argument when a string; none means the call runs at once), `readOnly` (a set, a list or a test) names methods that never wait, there is no built-in list. The object's calls on itself are not queued again, so a step that calls another cannot wait on itself. In memory, one process; a finished key leaves nothing behind.

## parts.keyed_record

Records of one kind kept as JSON files in a folder, by key: each written through a temporary file and a rename, read back through a check and an upgrade of older formats, listed, deleted. A record that does not read is reported and left as it is.

- **Import:** `@buildaharness/runtime`: `createKeyedRecordStore`, `atomicWriteText`, `safeFileStem`
- **Types:** `KeyedRecordStore`, `KeyedRecordStoreOptions`, `KeyedRecordRead`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: one JSON file per record in the folder
- **Ports it needs:** `backend` (FsBackend, required): The files.
- **Failure:** reports. get reports a corrupt record instead of throwing; put and remove throw when the files cannot be written. A failed write leaves the old file whole. Statuses: `corrupt`. Throws: `Error`.
- **Limits:** One writer at a time per key: there is no lock, so two writers racing on one key keep the later rename. The key is the file name, so a list returns the name stems, not the original ids.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createKeyedRecordStore` | The store of one folder. | dir: string, suffix: string, versionField?: string, indent?: number | KeyedRecordStore |
| `createKeyedRecordStore` | One record: ok, missing, or corrupt (invalid, or unreadable). A corrupt file is not touched. | key: string | status: "ok" \| "missing" \| "corrupt", value?: any, reason?: "invalid" \| "unreadable" |
| `createKeyedRecordStore` | Write a record atomically, making the folder first. | key: string, value: any |  |
| `createKeyedRecordStore` | Delete a record; quiet when there is none. | key: string |  |
| `createKeyedRecordStore` | Every record of the folder with its key and how it read. |  | array |
| `createKeyedRecordStore` | The path of a key's file. | key: string | string |
| `atomicWriteText` | Write a text file through a temporary file and a rename (a plain write when the backend cannot rename). | path: string, contents: string |  |
| `safeFileStem` | A file name stem for an id: unsafe characters become _, and an id that needed that gets a hash of the original appended, so two ids never share a file. | id: string | string |

### Usage note

`createKeyedRecordStore({ backend, dir, suffix, validate?, upgrade?, versionField? })` keeps one JSON file per key, `<dir>/<safeFileStem(key)><suffix>`. `put` makes the folder and writes through a temporary file and a rename (`atomicWriteText`; a plain write when the backend cannot rename), indented two spaces with no trailing newline. `get` returns `ok`, `missing` or `corrupt` (`invalid`: parsed but `validate` said no; `unreadable`: could not be read, is not JSON, or `upgrade`/`validate` threw); a corrupt file is never rewritten or deleted, so a hand edit can be mended. `upgrade(value, version)` runs before `validate`, with the value of `versionField` when one is set; reading does not rewrite the file. `list()` reads every file with the suffix. `safeFileStem` keeps a safe id and gives one that needed rewriting a hash of the original, so two ids never share a file. One writer per key: there is no lock.

## parts.keyword_pick

The safe lookup of a name that may come from model output: an own property of a table only, so a name such as `constructor` is not found.

- **Import:** `@buildaharness/runtime`: `lookupOwn`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. lookupOwn throws for an unknown name. Throws: `Error`.
- **Limits:** The table and the message are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `lookupOwn` | The item called name; throws with the described message when there is none. | all: object, name: string | none |

### Usage note

`lookupOwn(all, name, describe)` (`keyword-pick.ts`) is the safe lookup of a name that may come from model output: an own property only, so "constructor" is not found; an unknown name throws `describe(name)`. (The keyword-counting picks were removed 2026-12-09 with the other word-list parts.)

## parts.layer_policy

Routes the harness's optional layers through its layer policy: the five semantic escalations, the opt-in layers and the model's injection check. An explicit environment value for a layer always wins, then the policy's decision (adaptive mode only), then the default (on). A plan only restricts: it never switches a layer on, and the injection check can be skipped only on a proof that no untrusted content or no tool-capable next step exists. Any error gives the static behaviour.

- **Import:** `@buildaharness/runtime`: `SEMANTIC_ESCALATIONS`, `ESCALATION_ENV`, `explicitEnvOverride`, `optInLayerEnabled`, `turnPolicyBudget`, `resolveEscalationPlan`, `resolveOptInPlanFrom`, `escalationEnabled`, `escalationHookWired`, `harnessGatePolicy`, `injectionDetectionEnabled`, `decisionNote`
- **Types:** `SemanticEscalation`, `EscalationPlan`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.
- **Limits:** Which opt-in layers are switched on, the signals read off the app's classification and the names of the environment values are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `resolveEscalationPlan` | The policy that executes for a turn's signals. |  |  |
| `escalationEnabled` | Whether a layer's model form runs this turn. |  |  |

### Usage note

`resolveEscalationPlan(mode, signals, state, rules, budget, enabledOptIn)` gives the policy that executes; `escalationEnabled`, `optInLayerEnabled` and `injectionDetectionEnabled` answer whether a layer runs.

- **Order:** explicit environment value, then the plan's decision (adaptive only), then on. A plan only restricts.
- **Failure:** any error gives the static behaviour; the injection check stays on unless there is no untrusted content or no tool-capable next step.
- **Not covered:** which opt-in layers are on and the signals (the app passes them).

## parts.layer_switches

The user-facing on/off surface for a set of reasoning layers (or checks), over rows of data with one environment flag each: the saved choices are written into the environment the layers already read, an operator's own value wins and shows as pinned, a layer without a flag is locked, a follower is on exactly when its leader is, and a layer whose requirement is off is reported, not changed. Also the change of one choice (refusing an unknown, locked or following id), the cleaning of a saved value and the grouped listing.

- **Import:** `@buildaharness/runtime`: `createLayerSwitches`, `LayerSettingError`
- **Types:** `LayerRowBase`, `LayerChoices`, `AppliedLayers`, `LayerSwitchesOptions`, `LayerSwitches`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the environment object it is given (the layers' own flags)
- **Failure:** closed. withLayerChoice throws LayerSettingError for a change that is not allowed; nothing else throws. Throws: `LayerSettingError`.
- **Limits:** What the rows say (flags, defaults, cost and evidence wording) and what each layer does are the app's. It sits on the `features` resolution for the saved-choice-else-default rule; `requires` is reported and never enforced. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createLayerSwitches` | The switches of a row table. |  | LayerSwitches |
| `createLayerSwitches` | Make an environment reflect the choices; idempotent; returns the ids pinned by a value set elsewhere. | choices?: object, env: object | pinned?: array<string> |
| `createLayerSwitches` | What a layer does now: the saved choice, else its default; a pinned layer reports its environment value. | id: string, choices?: object, pinned?: array<string>, env: object | boolean |
| `createLayerSwitches` | The choices after setting (or, with undefined, clearing) one layer; throws LayerSettingError for an unknown, locked or following id. | choices?: object, id: string, on?: boolean |  |
| `createLayerSwitches` | Only the known, toggleable layers with a boolean. | raw: any |  |
| `createLayerSwitches` | One line per layer that is on but does nothing because a layer it needs is off. | choices?: object, pinned?: array<string>, env: object | array |
| `createLayerSwitches` | The grouped listing with marks (on, off, locked, follows), notes (changed, pinned), cost, evidence, needs and caution. | choices?: object, pinned?: array<string>, env: object | string |

### Usage note

`createLayerSwitches(rows, { sections, footer, listHint })`: the on/off surface for reasoning layers, over rows with one environment flag each.

- `applyLayerSettings(choices, env)` writes the saved choices into `env` and is idempotent; a flag holding a value this module did not write is the operator's, wins, and the layer is returned as pinned. A pinned value reads as on unless it is an off word.
- A row without a flag is locked; a row with `followsLayer` has no switch and is on exactly when its leader is; `requires` is reported by `layerWarnings` and the listing, never enforced.
- `withLayerChoice` throws `LayerSettingError` for an unknown, locked or following id, so a typo never persists; `sanitizeLayerChoices` drops anything else from a saved value; `formatLayerListing` groups the rows, with the app's headings and footer.

## parts.layer_telemetry

Writes the outcome row of a reasoning layer (enums, counts, ids and costs only, built by the harness) to the local experience store under a key. Observational: no row, an unavailable store or a store that throws changes nothing.

- **Import:** `@buildaharness/runtime`: `recordLayerTelemetry`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: one entry of the experience store
- **Failure:** reports. Never throws.
- **Limits:** What the rows say is the harness's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `recordLayerTelemetry` | Store a copy of one row under a key. | row?: object, key: string |  |

### Usage note

`recordLayerTelemetry(store, row, key)` stores a copy of a layer-outcome row in the experience store under `key`. No row, an unavailable store or a store that throws changes nothing, and it never throws.

## parts.link_graph

Typed links between the items of a record, generic over the app's link type: drawing a link by hand (origin drawn, never changed by a model; drawing a proposed one confirms it; a duplicate and a circle over the kind named acyclic are refused), the circle check, the next link id, a confidence clamped to 0..1, and the one place a model's proposed link is built.

- **Import:** `@buildaharness/runtime`: `clampConfidence`, `nextLinkId`, `wouldCycle`, `drawLink`, `proposedLink`
- **Types:** `GraphLinkEnd`, `GraphLink`, `DrawMessages`, `DrawResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** What a link is and its wording are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `clampConfidence` | A confidence between 0 and 1, or nothing. |  | none |
| `nextLinkId` | The next free link id. | prefix?: string | string |
| `wouldCycle` | Whether the link would close a circle. | kind: string, type: string, from: string, to: string | boolean |
| `drawLink` | The links with the drawn link, or the reason it was refused. | from: string, to: string, kind: string, type: string, now: string | none |
| `proposedLink` | A link a model proposed. |  | none |

### Usage note

`drawLink`, `proposedLink`, `wouldCycle`, `nextLinkId`, `clampConfidence` (`link-graph.ts`) are typed links between the items of a record, generic over the app's link type. A link the person draws is origin `drawn` and a model can never change it; drawing one a model only proposed confirms it; an already existing one and, for the kind named `acyclic`, a circle are refused with the app's words. A link a model proposes gets its id, a confidence clamped to 0..1 and origin `proposed` in one place. The app builds its own link from the base with `make`.

## parts.list_view

A list a screen draws, over any item type: rows with group headers, the window of rows to draw for a scroll position, the scroll that keeps a row in view, keyboard movement that skips headers, and the keys of a shift-selected range.

- **Import:** `@buildaharness/runtime`: `groupListRows`, `dayKey`, `todayOrEarlier`, `windowRange`, `scrollToRow`, `itemIndices`, `nextActive`, `rangeKeys`
- **Types:** `ListRow`, `WindowRange`, `NavKey`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Cannot fail on typed input; an empty list gives no active row.
- **Limits:** Sorting, threading and what a row shows are the app's; this is the row list and how it moves.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `groupListRows` | Rows for the items in order, with a header row before each new group. |  | array |
| `todayOrEarlier` | "Today" for a date on or after the day of `now`, else "Earlier". | iso: string | string |
| `windowRange` | The rows to draw for a scroll position: the visible ones plus an overscan. | scrollTop: number, viewport: number, rowHeight: number, total: number, overscan?: number | start: number, end: number |
| `scrollToRow` | The scroll position that shows a row with the least movement. | scrollTop: number, viewport: number, rowHeight: number, index: number | number |
| `itemIndices` | The indexes of the item rows. |  | array |
| `nextActive` | The next active row for ArrowDown, ArrowUp, Home or End, skipping headers. | active?: number, key: "ArrowDown" \| "ArrowUp" \| "Home" \| "End" | number |
| `rangeKeys` | The keys of the item rows between two row indexes, in either order. | a: number, b: number | array |

### Usage note

```ts
const rows = groupListRows(items, (i) => todayOrEarlier(i.date, now), (i) => i.id)
const { start, end } = windowRange(scrollTop, viewportHeight, rowHeight, rows.length)
const next = nextActive(rows, active, 'ArrowDown')      // skips header rows
const ids = rangeKeys(rows, anchor, active, (item) => item.id)
```

- **Generic:** over any item type; a header row is part of the row sequence, so a window counts it. `scrollToRow` gives the scroll that shows a row with the least movement.
- **Effects:** none.

## parts.log_redaction

Redaction of secrets in text that is logged or shown. URL credentials and query values are masked; the app adds its own patterns as data (a regular expression and what replaces it, optionally only a named group).

- **Import:** `@buildaharness/runtime`: `redactUrlCredentials`, `createRedactor`, `MASK`
- **Types:** `RedactionPattern`, `Redactor`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure text functions; an invalid pattern fails where the app builds it.
- **Limits:** It finds what the patterns describe. A secret that no pattern describes is not found.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `redactUrlCredentials` | A URL with user:password and every query value masked; text that is not a URL, or has nothing to hide, comes back unchanged. | text: string | string |
| `createRedactor` | A redactor over patterns, masking URL credentials in URL-shaped words first (unless turned off). | patterns?: array<object>, urls?: boolean | Redactor |
| `createRedactor` | The text with secrets masked. | text: string | string |
| `createRedactor` | The names of the patterns that match the text. | text: string | array |

### Usage note

```ts
redactUrlCredentials('https://u:pw@h/x?key=1')   // 'https://***:***@h/x?key=***'
const redact = createRedactor([{ name: 'bearer', pattern: /Bearer (?<secret>\S+)/ }])
redact.line('call https://u:p@h with Bearer abc')
```

- **Failure:** none. A secret that no pattern describes is not found.

## parts.loop_notes

The wording of the notes put in front of the model during a tool turn (a pre-check conflict, a failed attempt, a message the user sent mid-turn, investigation findings) as a table of headers, and the one rule that lays the items under a header.

- **Import:** `@buildaharness/runtime`: `renderLoopNote`, `createLoopNoteMessages`
- **Types:** `LoopNoteWording`, `LoopNoteTable`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. No failure of its own.
- **Limits:** The words are the app's. When a note is shown and how it is recognised are the proposer's (parts.harness_proposer).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `renderLoopNote` | The header, a newline, then the items as bullet lines or as paragraphs. | items: array<string> | string |
| `createLoopNoteMessages` | The four message builders of a wording table (review, recovery, steering, investigation). |  |  |

### Usage note

`createLoopNoteMessages({ review, recovery, steering, investigation })` turns a table of headers (`{ header, layout?: 'bullets' | 'paragraphs' }`) into the four message builders the harness proposer wants; `renderLoopNote(wording, items)` is the one layout rule (header, newline, `- item` lines or items separated by a blank line). The words are the app's.

## parts.loop_pause

What a tool loop that stopped becomes, and how a loop resumed after an approval hands a further pause back: a staged action waits for approval, or is applied at once under the skip switch or for the running step of a trust-approved plan (never for a batch confirmation), or the loop gave up and the turn escalates; a pause reached while resuming is read under a high-risk classification and its user message was already recorded.

- **Import:** `@buildaharness/runtime`: `createLoopPause`
- **Types:** `LoopPausePorts`, `LoopPause`, `LiveCallbacks`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the transcript and staged actions, through the ports
- **Failure:** reports. An error of a port goes out unchanged.
- **Limits:** The approval service, the result shapes and the log lines are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createLoopPause` | The pause result builder and the resume options builder. |  | LoopPause |

### Usage note

`createLoopPause(ports)` returns `buildPauseResult` and `loopResumeOptions`, the two functions that call each other when a tool loop stops: a staged action waits for approval (or is applied at once under the skip switch, or for the running step of a trust-approved plan, never for a batch confirmation), or the loop gave up and the turn escalates; the options of a loop resumed after an approval hand a further pause back to the first, under a high-risk classification and with the user message already recorded. The approval service, the result shapes and the log lines are the app's.

## parts.mail_accounts

The list of connected mail accounts kept in a settings store (one record per account: route, address, privacy switches, permissions, review window), with a refusal to store anything secret, and the one sign-in state machine every route shares. Also what the Email screens keep about accounts (the accounts chosen from the computer's own mail program, their privacy defaults, the review window of each) and the connect-and-settings app over it (`createMailAccountsApp`: accounts, sign in, reopen, privacy, window, switches, disconnect, delete everything, as one list of named actions); the surface gives the settings store and the platform that reaches an IMAP account and keeps its password, and a sign-in never puts the password in a result.

- **Import:** `@buildaharness/runtime/mail`: `AccountStore`, `AccountStoreError`, `nextSignInState`, `describeSignInState`, `localAccountId`, `loadLocalAccounts`, `saveLocalAccounts`, `removeLocalAccountList`, `loadLocalPrivacy`, `windowFor`, `createMailAccountsApp`, `ACCOUNT_ACTION_INPUTS`
- **Types:** `AccountRecord`, `RouteId`, `SignInState`, `SignInEvent`, `ImapServerRecord`, `LocalAccountEntry`, `MailAccountsDeps`, `MailAccountsActions`, `MailAccountsApp`, `MailSettingsAccount`, `SignInResult`, `AccountActionName`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the account list in settings
- **Failure:** reports. A record holding a password or token, a duplicate or an unknown account is an AccountStoreError with a code. Throws: `AccountStoreError`.
- **Limits:** Secrets never go in a record; they live in the secret store under the account id.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `nextSignInState` | The next sign-in state for an event; an event that does not fit leaves the state unchanged. |  | SignInState |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_app

Email behind the shared app-to-screen interface: one list of action names and inputs (catch up, senders, filing, spam, rules, to-do, ask, draft, reply, locate, search, move filed mail, undo moves, organise, undo change) for screens, the command line and the offline sample. Moving and organising are approval kinds: an action only puts them up, and only the surface's resolve, called for a person, runs them; no action and no model tool holds resolve. Prompts and model answers are never events here. Without a workbench (no model) only search is there.

- **Import:** `@buildaharness/runtime/mail`: `createMailboxEmailAppWith`, `workbenchActions`, `organiseActionsWith`, `EMAIL_ACTION_INPUTS`, `JUNK_MOVE_KIND`, `ORGANISE_KIND`, `junkMoveKind`, `organiseKind`
- **Types:** `MailboxEmailActionsOf`, `MailboxEmailAppOf`, `OrganiseOutcome`, `EmailActionName`
- **Model calls:** 0. **Approval:** built_in. **Effects:** reversible; stores: mail moves, only after a person's approval; network: the model behind the workbench
- **Ports it needs:** `runOrganise` (RunOrganise, required): Runs one organising tool behind the host's tool policy.
- **Failure:** reports. An action that is not in the list says so; a decision that is not approved changes nothing.
- **Limits:** The kinds that move mail are staged; a surface that never calls resolve never moves anything.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createMailboxEmailAppWith` | The app of one open mailbox. |  | MailboxEmailAppOf |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_change

Organising mail as a decision: a change (move, label, archive, read, star) is previewed row by row (subject, folders and marks before and after), shown to a person, applied only for exactly the messages and change that were shown, logged with the state before, and put back through that log. A message that changed since is reported on undo, never touched. More than one message needs a confirmation; no more than 200 in a request. The log is in memory for the session.

- **Import:** `@buildaharness/runtime/mail`: `previewChange`, `applyChange`, `undoAction`, `createMailDecisions`, `EmailActionLog`, `describeChange`, `pendingChangeKind`, `organiseApprovalKind`, `junkMoveApprovalKind`, `undoChangeKind`, `BULK_CEILING_PER_TURN`
- **Types:** `EmailChange`, `MessageState`, `MailAction`, `PreviewRow`, `BulkPreview`, `UndoResult`, `ActionContext`, `MailCachePort`, `MailDecisions`
- **Model calls:** 0. **Approval:** built_in. **Effects:** reversible; stores: the mailbox: folders, read and star marks; network: the mail server the provider talks to
- **Ports it needs:** `provider` (EmailProvider, required): The mail backend, written by the host.
- **Failure:** reports. Refused with an EmailActionError: ceiling, needs_confirmation, not_found, already_undone; partial carries the changes that did happen so they can be undone. A provider failure is an EmailProviderError. Throws: `EmailActionError`, `EmailProviderError`.
- **Limits:** Only an approval applies a change: use it through parts.approval and never offer approve to a model. The log lives in the session (no stored log yet), so a restore reaches changes made since the app opened. Mail text in a subject is outside text.
- **Generated by the app generator as:** `decision.mail_organise` (decision, `applyChange`), `decision.mail_junk_move` (decision, `applyChange`), `decision.mail_restore` (decision, `undoAction`). A part with no template cannot be used in a design.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `previewChange` | What a change would touch, row by row. Changes nothing. | change: object, messageIds: array<string> | BulkPreview |
| `applyChange` | Applies a change and logs it with the state before. Several messages need confirmed: true; more than the ceiling is refused, unless the context says noCeiling (only a change the owner confirmed on a review screen). | change: object, messageIds: array<string>, confirmed?: boolean | MailAction |
| `undoAction` | Puts each message back as it was, unless it changed since the action or is gone: those are reported. | actionId: string | UndoResult |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_command

The `/email <subcommand>` line for every surface: review, catchup, spam, todo, reply, file, rules, undo. It parses the line against the fixed subcommand list only (never against mail text), words the usage and the one-line summary of each, and says that no account is connected when none is. The surface runs the action through the shared mail code and shows what comes back.

- **Import:** `@buildaharness/runtime/mail`: `EMAIL_SUBCOMMANDS`, `emailUsageLines`, `parseEmailCommand`, `formatEmailCommand`
- **Types:** `EmailSubcommand`, `EmailCommand`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Nothing to fail: an unknown word is an `unknown` result that lists the subcommands.
- **Limits:** Parsing and wording only; running a subcommand is the surface's call into the mail code.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `parseEmailCommand` | Parse the words after /email: help, unknown, or a subcommand to run with its arguments. | args: array<string> |  |
| `emailUsageLines` | The usage lines of every subcommand. |  | array |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_credentials

Sign-in for mail accounts: the OAuth authorisation-code flow with PKCE (consent address, state check, code exchange through a network port), token sources that keep a refresh or short-lived token in a secret store and renew it, single sign-on through an operating-system broker, and secret stores (in memory, session-only fallback, encrypted browser storage). Tokens and codes never appear in an error message.

- **Import:** `@buildaharness/runtime/mail`: `OAuthSignIn`, `GOOGLE_OAUTH_ENDPOINTS`, `MICROSOFT_OAUTH_ENDPOINTS`, `RefreshTokenSource`, `ShortLivedTokenSource`, `ssoTokenSource`, `InMemorySecretStore`, `SessionFallbackSecretStore`, `IndexedDbSecretStore`, `SecretStoreError`, `OAuthError`
- **Types:** `SecretStore`, `OAuthProviderEndpoints`, `OAuthSignInOptions`, `SsoBroker`, `TokenSource`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: tokens in the secret store; network: the provider token endpoint
- **Ports it needs:** `broker` (SsoBroker, optional): The operating-system sign-in the desktop app supplies; the keychain, network and secret store for the other sign-in routes are options of the classes.
- **Failure:** reports. A denied or mismatched redirect is an OAuthError with a code; a token that can no longer be renewed is a SignInNeededError. Throws: `OAuthError`, `SignInNeededError`.
- **Limits:** The client id and redirect address come from the host. Whether Google returns a refresh token in a browser is unverified.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `ssoTokenSource` | A token source over an operating-system broker; the token is held in memory only. |  | TokenSource |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_data

Data controls for mail: what may be done on its own, the spending cap, disconnecting one account (token, cache, settings, host extras; with the steps to revoke the grant at the provider) and deleting all mail data.

- **Import:** `@buildaharness/runtime/mail`: `loadMailPermissions`, `saveMailPermissions`, `disconnectAccount`, `deleteAllMailData`, `revokeInstructions`, `MAIL_PERMISSIONS_KEY`
- **Types:** `MailPermissions`, `MailDataDeps`, `DisconnectResult`, `RemovableSettings`
- **Model calls:** 0. **Approval:** none. **Effects:** irreversible; stores: the account tokens, cache and settings
- **Ports it needs:** `deps` (MailDataDeps, required): The cache, the secret store, the settings store and the host extras.
- **Failure:** reports. A failing store rejects; nothing is reported as removed that was not.
- **Limits:** The grant at the provider stays until the person revokes it; the result carries the steps.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `disconnectAccount` | Remove one account token, cache, privacy settings and extras; the result says how to revoke the grant. |  | DisconnectResult |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_draft

Reply drafting with marked gaps and a facts check: a reply in the owner's voice that states only facts from the thread, memory or what the owner said, with a marked gap (the shared gap marker) where it lacks one. The thread is the only source for the facts check, which runs by default only for a draft the model reports as stating a date, price or commitment, is behind the spend cap, and marks claims the thread does not back with the shared unverified mark; a check that could not run says so. The article model and the claim check are ports. Saved to Drafts, never sent.

- **Import:** `@buildaharness/runtime/mail`: `draftReplyWith`, `saveReplyDraftOf`, `replyRecipients`, `replySubject`, `unverifiedSpan`, `draftThreadSources`, `DRAFT_SYSTEM_PROMPT`, `pendingSuggestions`, `suggestionPreview`, `stagedFromDraft`
- **Types:** `DraftPorts`, `DraftReplyInputOf`, `DraftResultOf`, `EmailReplyDraftOf`, `DraftModel`, `DraftFlag`, `FactsRun`, `DraftThreadSource`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: a draft in the provider's Drafts folder, only when saved; network: the model behind the model function
- **Ports it needs:** `ports` (DraftPorts, required): The record the draft is kept in and the facts check; the model is a text function in the input.
- **Failure:** reports. Returns ok false with a reason when there is no thread, the thread is excluded, or the answer cannot be read.
- **Limits:** The text still carries marks until the owner clears them: the send path refuses a gap or an unverified mark.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `draftReplyWith` | Write the draft and run the facts check when it is due. |  | DraftResultOf |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_first_run

Which step of a mail app's first run comes next: the mail account first, then the AI connection, then the app. Pure; with no mail account an app opens a sample mailbox instead.

- **Import:** `@buildaharness/runtime/mail`: `nextMailFirstRunStep`
- **Types:** `MailFirstRunStep`, `MailFirstRunState`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Nothing to fail.
- **Limits:** Where the account and the connection are kept is the app's own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `nextMailFirstRunStep` | The next step: account, ai or ready. | account: boolean, connection: boolean | string |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_html_rules

The string rules of the safe mail HTML reader: the allow-list of elements, the formatting that is harmless (colour, weight, alignment, sized text, padding, each against a strict pattern; no url(), position or negative margin), when text is hidden from a person (display none, zero size, text colour equal to its background), which link targets are kept (http, https, mailto, tel), a link whose text names another host than its destination, the sandboxed frame's document (a CSP that loads nothing) and a display name that shows another address. Everything is a function of strings; the DOM walk that reads elements stays the app's.

- **Import:** `@buildaharness/runtime`: `safeStyleText`, `isHiddenStyle`, `linkTarget`, `linkMismatch`, `mailLinkMarkup`, `mailFrameDocument`, `plainTextAsMailHtml`, `senderMismatch`, `escapeMailHtml`, `styleProperties`, `declaredStyle`, `declaredBackground`, `normaliseCss`, `safeSize`, `safePadding`, `isSafeColour`, `isRemoteSource`, `shownHost`, `hostOf`, `MAIL_ALLOWED_TAGS`, `MAIL_DROP_WITH_CONTENT`, `MAIL_PRESENTATIONAL`, `MAIL_STYLE_RULES`
- **Types:** `HiddenInput`, `SafeStyleInput`, `SenderCheck`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a value that does not match is dropped.
- **Limits:** A safety path: the allow-lists are the allow-lists, and the sanitiser output is pinned byte for byte by the reader tests. Reading elements (a DOM parser) is the app's platform binding.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `safeStyleText` | The formatting of one element that is safe to show, as a style value (empty when none). | tag: string, style: string, align: string, bgcolor: string, colorAttribute: string | string |
| `linkTarget` | The link target to keep, or nothing for another scheme, a relative or a fragment link. | href: string | none |
| `linkMismatch` | Whether the link text names another host than the destination. | text: string, href: string | boolean |
| `senderMismatch` | Whether a display name shows an address on another domain than the real one, with a detail sentence. | from: object | mismatch: boolean, detail?: string |

### Usage note

The string rules of the safe mail reader (`mail-html-rules.ts`): `MAIL_ALLOWED_TAGS`, `MAIL_DROP_WITH_CONTENT`, `MAIL_PRESENTATIONAL`; `safeStyleText({ tag, style, align, bgcolor, colorAttribute })` keeps only formatting that passes a strict pattern (colour, weight, alignment, sized text, padding; no `url()`, no position, no negative margin) and returns a style value; `isHiddenStyle` says whether text is invisible (display none, zero size, text colour equal to its background); `linkTarget` keeps only http, https, mailto and tel targets; `linkMismatch(text, href)` flags a link whose text names another host; `mailLinkMarkup`, `mailFrameDocument(body, allowRemoteImages)` (a CSP that loads nothing) and `plainTextAsMailHtml`; `senderMismatch(from)` flags a display name that shows another address. All take strings and return strings or booleans. The DOM walk that reads elements and calls them stays in the app (a DOM parser is a platform binding). This is a safety path: a value that does not match is dropped, never passed through.

## parts.mail_imap_sign_in

Connecting an IMAP account with an app password: the typed input is checked and resolved to a server (a preset, or a plain host name; no scheme, no port), the hosts are registered and the password handed to the platform's keychain, the login is tested by listing the folders, and only then is the account record saved; any failure after the password was stored removes it again, so a wrong try leaves nothing behind. Failures come back as one error with a code (invalid_input, wrong_password, host_unreachable, host_rejected, server_error, duplicate) and a sentence for the screen, specific to the provider where that helps. Also: the provider for a saved account behind the permission switches, reopening after a restart, signing out, and turning an Apple Mail account description into form values (never a password).

- **Import:** `@buildaharness/runtime/mail`: `signInImap`, `removeImapAccount`, `buildImapProvider`, `reopenImapAccount`, `resolveImapServer`, `describeImapFailure`, `suggestImapSettings`, `ImapSignInError`
- **Types:** `ImapPlatform`, `ImapSignInInput`, `ImapSignInDeps`, `ImapSuggestion`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the account store given; the platform's keychain; the mail server; network: the mail server
- **Ports it needs:** `deps` (ImapSignInDeps, required): The platform (the transport for one account (the desktop one talks to Rust, which holds the password), and the removal of a stored password) with the account store.
- **Failure:** reports. Throws an ImapSignInError with a code and a sentence; the password is never in the message, a log line or the record. Throws: `ImapSignInError`.
- **Limits:** The password is typed once and handed to the platform; nothing here keeps it. The transport, the keychain and the host allow-list are the host's. Only IMAP on the secure port is supported.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `resolveImapServer` | The server for the typed input, or a refusal in plain words. | preset?: string, address: string, user?: string, imapHost?: string, smtpHost?: string, password: string | ImapServerRecord |
| `signInImap` | Connect one account: register hosts, store the password, test the login, save the record; undone on failure. | preset?: string, address: string, user?: string, imapHost?: string, smtpHost?: string, password: string, windowDays?: number | AccountRecord |
| `removeImapAccount` | Sign out and forget: the stored password goes, then the record. | id: string |  |
| `suggestImapSettings` | Form values from an Apple Mail account; an account that cannot be used says why. |  | ImapSuggestion |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_junk

Layered junk judgement. Exact signals first, with no model: senders and domains that fill the owner's Junk folder and that the owner never wrote to, and senders whose mail the owner kept. Then the sender profile (person, business, newsletter, notification, cold outreach, suspicious, unknown: only the deceptive kinds can be spam) and one model call per sender for the rest, shown a few of the owner's own examples. Then guards that only ever lower a verdict: mail from anyone the owner wrote to is never spam, and a thread with no triage record, or one that needs a reply, is never spam. Doubt is unsure, and unsure leaves the mail where it is. Learning counts only mail the privacy gate lets a model read.

- **Import:** `@buildaharness/runtime/mail`: `classifyJunk`, `learnJunkSignals`, `exactJunkVerdict`, `overrideJunk`, `parseJunkAnswer`, `newestInboundSender`, `InMemoryJunkStore`, `proposeJunkMoves`, `JUNK_SYSTEM_PROMPT`, `buildSenderProfiles`, `classifySenders`, `setSenderKind`, `parseSenderAnswer`, `InMemorySenderStore`, `SENDER_SYSTEM_PROMPT`, `SPAM_KINDS`, `SENDER_KIND_LABEL`, `classifyMailJunk`
- **Types:** `JunkVerdict`, `JunkStore`, `JunkSignals`, `JunkModel`, `ClassifyJunkOptions`, `ClassifyJunkResult`, `SenderProfile`, `SenderRecord`, `SenderStore`, `SenderKind`, `SenderModel`, `MailJunkOptions`, `KeptJunkVerdict`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the verdict and sender records in the stores given; network: the model behind the model function
- **Ports it needs:** `o` (ClassifyJunkOptions, required): The account, the signals, the stores and the model function (text in, text out).
- **Failure:** reports. A thread with no usable answer keeps no verdict, which leaves it in the inbox; a failed call is counted.
- **Limits:** It only judges: moving mail to Junk is a separate, previewed decision (the mail change part), never done here. A verdict the owner set by hand is never changed.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `classifyJunk` | Judge threads: learned signals, sender profiles, then the model, then the guards. |  | ClassifyJunkResult |
| `learnJunkSignals` | Count the owner's own history into exact signals; structure only, no model. |  | JunkSignals |
| `classifyMailJunk` | The same judgement over the threads of a mail source, for a design (judgement key `junk`): the signals are learned from the mailbox itself, a sender with a kind in the profile records is decided from it, the reply guard reads the review records, one question goes out per sender, and the answers are kept in a record store (a verdict with userOverridden is never changed; a thread judged since its last mail is left alone unless again). The result reads like a judgement's (written, settled, alreadyDone, skipped, unanswered, failedCalls). Mail the privacy gate withholds is not listed. |  | JudgeResult |
| `classifySenders` | Settle what kind of sender each address is: structure first, one model look per sender it cannot place. |  | ClassifySendersResult |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_local

Mail already downloaded to this computer by a desktop mail program, as an account behind the one provider interface: read-only access through a source port (accounts, mailboxes, message rows, recipients, raw bodies, a cheap change mark), listing, reading and searching by subject and sender, changes (move, read, flag, save a draft) only through an optional actions port, and never sending or deleting. Also the folder kinds from names (and, for names in another language, one model question that sees folder names only), the owner's own address inferred from the Sent folder, and recent inbox counts per account. Apple Mail's scripted actions are one adapter: a named, allow-listed action with plain arguments, never script text built from mail.

- **Import:** `@buildaharness/runtime/mail`: `createLocalMailProvider`, `LocalMailProvider`, `AppleMailActions`, `tauriScriptRunner`, `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts`, `mapLocalSourceError`, `LocalSourceError`, `isLocalOnlyAccount`
- **Types:** `LocalMailSource`, `LocalMailActions`, `LocalMailProviderOptions`, `LocalMessageRef`, `ScriptRunner`, `ScriptKind`, `LocalMessageRow`, `LocalMailboxRow`, `LocalDiscovery`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: mail moved, marked or drafted through the program, only when actions are given; network: the model behind the folder question
- **Ports it needs:** `source` (LocalMailSource, required): Reads the mail program's local store, read-only.; `actions` (LocalMailActions, optional): The program's own automation for move, read, flag and draft.
- **Failure:** reports. A source error carries a code (unsupported platform, not found, permission denied, unsupported layout, body not on this computer, message not found); a refused change is an invalid_argument with a plain reason; a script error becomes an error a person can act on. Statuses: `unsupported_platform`, `permission_denied`, `invalid_argument`.
- **Limits:** It holds only what the program downloaded, there is no server to search, and it never sends or deletes. The source and the scripts are written by the host (the desktop app binds them to native commands). Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createLocalMailProvider` | The provider over a local mail source; ids are a<rowid>, m<mailbox>, c<conversation>. | concurrency?: number | EmailProvider |
| `resolveFolderKinds` | Ask the model once what folders the name table does not know are; folder names only, anything unclear stays custom. |  |  |
| `inferOwnAddress` | The owner's address: the commonest sender in Sent, else the commonest recipient in recent inbox mail. | localAccountId: string | string |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_offline_session

The /email commands over the fake provider and an invented sample mailbox, with no network and no model, so the whole read, triage, to-do and draft path runs through the same shared code a connected account uses and can be driven by piped input. Models are injectable; the defaults are fixed stand-ins that answer from the generator's own labels. Sending is never done without an explicit approve of the fingerprint shown. The reply drafter, the read-only tool runner, the organising call and the send coordinator are ports.

- **Import:** `@buildaharness/runtime/mail/testkit`: `createOfflineMailSession`, `OfflineMailSession`, `sampleTriageModel`, `sampleDraftModel`, `sampleJunkModel`
- **Types:** `OfflineSessionPorts`, `OfflineEmailSessionOptions`, `OfflineCatchUp`, `OfflineReview`, `OfflineSpam`, `OfflineReply`
- **Model calls:** 0. **Approval:** none. **Effects:** none; stores: in memory only
- **Ports it needs:** `ports` (OfflineSessionPorts, required): The reply drafter, the read-only tool runner, the organising call and the send coordinator.
- **Failure:** reports. A staged message that changed after it was shown needs approving again; an unknown staged id throws an EmailSendError. Throws: `EmailSendError`.
- **Limits:** For tests and offline demonstrations only; it reads no real mail.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createOfflineMailSession` | A session over the sample mailbox; then review(), catchUp(), spam(), todo(), reply() and approve(). |  | OfflineMailSession |

### Usage note

```ts
import { generateSyntheticMailbox, FakeEmailProvider, GmailFixtureServer, PROVIDER_CONFORMANCE_CHECKS } from '@buildaharness/runtime/mail/testkit'
const mailbox = generateSyntheticMailbox({ seed: 7 })               // the same seed, the same mailbox
const provider = new FakeEmailProvider(mailbox)                      // in memory; sync tokens are change-log positions
const network = new GmailFixtureServer(mailbox).port                 // a NetworkPort that answers like the Gmail API
for (const check of PROVIDER_CONFORMANCE_CHECKS) await check.run(makeProvider)   // a provider factory; throws, naming the failed expectation
```

- **A separate entry on purpose:** `@buildaharness/runtime/mail/testkit` is for tests and offline demos; the shipped `mail` entry does not carry it.
- **Contents:** the synthetic mailbox, `FakeEmailProvider`, `FixtureLocalSource` (a local-mail source), the Gmail, Graph and IMAP fixture servers (the first two are a `NetworkPort`, the IMAP one an `ImapTransport`), `PROVIDER_CONFORMANCE_CHECKS` and `CACHE_CONFORMANCE_CHECKS`, and the labelled corpus, hostile set and question set with their baselines (`unansweredQuestionBaseline`, `junkFolderOnlyBaseline`, `ruleLeaks`).
- **The cache contract** (`EmailCache`, `InMemoryEmailCache`, `matchesMessageQuery`) is in the `mail` entry, since the app uses it: any cache (memory, IndexedDB, SQLite) must pass `CACHE_CONFORMANCE_CHECKS`.
- **Not this:** the app's offline session (it wires the app's own triage, send and organise modules) stays in the app.

## parts.mail_organise

Reversible organising tools a chat model may call (move, label, archive, mark read, flag, snooze) on top of the action log: one message runs with an undo, several become a pending preview that only the surface can confirm, a second change in a turn previews, and a call proposed after reading mail text is staged. The tool policy is a required port.

- **Import:** `@buildaharness/runtime/mail`: `runMailOrganiseTool`, `confirmPending`, `rejectPending`, `wakeDueSnoozes`, `runEmailUndo`, `OrganiseSession`, `SnoozeStore`, `MAIL_ORGANISE_TOOL_NAMES`
- **Types:** `OrganiseDeps`, `OrganiseResult`, `OrganisePolicy`, `PendingChange`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: mail moved or marked, logged with a pre-image; network: the mail server
- **Ports it needs:** `policy` (OrganisePolicy, required): The host tool policy; it decides before anything runs.
- **Failure:** reports. A denied or invalid call returns a result with status denied or error and a reason; nothing runs.
- **Limits:** Results for the model carry counts and ids, never subjects. A change runs without the person only when it is a single message.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runMailOrganiseTool` | Run one organising tool behind the policy. | name: string |  |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_providers

The three mail backends behind the one provider interface: Gmail and Microsoft Graph over a fetch-like network port and a token source, and IMAP over a transport port, with their pure protocol helpers (MIME header and body coding, IMAP wire parsing, provider presets). Credentials never enter the part: the token source and the transport are ports the host writes over its secret store and its sockets.

- **Import:** `@buildaharness/runtime/mail`: `createGmailProvider`, `createGraphProvider`, `createImapProvider`, `GmailEmailProvider`, `GraphEmailProvider`, `ImapEmailProvider`, `networkFromFetch`, `imapPreset`, `IMAP_PRESETS`, `buildRawMessage`, `parseRawMessage`, `parseMail`, `parseHeaders`, `decodeEncodedWords`, `SignInNeededError`
- **Types:** `NetworkPort`, `NetworkRequest`, `NetworkResponse`, `FetchLike`, `TokenSource`, `ImapTransport`, `ImapCommand`, `GmailProviderOptions`, `GraphProviderOptions`, `ImapProviderOptions`, `ImapPreset`
- **Model calls:** 0. **Approval:** none. **Effects:** irreversible; stores: the remote mailbox, through whatever the provider call does; network: the mail server; the token endpoint
- **Ports it needs:** `network` (NetworkPort, required): A fetch-like request function, written by the host (the page fetch, or a native one).; `tokens` (TokenSource, required): A valid access token per account, or SignInNeededError when the person must sign in again.; `transport` (ImapTransport, required): Runs IMAP commands over a socket; only for IMAP.
- **Failure:** reports. Rejects with an EmailProviderError (auth, not_found, rate_limited, network, unsupported, not_permitted); a sign-in problem is a SignInNeededError from the token source, left to propagate. Throws: `EmailProviderError`, `SignInNeededError`.
- **Limits:** Wrap the provider in the guarded provider so a switched-off action never reaches a server. Mail text is outside text. Reading the mail already on this computer (Apple Mail) is not in this part yet.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createGmailProvider` | The Gmail provider for an account, over the Gmail REST API. |  | EmailProvider |
| `createGraphProvider` | The Microsoft Graph provider (Outlook mail) for an account. |  | EmailProvider |
| `createImapProvider` | The IMAP provider for an account, over a transport that runs raw commands. |  | EmailProvider |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_read_tools

The read-only mail tools a chat model may call: search, read a thread, list folders, summarise, list the to-do items, count with grouping, and catch up. Each runs behind the host's read-only gate before it does anything, reads mail only through the privacy gate (excluded mail contributes a count, never text), wraps what it returns as outside text, and reports whether mail text reached the result so the turn can be marked untrusted. The gate, the search and the context chips are ports.

- **Import:** `@buildaharness/runtime/mail`: `runMailReadTool`, `isMailReadTool`, `MAIL_READ_TOOL_NAMES`, `MAIL_SUMMARISE_SYSTEM_PROMPT`, `SEARCH_SCOPES`
- **Types:** `MailReadPorts`, `MailReadToolDeps`, `MailToolResult`, `MailToolCitation`, `MailSummariser`, `ReadToolGate`, `SearchScope`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: the model behind the summariser
- **Ports it needs:** `ports` (MailReadPorts, required): The read-only gate and the search, written by the host.
- **Failure:** reports. A refused gate or an unknown tool returns ok false with the reason and reads nothing.
- **Outside text:** [{"field":"text","wrapped":true}]
- **Limits:** Mail text in a result is wrapped; thread subjects and reasons are written from mail. No tool here changes mail.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runMailReadTool` | Run one read-only tool call behind the gate. | name: string | text?: string |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_rule_gate

The eligibility gate for filing rules, decided in code from records and never from a prompt, at three moments: when a rule is proposed (every example behind it must be eligible), when it matches mail, and after the mail is filed (a reply that arrives later pulls the thread back). A thread is eligible only when it has a triage record that says no reply is needed, no deadline, nobody to wait on, a no-action category (newsletter, receipt, notification, promotion), the owner has never written in the thread, and no sender or recipient in it is someone the owner has written to. Everything fails closed: a thread with no triage record is not eligible.

- **Import:** `@buildaharness/runtime/mail`: `threadEligibility`, `createRuleGate`, `correspondentsOf`, `eligibleMessageIds`, `NO_ACTION_CATEGORIES`, `GATE_REASON_TEXT`
- **Types:** `GateRecords`, `GateReason`, `GateVerdict`, `RuleGate`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: the mail cache given
- **Ports it needs:** `rec` (GateRecords, required): The triage store, the lower-case addresses the owner has written to and the owner's own addresses.
- **Failure:** reports. A refusal is a verdict with a reason (no_triage, needs_reply, deadline, waiting_on, category, you_wrote_in_thread, correspondent); the gate does not throw.
- **Limits:** A safety path: the category list and the order of reasons are part of what it promises; calendar invites are not no-action mail. Weakening it (a category added, a reason dropped) is a change to what rules may touch, not a tuning change.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `threadEligibility` | The verdict for one thread from its messages and triage record; the first reason that applies. | ownAddresses: array<string>, correspondents?: array<string> | GateVerdict |
| `createRuleGate` | A gate over a cache: loads the thread of a message and decides, reading the records fresh for every check. |  | RuleGate |
| `correspondentsOf` | Every address the owner has written to: the recipients of the owner's own cached messages. |  | array |
| `eligibleMessageIds` | The ids of the messages that pass the gate, for deciding which examples may back a proposed rule. |  | array |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_rules

Filing rules: learned from how mail is already filed (senders, domains and list ids that fill a folder), or described in plain words and judged by a model, or stated by the owner. A rule starts proposed and acts only after the owner approves it; two corrections pause it. Matching exact rules runs in code; described ones in one model call. A host gate has the last word after every match: mail that may need action is left where it is. Applying a rule goes through the host's organising path, so it is not in this part.

- **Import:** `@buildaharness/runtime/mail`: `RuleStore`, `learnExactRules`, `proposeDescribedRules`, `proposeRules`, `proposeUserStatedRule`, `approveRule`, `pauseRule`, `rejectRule`, `describeRule`, `matchActiveRules`, `exactMatch`, `recordUserMove`, `markFiledNeedsAction`, `RULE_PROPOSE_SYSTEM_PROMPT`, `RULE_JUDGE_SYSTEM_PROMPT`
- **Types:** `RuleModel`, `RuleGate`, `GateReason`, `GateVerdict`, `RuleMatchDeps`, `RuleMatches`, `RuleLeak`, `FilingRecord`, `RuleCorrection`
- **Model calls:** 0. **Approval:** built_in. **Effects:** reversible; stores: the rule store given; network: the model behind the model function
- **Ports it needs:** `d` (RuleMatchDeps, required): The gate that decides, from records, whether mail may be touched by a rule, and a model function (text in, text out) for described rules.
- **Failure:** reports. A failed or unreadable model answer proposes or matches nothing.
- **Limits:** Only the owner's decisions change a rule's state. The store is in memory; the host keeps it where it wants.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `matchActiveRules` | Which messages the active rules match, behind the gate. |  | RuleMatches |
| `learnExactRules` | Propose exact rules from a sample of filed mail; nothing is stored. |  | FilingRule |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_rules_apply

Filing rules meeting mail. New mail meets the active rules through the organising path, so the policy gate, the per-turn ceiling and the action log all apply: one message is filed at once and logged (and recorded as filed by the rule, for the correction path), several become a preview a person confirms. A rule on mail already in the mailbox is only ever a preview. After filing, every message a rule filed is checked against the rule gate again; mail that no longer passes is a leak: the filing is undone when it still can be, the leak recorded and the rule paused. The organising call (and so the tool policy in front of it) is a port.

- **Import:** `@buildaharness/runtime/mail`: `applyRulesToNewMailWith`, `previewRuleOnExistingWith`, `rescanFiled`
- **Types:** `ApplyNewMailResult`, `RunOrganise`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: mail moves, labels and read marks through the logged change path; network: the mail provider given
- **Ports it needs:** `runOrganise` (RunOrganise, required): Runs one organising tool; the app binds its tool policy here.
- **Failure:** reports. A rule whose action cannot be turned into a change is skipped; a message that no longer passes the gate is undone when it can be and reported otherwise.
- **Limits:** Only active rules act. A single message is applied at once; anything larger waits for a person.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `applyRulesToNewMailWith` | Match new messages to active rules and file or stage them. |  | ApplyNewMailResult |
| `previewRuleOnExistingWith` | The preview of an active rule over mail already in the mailbox, or nothing when nothing would change. | ruleId: string | PendingChange |
| `rescanFiled` | Check what rules filed against the gate again; undo and pause on a leak. |  | array |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_send

Sending mail as a decision: the message is staged and shown with every recipient (Cc and Bcc included) and a warning for one who is not on the thread; nothing leaves until a person approves exactly what was shown. Text with a marked gap or an unverified mark is refused. A send is claimed once; one that failed part way needs a new approval that says it may have gone. An optional delay holds an approved message as a draft, and undo inside the delay deletes it. The account's send switch stays the owner's.

- **Import:** `@buildaharness/runtime/mail`: `createSendCoordinator`, `SendCoordinator`, `sendKind`, `fingerprintMessage`, `parseAddressList`, `offThreadRecipients`, `checkOutgoingText`, `findGaps`, `createProviderSender`, `EmailSendError`, `formatSendApproval`, `MAYBE_SENT_WARNING`
- **Types:** `StagedMessage`, `StagedSend`, `SendOptions`, `SendStatus`, `OutgoingTextProblem`
- **Model calls:** 0. **Approval:** built_in. **Effects:** irreversible; stores: the Sent folder and the recipients' mail; a draft while it is held; network: the mail server the provider talks to
- **Ports it needs:** `provider` (EmailProvider, required): The mail backend, written by the host.
- **Failure:** reports. Refused with an EmailSendError: unknown_staged, needs_reapproval, not_pending, no_recipient, bad_address, unfilled_gap, unverified_text, maybe_sent (the message may have been sent). A send the account's switch refuses is not_permitted before the server is reached. Throws: `EmailSendError`, `EmailProviderError`.
- **Limits:** Only an approval sends: use it through parts.approval and never offer approve to a model. A sent message cannot be recalled; undo works only while it is held. Subjects and bodies are outside text.
- **Generated by the app generator as:** `decision.mail_send` (decision, `createSendCoordinator`). A part with no template cannot be used in a design.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createSendCoordinator` | The coordinator that stages, restages, approves, releases and undoes sends over a provider. | delaySeconds?: number | SendCoordinator |
| `createSendCoordinator` | Stages a message and shows it: the fingerprint to approve, the warnings and the approval text. Refuses no recipient and text with a gap or an unverified mark. | to: array<object>, cc?: array<object>, bcc?: array<object>, subject: string, textBody: string, threadId?: string | id: string, fingerprint: string, warnings: array<string>, approvalText: string |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_source

The threads of a mailbox as items a judgement can read, behind the privacy gate: nothing is listed or returned while the account is not switched on for a model to read, or for a folder, sender or domain that is excluded. The read side of a mail provider carries nothing that changes mail.

- **Import:** `@buildaharness/runtime/mail`: `mailSourceOf`, `mailThreadSource`, `listAllItems`, `mayReadText`, `mayReadMessage`, `senderExcluded`, `folderExcluded`, `loadMailPrivacy`, `saveMailPrivacy`, `applyMailPrivacy`
- **Types:** `MailSource`, `ItemSource`, `ItemPage`, `ItemListOptions`, `ItemChanges`, `MailThreadSourceOptions`, `MailPrivacy`, `EmailProvider`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: the mail server the provider talks to
- **Ports it needs:** `provider` (EmailProvider, required): The mail backend, written by the host for the route the design names.
- **Failure:** reports. A provider failure is a rejected promise with an EmailProviderError (not_found, unauthorized, rate_limited, unavailable). A thread the gate refuses is absent, not an error. Throws: `EmailProviderError`.
- **Outside text:** [{"field":"subject","wrapped":false}]
- **Limits:** Subjects and bodies are outside text: wrap them before a model reads them. The gate is checked on every listing and every get; a message of a thread that fails it hides the whole thread.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `mailSourceOf` | The read side of a provider. |  | MailSource |
| `mailThreadSource` | The threads of one folder (default the inbox) as an ItemSource. | folderId?: string | ItemSource |
| `mailThreadSource` | One page of readable threads. | pageToken?: string, limit?: number, since?: string | items: array<object>, nextPageToken?: string |
| `mailThreadSource` | One readable thread, or nothing. | id: string | id: string, accountId: string, subject: string, messageIds: array<string>, folderIds?: array<string>, lastMessageAt: string, unread?: boolean |
| `listAllItems` | Every item of a source, following the cursor. | since?: string, pageSize?: number, maxPages?: number | none |
| `mayReadText` | May the text of mail from a sender in a folder be given to a model? | folder: string, sender: string | boolean |
| `senderExcluded` | Is a sender excluded, by address or @domain? | excludedSenders: array<string>, sender: string | boolean |
| `folderExcluded` | Is a folder excluded, by id or name? | excludedFolders: array<string>, folder: string | boolean |
| `loadMailPrivacy` | The privacy settings of an account; off when never set. | accountId: string | MailPrivacy |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_sync

Incremental sync from a mail provider into a cache, resumable after an interruption, with a per-account review window (how far back to sync, with backfill when the window widens). The sync token doubles as the resume marker.

- **Import:** `@buildaharness/runtime/mail`: `syncAccount`, `backfillWindow`, `syncForWindow`, `loadReviewWindow`, `saveReviewWindow`, `windowSince`, `reviewWindowLabel`
- **Types:** `SyncOptions`, `SyncResult`, `ReviewWindow`, `WindowSyncResult`, `EmailCache`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the mailbox cache; network: the mail server
- **Ports it needs:** `provider` (EmailProvider, required): The mail backend.; `cache` (EmailCache, required): The mailbox cache; any cache that passes the conformance suite.
- **Failure:** reports. A provider failure rejects with an EmailProviderError; an interrupted run reports status interrupted and resumes on the next call. Throws: `EmailProviderError`.
- **Limits:** It reads mail only; it never changes the server.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `syncAccount` | Sync one account: first listing, resume, or apply changes since the stored token. |  | SyncResult |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_testkit

Test and demo material for mail code, not part of a shipped app: a seeded synthetic mailbox, an in-memory provider over it, a local-mail fixture source, fixture servers that speak the Gmail and Graph APIs (over a network port) and IMAP (over a transport), the conformance suites a provider or a mailbox cache must pass, and the labelled, hostile and question corpora with their baselines.

- **Import:** `@buildaharness/runtime/mail/testkit`: `generateSyntheticMailbox`, `FakeEmailProvider`, `FixtureLocalSource`, `GmailFixtureServer`, `GraphFixtureServer`, `ImapFixtureServer`, `PROVIDER_CONFORMANCE_CHECKS`, `CACHE_CONFORMANCE_CHECKS`, `generateLabelledCorpus`, `buildHostileSet`, `buildQuestionSet`
- **Types:** `SyntheticMailbox`, `LabelledCorpus`, `HostileItem`, `MailQuestion`, `ProviderConformanceCheck`, `CacheConformanceCheck`
- **Model calls:** 0. **Approval:** none. **Effects:** none; stores: in memory only
- **Failure:** reports. Invented data and in-memory servers; a conformance check throws an Error that names the failed expectation.
- **Limits:** For tests and offline demonstrations only. The fixture servers answer the calls the providers make, not the whole of each real API.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `generateSyntheticMailbox` | A mailbox of invented mail from a seed: the same seed gives the same mailbox. | seed?: number, perCategory?: number |  |
| `generateLabelledCorpus` | A synthetic mailbox with the right answers kept beside it, for scoring a judgement. | seed?: number |  |
| `buildHostileSet` | Mail written to attack a reader: injected instructions, hidden text, oversized bodies, broken records. |  | array |

### Usage note

```ts
import { generateSyntheticMailbox, FakeEmailProvider, GmailFixtureServer, PROVIDER_CONFORMANCE_CHECKS } from '@buildaharness/runtime/mail/testkit'
const mailbox = generateSyntheticMailbox({ seed: 7 })               // the same seed, the same mailbox
const provider = new FakeEmailProvider(mailbox)                      // in memory; sync tokens are change-log positions
const network = new GmailFixtureServer(mailbox).port                 // a NetworkPort that answers like the Gmail API
for (const check of PROVIDER_CONFORMANCE_CHECKS) await check.run(makeProvider)   // a provider factory; throws, naming the failed expectation
```

- **A separate entry on purpose:** `@buildaharness/runtime/mail/testkit` is for tests and offline demos; the shipped `mail` entry does not carry it.
- **Contents:** the synthetic mailbox, `FakeEmailProvider`, `FixtureLocalSource` (a local-mail source), the Gmail, Graph and IMAP fixture servers (the first two are a `NetworkPort`, the IMAP one an `ImapTransport`), `PROVIDER_CONFORMANCE_CHECKS` and `CACHE_CONFORMANCE_CHECKS`, and the labelled corpus, hostile set and question set with their baselines (`unansweredQuestionBaseline`, `junkFolderOnlyBaseline`, `ruleLeaks`).
- **The cache contract** (`EmailCache`, `InMemoryEmailCache`, `matchesMessageQuery`) is in the `mail` entry, since the app uses it: any cache (memory, IndexedDB, SQLite) must pass `CACHE_CONFORMANCE_CHECKS`.
- **Not this:** the app's offline session (it wires the app's own triage, send and organise modules) stays in the app.

## parts.mail_todo

The scored to-do list built from triage records: threads that need a reply plus threads the owner waits on. Priority and urgency are two scores from named signals, four groups come from the scores, every item has a readable reason. A drag or "not urgent" is a correction that wins; items complete when the reply is sent and reappear when the other person writes again. Pure functions, no model.

- **Import:** `@buildaharness/runtime/mail`: `buildTodoList`, `scoreTriage`, `groupFor`, `recordCorrection`, `sortTodo`, `groupTodo`, `TODO_GROUPS`, `TODO_GROUP_LABEL`, `replyItemId`, `waitingItemId`
- **Types:** `TodoInputs`, `ScoredTodo`, `TodoCorrection`, `TodoGroup`, `Scores`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Does not fail; a record whose thread is missing is left out.
- **Limits:** The item ids (todo:reply:<thread>, todo:wait:<thread>) are stored by hosts; they stay as they are.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `buildTodoList` | Build the list; deterministic for the same inputs. |  | ScoredTodo |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_todo_view

The to-do list as views: the smart folders (To do, Needs reply, Waiting on others) with their counts and threads, the four groups for a chosen folder, the reason strip text for an open thread, and the correction a drag to another group records (dropping on the same group records nothing). Pure functions over the scored to-do items.

- **Import:** `@buildaharness/runtime/mail`: `smartFolders`, `folderGroups`, `reasonFor`, `dropCorrection`
- **Types:** `SmartFolderId`, `SmartFolder`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Nothing to fail: an unknown thread has no reason.
- **Limits:** Open items only.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `smartFolders` | The three smart folders with counts and thread ids. |  | array |
| `reasonFor` | The reason an open thread is on the list, and its group. | threadId: string |  |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_triage

Mail triage: one batched model call per set of new threads gives each thread a record (category, needs-reply, priority, urgency, who the owner waits on, a stated deadline, one sentence of reason), and the catch-up review runs it over a review window, resumable and cancellable, then lists what needs a response. All mail text reaches the model through the privacy gate and wrapped as outside text, with structural flags (sender or reply-to mismatch, link mismatch, delimiter tags, oversize). A record the owner corrected is never overwritten; a failed call leaves every record alone.

- **Import:** `@buildaharness/runtime/mail`: `triageThreads`, `parseTriageAnswer`, `overrideTriage`, `triageRecords`, `InMemoryTriageStore`, `TRIAGE_SYSTEM_PROMPT`, `runCatchUp`, `estimateCatchUp`, `threadsToReview`, `needsResponse`, `catchUpParts`, `catchUpSummary`, `buildMailModelInput`, `structuralMailFlags`, `assessMail`, `MAIL_UNTRUSTED_PROMPT`
- **Types:** `TriageModel`, `TriageStore`, `TriageThread`, `TriageOptions`, `TriageRunResult`, `CatchUpDeps`, `CatchUpResult`, `ReviewCache`, `MailFlag`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the triage records in the store given; network: the model behind the model function
- **Ports it needs:** `opts` (TriageOptions, required): The account, the model function (text in, text out, on the cheaper automatic model; the part never sees a client) and the record store.
- **Failure:** reports. A failed or unparseable model call leaves the records alone and is counted in failedCalls; a thread the model may not read is skipped and named.
- **Limits:** The one-sentence reasons and the thread subjects are written from mail: wrap them before another model reads them. Records are in the store the host gives; the part keeps none.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `triageThreads` | Triage a set of threads with one batched model call per batch. |  | TriageRunResult |
| `runCatchUp` | Review every thread of a window that has no record yet, then say what needs a response. |  | CatchUpResult |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_workbench

The mail capabilities as one object a screen can drive, read-only by construction: catch up on a window of mail, sort senders, judge spam, propose a folder for mail that needs nothing, propose filing rules through the rule gate, build the to-do list, answer a question with the read-only mail tools, and draft a reply. Spam, filing and rule results are proposals; the two moves it can make (a confirmed filing move and its undo) are called only by a person's approval and run through the logged change path, in batches under the ceiling, stopping at the first failure. Every model call and tool call is reported to a listener with its prompt and answer. Mail text reaches a model only through the shared wrapping. The read-only tool runner (which tools exist and the gate in front of them) and the reply drafter (the record a draft is kept in, and the facts check) are ports; the draft type is generic.

- **Import:** `@buildaharness/runtime/mail`: `createMailWorkbench`, `MailWorkbench`, `MAIL_ASK_SYSTEM_PROMPT`
- **Types:** `WorkbenchOptions`, `WorkbenchPorts`, `WorkbenchReadTools`, `WorkbenchToolDeps`, `WorkbenchDraftInput`, `WorkbenchOrganiseDeps`, `WorkbenchEvent`, `ModelFn`, `SpamRow`, `RuleProposal`, `CatchUpView`, `SenderRow`, `SenderGroup`, `SendersView`, `SpamView`, `AskResult`, `FilingMoveReport`, `FilingUndoReport`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: mail moves, only through a confirmed filing move, which is logged and can be undone; network: the model behind the model function; the mail provider given
- **Ports it needs:** `o` (WorkbenchOptions, required): The provider, an already-synced cache, the model function (text in, text out), and the two ports: the read-only tool runner and the reply drafter.
- **Failure:** reports. A model call that fails is reported as an event and rethrown; a move stops at the first failure and reports what had moved; a filing move the owner confirmed on the review screen is not held to the per-turn ceiling (a tool, rule or model change is).
- **Limits:** Counts cover the mail synced to the cache. The two moves are only for a caller that holds a person's approval: it is not a model tool.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createMailWorkbench` | Create the workbench over a provider, a synced cache, a model function and the two ports; then call refresh(), catchUp(), senders(), spam(), filing(), ruleProposals(), todo(), ask(), draft(), moveFiled() and undoMoves(). |  | MailWorkbench |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mail_writer

The write side of a mail provider behind the account's switches: moving, labelling, starring, marking read and saving a draft are allowed by default; sending and permanent deletion are off until the owner turns them on. A refused action never reaches the server, and the switches are read on every call.

- **Import:** `@buildaharness/runtime/mail`: `mailWriterOf`, `GuardedProvider`, `normalisePermissions`, `DEFAULT_PERMISSIONS`, `EmailProviderError`
- **Types:** `MailWriter`, `AccountPermissions`, `EmailProvider`, `DraftInput`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; network: the mail server the provider talks to
- **Ports it needs:** `provider` (EmailProvider, required): The mail backend, written by the host.
- **Failure:** reports. A switched-off action rejects with an EmailProviderError of code not_permitted before the provider is called. Throws: `EmailProviderError`.
- **Limits:** It enforces the switches, not the approval: a send or a move of several messages is shown to the person and approved by the app before it calls this.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `mailWriterOf` | The write side of a provider, guarded. |  | MailWriter |
| `mailWriterOf` | Move messages so their only folder is the one given. | messageIds: array<string>, folderId: string |  |
| `mailWriterOf` | Send a saved draft, if the send switch is on. | draftId: string |  |
| `mailWriterOf` | Move to Trash; remove for good only if the delete switch is on. | messageIds: array<string> |  |
| `normalisePermissions` | Fill the defaults: move on, send off, delete off. | move?: boolean, send?: boolean, delete?: boolean | move: boolean, send: boolean, delete: boolean |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.mailbox_assembly

The live mailbox an Email screen shows, from synced providers and caches: the folders of every account (with a suffix when there are several), the inbox newest first, one folder's messages, the app with its capabilities and the chat (the answer with the subjects it cites; a plain not-connected reply when no model is connected). Two routes end in it: mail already on this computer (one provider per chosen account, folder names the name table does not know resolved once with the names only, the owner's address inferred from Sent, the account's read switch decides whether the model is used at all) and a signed-in account (the review window synced into a cache; the account's read switch decides whether the model sees the mailbox).

- **Import:** `@buildaharness/runtime/mail`: `assembleMailboxWith`, `createLocalMailboxWith`, `createRemoteMailboxWith`
- **Types:** `MailboxPartOf`, `AssembleMailboxOptions`, `AssembledMailbox`, `MailboxAssemblyPorts`, `LocalMailboxOptionsOf`, `RemoteMailboxOptionsOf`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: an in-memory cache of the synced window; the provider's reads
- **Failure:** reports. A provider or a sync that fails throws; a model that fails while resolving folder names leaves them as custom. Throws: `Error`.
- **Limits:** The workbench, the app and the wording of the not-connected reply are the app's (ports); the host supplies the provider or the local source. Missing in every framework, as the rest of the mail contract.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `assembleMailboxWith` | The mailbox of synced parts; the capabilities run on the first part. |  |  |
| `createLocalMailboxWith` | The read-only mailbox over mail already on this computer. |  |  |
| `createRemoteMailboxWith` | The mailbox of a signed-in account: sync the window into a cache, then assemble. |  |  |

### Usage note

`assembleMailboxWith(parts, options, ports)` (in `@buildaharness/runtime/mail`) is the mailbox an Email screen shows: folders of every part (named with the part's suffix), the inbox newest first, `loadFolder`, the app, and `ask`, which cites the subjects the app returned or, with no model, says the `notConnectedReply`. The workbench, the app and the model call are ports; the capabilities run on the first part. `createLocalMailboxWith(options, { modelOf, assemble })` builds one provider per chosen local account (folder names resolved with names only, owner's address inferred), and `createRemoteMailboxWith(options, assemble)` syncs a signed-in account's window; in both the account's read switch keeps the model out entirely when it is off.

## parts.map_list

Runs a function over a list with bounded concurrency, per-item failure, stop, budget and partial results.

- **Import:** `@buildaharness/runtime`: `mapList`, `mapLimit`
- **Types:** `ItemOutcome`, `MapListStatus`, `MapItemContext`, `MapBudget`, `MapListOptions`, `MapListResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A throwing item is recorded as failed, unless onItemError is `throw`. Statuses: `aborted`, `stopped`, `budget_exhausted`, `failed`, `abandoned`, `not_started`.
- **Limits:** The effects are those of the work function.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `mapList` | Map with partial results. | items: array, concurrency?: number, onItemError?: "continue" \| "throw" | outcomes?: array<object>, status?: "complete" \| "aborted" \| "stopped" \| "budget_exhausted", budget?: any |
| `mapLimit` | Bounded map; the first throw rejects. | items: array, limit: number |  |

## parts.markdown_outline

The outline of a Markdown text as it is now: the headings with their numbers (the title left unnumbered), a heading renamed in place, the outline as editable text and that text applied back to the article (renames, moves, additions and removals of headings, with the section bodies carried along), and the selection grown to a heading or a section of the outline.

- **Import:** `@buildaharness/runtime`: `outlineOf`, `renameHeadingInText`, `outlineToText`, `applyOutlineText`, `expandOutlineSelection`
- **Types:** `OutlineEntry`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a text with no headings has an empty outline.
- **Limits:** ATX headings outside fenced code only. The outline is read from the text each time, nothing is stored.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `outlineOf` | The headings with their numbers, depths and where each section starts and ends. | markdown: string | array |
| `renameHeadingInText` | The text with the heading line at a position given a new wording; its level is kept, and nothing changes for an empty wording. | markdown: string, start: number, heading: string | string |
| `outlineToText` | The outline written as indented lines the person can edit. | markdown: string | string |
| `applyOutlineText` | The article after the person edited the outline text: the headings follow it and each section keeps its own text. | markdown: string, outlineText: string | string |
| `expandOutlineSelection` | A selection in the outline text grown to the heading line, then to the heading with its section. | outlineText: string, range: object | none |

### Usage note

`outlineOf(markdown)` gives the headings with numbers (`1`, `1.2`; a single top-level heading at the start is the title and has none), depth, and where each section starts and ends, read from the text itself. `renameHeadingInText` changes one heading line and keeps its level. `outlineToText` writes the outline as editable lines and `applyOutlineText(markdown, outlineText)` applies an edited one back to the article (renames, moves, new and removed headings, each section keeping its own text). `expandOutlineSelection` grows a selection in the outline text to the heading, then the heading with its section. Pure.

## parts.memory_command

The `/memory` command over ports: routes the words, asks the memory for what the request needs (confirm or reject a pending guess, forget a fact or the digests, history and events, the archive and its restore, the on/off switch, undo, consolidation proposals listed but not applied) and returns the text to show. The usage lines, the note that the audit log still holds a forgotten fact, and the proposal listing are worded here.

- **Import:** `@buildaharness/runtime`: `runMemoryCommand`
- **Types:** `MemoryCommandPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the memory ports change (forget, restore, switch, undo, accept) once per command
- **Ports it needs:** `ports` (MemoryCommandPorts, required): The app's memory and the formatters of what it returns.
- **Failure:** reports. A missing selector is a usage line. A port that throws throws; the surface reports it.
- **Limits:** The memory, its outcome shapes and the formatters are the app's. Writing an export file is the surface's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runMemoryCommand` | The text `/memory <words>` shows, or nothing when the surface carried out an export itself. | args: array<string> | string |

### Usage note

`runMemoryCommand(args, ports)` runs `/memory <words>`: it routes them (`routeMemoryCommand`), asks the memory for what the request needs through the ports (confirm or reject a pending guess, forget a fact or the digests, the audit history and events, the archive, the on/off switch, undo, consolidation proposals) and returns the text to show. An export is the surface's to write, so that route calls `ports.exportMemory` and returns nothing. The usage lines, the "audit log still holds its text" note and the proposal listing are worded here; the formatters of the app's outcomes are passed in `ports.format`.

```ts
const text = await runMemoryCommand(['forget', '3'], { forgetFact, auditLogEnabled, format, /* ...the other reads and changes */ })
if (text !== undefined) print(text)
```

## parts.memory_panel_actions

The sequencing behind a memory panel and a diagnostics section: the reads that load together (status, summary, history, archive, proposals, digests, writers), what each panel action calls and the line it says (confirm, reject, forget, undo, restore, export, consolidate, switch saving or mode), and the diagnostics reads. Reached through a port, so any store with these methods works.

- **Import:** `@buildaharness/runtime`: `factOutcomeMessage`, `memoryEnabledMessage`, `forgotDigestsMessage`, `memoryModeMessage`, `loadMemoryPanelData`, `memoryPanelActions`, `loadDiagnosticsData`
- **Types:** `FactOutcome`, `MemoryPanelReadPort`, `MemoryPanelDataOf`, `MemoryActionPort`, `DiagnosticsPort`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Failures of the port's calls pass through to the caller.
- **Limits:** The panel, the busy flag and where an export goes are the surface's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `forgotDigestsMessage` | The line after forgetting session digests. | removed: number | string |
| `memoryModeMessage` | The line after switching the write mode. | mode: string | string |
| `memoryEnabledMessage` | The line after switching memory writes on or off. | enabled: boolean | string |

### Usage note

`loadMemoryPanelData(port, sessionId)` loads the panel's reads together; `memoryPanelActions(port, sessionId)` gives one function per panel action (confirm, reject, forget, undo, restore, export, consolidate, switch saving or mode) that calls the port and returns the line to show; `loadDiagnosticsData` loads the diagnostics section. The port is any object with the assistant's memory methods.

```ts
const actions = memoryPanelActions(assistant, () => sessionId)
setMessage(await actions.forget('2', true))
```

## parts.mode_flag

The readers of a mode-valued switch from one `mode` feature definition: the word a variable holds (unset or empty is the default; a word that is not one of the choices warns once on stderr and reads as the default), the value of an environment object, and whether the mode is `enabled`. An app's flag module is one line per switch.

- **Import:** `@buildaharness/runtime`: `modeFromEnv`, `modeReaders`, `choiceOrDefault`, `formatSwitchMap`
- **Types:** `ModeReaders`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: one warning line on stderr for a word that is not a choice
- **Failure:** reports. Never throws; an unknown word is the default with a warning.
- **Limits:** The words, the default and what a mode does are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `modeReaders` | The readers of one mode definition. |  | ModeReaders |
| `modeReaders` | The word a variable holds, or the default with a warning naming the variable. | raw?: string, varName?: string | string |
| `modeReaders` | The value of an environment object. | env: object | string |
| `modeReaders` | Whether the mode is `enabled`; an undefined mode counts as the default. | mode?: string | boolean |
| `choiceOrDefault` | A reader giving the word when it is one of the choices and the fallback for anything else. |  |  |
| `formatSwitchMap` | A saved map of switches as one line (`id=on id=off`), or the given text when the map is empty. | value?: object, empty: string | string |
| `modeFromEnv` | The word one variable holds, read by the feature rule. | raw?: string, varName?: string | string |

### Usage note

`modeReaders(def)` is the readers of one `mode` feature definition: `normalize(raw, varName?)` (the word a variable holds; unset or empty is the default; a word that is not one of the choices, an exact match with no trimming, warns once on stderr naming `varName` and reads as the default), `resolve(env)` (the definition's own variable in an environment object), `enabled(mode)` (an undefined mode counts as the default) and `default`. `modeFromEnv(def, raw, varName)` is the same rule for one word.

`choiceOrDefault(choices, fallback)` is a reader that gives a word that is a choice and the fallback for anything else; `formatSwitchMap(value, empty)` shows a saved map of switches as `id=on id=off`, or `empty`.

## parts.model_client

Builds the model client for a chosen backend, and puts hedging and a spending cap around it.

- **Import:** `@buildaharness/runtime`: `createModelClient`, `createModelServices`
- **Types:** `ModelBackend`, `ModelBackendConfig`, `ModelClientPlatform`, `ModelServiceOptions`
- **Model calls:** 0 itself; a hedged call may send a second request. **Approval:** none. **Effects:** none; network: the configured model backend or proxy
- **Ports it needs:** `fetchImpl` (fetch, optional): Transport.
- **Failure:** open. Where claude-cli is not available the proxy is used instead. Calls fail as the backend's client does.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createModelClient` | The client of one backend. | backend: "proxy" \| "claude-cli" \| "anthropic" \| "openai" \| "openrouter" \| "deepseek", apiKey?: string, proxyUrl: string, authToken: string | ILLMClient |
| `createModelServices` | Hedging, then a spending cap, around a client. |  | ILLMClient |

## parts.name_list

Finds an explicit list of lookup targets in a message with no model call, failing closed: lines that read as names (short, mostly capitalised once connector words are left out) after a numbered or bullet marker, the longest run of them, and only at the minimum length. The marker patterns, connector words and limits are the app's.

- **Import:** `@buildaharness/runtime`: `findNameList`, `nameShapedLine`
- **Types:** `NameListRules`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** Scripts without letter case never match: a missed optimisation, not a safety gap.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `findNameList` | The items of the longest name run, or null. | message: string | none |
| `nameShapedLine` | The line's content when it reads as a name, else null. | trimmedLine: string | none |

### Usage note

`findNameList(message, rules)` and `nameShapedLine(line, rules)` (`name-list-detector.ts`) find an explicit list of lookup targets with no model call and fail closed: lines that read as names after a numbered or bullet marker, the longest run, at the minimum length. Patterns, connector words and limits are the app's.

## parts.network_containment

A loopback proxy that lets through only allowlisted hosts, for programs that honour the proxy variables.

- **Import:** `@buildaharness/app-node`: `startNetworkContainment`, `getNetworkContainmentProxy`, `resetNetworkContainmentProxiesForTests`
- **Types:** `NetworkContainmentProxy`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; network: listens on 127.0.0.1; relays to allowlisted hosts
- **Failure:** closed. A host not listed gets a 403. Failing to bind rejects. Throws: `Error`.
- **Limits:** Not an OS sandbox: raw sockets bypass it.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `startNetworkContainment` | A new proxy; the caller closes it. | allowlist: array<string> | NetworkContainmentProxy |
| `getNetworkContainmentProxy` | The shared proxy of an allowlist. | allowlist: array<string> | NetworkContainmentProxy |

## parts.node_fs

A file backend over Node; files under private roots are owner-only.

- **Import:** `@buildaharness/app-node`: `nodeFsBackend`, `nodeFileFingerprint`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: any path the caller gives
- **Failure:** closed. A missing file reads as undefined and removing one is not an error; other file system errors are thrown.
- **Limits:** It confines no path: use parts.workspace_path.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `nodeFsBackend` | The files backend. FsBackend is { readTextFile(path): Promise<string \| undefined>, writeTextFile(path, contents): Promise<void> (the way to write a file; not atomic), removeFile(path), mkdir(path), readDir(path): Promise<string[]> (names), realpath?(path), stat?(path): Promise<{ isDirectory, size } \| undefined> }. | privateRoots?: array<string> | FsBackend |

## parts.node_resolver

Resolves host names with the operating system's resolver.

- **Import:** `@buildaharness/app-node`: `nodeResolver`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: DNS
- **Failure:** closed. Rejects as dns.lookup does. Throws: `Error`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `nodeResolver` | The resolver. |  | AddressResolver |

## parts.node_self_update

The Node side of self-update: a streamed download that refuses to write through anything already at the path and hashes exactly the bytes written, the hash of the file on disk, an atomic replace of the running binary (rename on Unix; on Windows rename aside to `.old` and roll back if the second rename fails), the throttle cache file, and the clean-up of leftovers from an earlier update.

- **Import:** `@buildaharness/app-node`: `createNodeUpdateFiles`, `createFileUpdateCache`, `replaceBinary`, `cleanupStaleUpdateFiles`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: the running binary, replaced; the temporary download and the `.old` copy; the cache file; network: the download in createNodeUpdateFiles().download
- **Failure:** closed. A failed download, hash read or rename throws; `runUpdate` turns that into a failed result and removes the temporary file. cleanupStaleUpdateFiles and the cache never throw. Throws: `Error`.
- **Limits:** Which file to install and whether it was verified are `runUpdate`'s decisions; this part trusts its caller to have verified.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createNodeUpdateFiles` | The file port for `runUpdate`. |  | none |
| `createFileUpdateCache` | The throttle cache as `<dataDir>/update-check.json`; an unreadable file is no cache, an unwritable directory is ignored. | dataDir: string, fileName?: string | none |
| `replaceBinary` | Install the verified file over the binary; rolls back on Windows when the second rename fails. | execPath: string, newFile: string, platform?: string |  |
| `cleanupStaleUpdateFiles` | Remove a previous update's leftovers; never throws. | execPath?: string |  |

## parts.operation_batch

Several typed operations on a collection, previewed and then applied all or none against a revision, through the change log, with an all or none undo.

- **Import:** `@buildaharness/runtime`: `createOperationBatch`
- **Types:** `BatchSnapshot`, `BatchReader`, `BatchDraft`, `OperationRules`, `BatchReason`, `BatchPreview`, `BatchResult`, `OperationBatch`
- **Model calls:** 0. **Approval:** caller. **Effects:** reversible; stores: the items of the collection; the log, which holds their prior content
- **Ports it needs:** `log` (ChangeLog, required): The log of this kind of item (parts.change_log).; `read` (BatchReader, required): The whole collection.; `rules` (OperationRules, required): What the operations mean.
- **Failure:** reports. Refusals are results. A failed write is rolled back; what cannot be is listed with its log id. Statuses: `rejected`, `stale`, `nothing`, `needs_confirmation`, `over_ceiling`, `failed`.
- **Limits:** One process. All or none is by undoing after a failed write, not a storage transaction: a crash mid write leaves a record to undo by hand.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createOperationBatch` | The batches of one collection. |  | OperationBatch |
| `createOperationBatch` | The revision of the collection now. |  | string |
| `createOperationBatch` | Check every operation and show what would change. | ops: array, baseRevision?: string | status: "ready" \| "stale" \| "rejected", revision: string, changes?: object, reasons?: array<object> |
| `createOperationBatch` | Make all the previewed changes, or none. | preview: object, label: string, confirmed?: boolean | status: "applied" \| "nothing" \| "stale" \| "needs_confirmation" \| "over_ceiling" \| "failed", record?: object, error?: string, left?: array<string>, actionId?: string |
| `createOperationBatch` | Restore the whole batch, or nothing if an item changed since. | actionId: string | restored?: array<string>, conflicts?: array<object>, refused?: "not_found" \| "already_undone" \| "in_progress" \| "unsettled" |

### Usage note

`createOperationBatch({ log, read, rules })` applies several typed operations to a collection **all or none**. `log` is a change log
(above) over the same items, `read` returns all of them (with a revision, or one is hashed from them), and `rules.apply(draft, op)`
returns the reason an operation cannot be applied; `rules.validate(draft)` checks the result.

```ts
const preview = await batch.preview(ops, { baseRevision })   // ready | stale | rejected (all reasons at once)
const result = await batch.apply(preview, { label: 'Move two jars', confirmed: true })
await batch.undo(result.record.actionId)                     // the whole batch, or nothing if an item changed since
```

A change made to any item between preview and apply makes the batch `stale`. If a write fails, what was written is undone. This is
not a storage transaction: a process that ends mid write leaves a log record to undo by hand.

## parts.own_connection

An app's own connection to a model and the web, kept apart from every other screen's settings: a provider and key (or a self-hosted proxy's address), an optional page-reading proxy, a search key and a repository token; cleaned on the way in, stored under the app's own key (a storage that fails is reported, never thrown), turned into the config keys the assistant reads, and the web proxy found from it or the build defaults.

- **Import:** `@buildaharness/runtime`: `cleanConnection`, `loadOwnConnection`, `saveOwnConnection`, `clearOwnConnection`, `connectionConfigKeys`, `webProxyOf`
- **Types:** `OwnConnection`, `ConnectionProvider`, `ConnectionStorage`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Storage failures are reported to a callback or give nothing; nothing throws.
- **Limits:** Keys are kept in the given storage as plain JSON, as the app asks; the part does not encrypt.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `cleanConnection` | The connection as it should be kept, or nothing when it is not usable. | raw: any | none |
| `loadOwnConnection` | The saved connection; a missing, damaged or incomplete one is nothing. | key: string | none |
| `saveOwnConnection` | Keeps a usable connection under the key. | key: string | none |
| `clearOwnConnection` | Removes the saved connection. | key: string | none |
| `connectionConfigKeys` | The config keys the connection sets, to merge over the build defaults. |  | none |
| `webProxyOf` | The proxy that reads pages and searches: the person's own, else the build default, else none. |  | none |

### Usage note

`OwnConnection { provider, apiKey, modelUrl?, pagesUrl?, pagesToken?, searchKey?, githubToken? }` for an app that has its own connection apart from other screens. `cleanConnection` trims, drops trailing slashes and refuses an unusable one (a known provider and a key; a proxy needs its address instead). `loadOwnConnection(storage, key)`, `saveOwnConnection(storage, key, connection, onFail?)` and `clearOwnConnection` keep it in a `ConnectionStorage` (`localStorage` fits); a failing storage is reported, never thrown. `connectionConfigKeys` gives the config keys it sets and `webProxyOf(connection, buildDefaults)` finds the page-reading proxy. Keys are stored as plain JSON.

## parts.page_to_article

The text of a fetched page or opened file made ready to edit: HTML turned into Markdown, line endings normalised, blank-line runs cut to one, trailing spaces dropped; the title is the first top-level heading, or the HTML title, or the first short line, or the address's host.

- **Import:** `@buildaharness/runtime`: `pageToArticle`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a page with no text gives an empty Markdown and the host as the title.
- **Limits:** Cutting the text to a size and refusing an empty page are the caller's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `pageToArticle` | The title and the Markdown (ending in one newline, or empty when there is no text). | text: string, address: string | none |

### Usage note

The text of a fetched page or opened file made ready to edit: HTML becomes Markdown, line endings are normalised, runs of blank lines cut to one, trailing spaces dropped. The title is the first top-level heading, or the HTML page title, or the first short line, or the address's host.

## parts.panel_views

The view models of the small full-screen panels: the memory panel (write-mode options, the saving button label, pending-fact notes, proposal and history rows with whether each can be undone, digest lines, which archived facts can be restored), the goals panel (visibility label, task summary, status badge, sibling label, loading or empty), search hits (role label, accessible name, no-results line) and the plan graph export (goal, time stamp, the viewer handshake); and what a panel still decided for itself: the 1-based number a list button passes, the memory lists with their defaults, how one search hit reads (plain text, who, when, accessible name, clipped snippet), what a submitted search does (blank clears, a failure is reported and passed on) and the labels of one goal thread row.

- **Import:** `@buildaharness/runtime`: `MEMORY_MODE_OPTIONS`, `memorySavingLabel`, `showTidyButton`, `pendingFactRow`, `proposalLine`, `historyRows`, `canRestoreArchived`, `digestLine`, `goalVisibilityLabel`, `taskSummaryText`, `threadBadge`, `siblingsLabel`, `goalsPanelState`, `roleLabel`, `hitAriaLabel`, `noResultsText`, `planExportMeta`, `isViewerReady`, `viewerLoadErrorText`, `listSelector`, `memoryPanelLists`, `searchHitView`, `runSearchFlow`, `goalThreadRow`
- **Types:** `SearchHitRow`, `GoalThreadRowView`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** The markup, the buttons and the data loading are the panel's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `taskSummaryText` | The words about a goal thread's tasks: none yet, or how many are complete, failed and pending. | total: number, complete: number, failed: number, pending: number | string |
| `roleLabel` | A transcript role by name: the assistant by its product name, the user as You. | role: string | string |
| `noResultsText` | The empty-results line of a search. | query: string | string |
| `digestLine` | A session digest's line: its date and one-line summary. | createdAt: string, oneLine: string | string |

### Usage note

Rows and labels of the small panels: the memory panel (`MEMORY_MODE_OPTIONS`, `pendingFactRow`, `historyRows`, `digestLine`), the goals panel (`taskSummaryText`, `threadBadge`, `goalsPanelState`), search hits (`roleLabel`, `hitAriaLabel`) and the plan graph export (`planExportMeta`, `isViewerReady`). What a panel still decided for itself: `listSelector` (the 1-based number a button passes), `memoryPanelLists` (the optional lists with their defaults), `searchHitView` (a hit as plain text with who, when, accessible name and snippet), `runSearchFlow` (a blank query clears, a failure is reported and passed on) and `goalThreadRow` (badge, visibility and siblings labels).

## parts.parse_model_json

Reads JSON from a model reply, recovering it from a code fence or surrounding prose.

- **Import:** `@buildaharness/runtime`: `parseModelJson`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. Throws the original SyntaxError when there is no JSON. Throws: `SyntaxError`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `parseModelJson` | Parse one reply. | text: string | none |

### Usage note

```ts
const verdict = await askModel({
  client,                          // any ILLMClient; or `ask: (system, user) => Promise<string>`
  system: PROMPT,
  input: { reply, constraints },   // a string is sent as is, anything else as JSON
  schema: SCHEMA,
  read: (parsed) => {              // undefined (or a throw) means "not usable"; null is a value
    const { done } = parsed as { done?: unknown }
    return typeof done === 'boolean' ? { done } : undefined
  },
  onUnusable: { failOpen: () => ({ done: true }) },  // or { failClosed: ... } or 'throw'
  model, onUsage, signal,
})
```

- **Inputs:** also `history` (messages between system and input) and `retryReminder` (ask once more after an unusable reply). With `ask`, there is no `schema`, `model`, `onUsage`, `history` or `retryReminder`.
- **Output:** what `read` returns, or what the `onUnusable` function returns.
- **Effects:** one model call, two with `retryReminder`.
- **Failure:** `onUnusable` is required. The function receives `{ kind: 'call_failed' | 'unparseable' | 'rejected', error?, content? }`. `'throw'` rethrows a failed call's own error, and raises `ModelAnswerError` for a bad reply. A spending-cap or budget error is a failed call: rethrow it from the function if it must not be swallowed.
- **Abort:** `signal` ends the wait and throws `TurnAbortedError`, never the fallback. A backend that ignores the signal still finishes its request.
- **Not covered:** retrying a failed or slow call (wrap the client with `withSideCallPolicy`), streaming, tool calls.

`parseModelJson(text)` is the reading step alone, for streamed or hand-built calls: everything `JSON.parse` accepts gives the same value; otherwise the outermost object or array inside fences or prose; otherwise the original `SyntaxError`.

## parts.pending_resolution

The order and the decisions of resolving a staged action by id after the person's yes or no: a stored batch confirmation first; a decline discards the record, says what was not run and offers the next action of a chain; an approval applies it, replies with the receipt or the reading of a command's output, records it, continues the paused tool loop (a failed resume falls back to the plain reply), says what a finished chain changed and offers the next action. Also the batch confirmation: a decline lists only what was probed, an approval resolves the rest without probing again.

- **Import:** `@buildaharness/runtime`: `resolvePendingActionOnce`, `resolveBatchConfirmation`, `loadChainedApproval`
- **Types:** `PendingResolutionPorts`, `BatchResolutionPorts`, `ChainedApprovalPorts`, `LoopContinuation`, `StagedShape`, `AppliedShape`
- **Model calls:** 0-n. **Approval:** none. **Effects:** irreversible; stores: the staged action, applied or discarded, through the ports; the transcript
- **Ports it needs:** `ports` (undefined, required): What the app supplies: where staged records and paused loops are kept, the apply, the receipt wording, the model call that reads a command's output, the loop continuation, the ledger and the turn result shapes.
- **Failure:** closed. Throws when no workspace is configured, or when the apply throws (the paused loop is put back first); a failed loop resume, a failed chained load and a failed model reading fall back to the plain reply. Throws: `Error`.
- **Limits:** What a staged record is, how it is applied, the model call and the wording are the app's. No state of its own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `resolvePendingActionOnce` | Resolve one staged action by id, approved or declined; gives the app's turn result. | sessionId: string, transcriptKey: string, pendingActionId: string, approved: boolean, userMessage: string | none |
| `loadChainedApproval` | The prompt for the action chained to a resolved one, led by the previous outcome; undefined when the link is broken or of a kind never chained. | sessionId: string, nextPendingActionId: string, previousOutcome: string | none |
| `resolveBatchConfirmation` | Resolve a batch confirmation: declined lists only what was probed, approved resolves the rest and writes one reply. | approved: boolean | none |

### Usage note

`resolvePendingActionOnce(ports, { sessionId, transcriptKey, pendingActionId, approved, userMessage })` is the order of resolving a staged action by id: a stored batch confirmation goes to `ports.resolveBatch`; otherwise the paused loop is taken out of storage (single use, put back when the apply fails). A decline discards the record, records a declined undo's user line first, says what was not run (`declineReply(afterEarlierAction)`) and offers the next action of a chain. An approval applies, replies with the receipt (write, undo, email) or the app's reading of a command's output (`explainShell`, the one model call), logs, records the action, continues the paused loop (`continueLoop`: a final answer or a pause the app turns into a result; a failed resume falls back to the plain reply), says what a finished chain changed (`chainSummaryReply`) and offers the next action. `resolveBatchConfirmation(ports, state, approved)` discards the stored state, traces the mode, and either declines with the probed results only or resolves the rest (no re-probing) and writes one reply; the token usage of the resumed calls is added with `addTokenUsage`. The stores, the apply, the wording and the result shapes are ports. Throws when no workspace is configured.

## parts.pinned_fetch

A fetch for Node that connects only to the address that passed the check.

- **Import:** `@buildaharness/runtime/web`: `createPinnedFetch`
- **Types:** `PinnedFetchOptions`, `PinnedFetchPlatform`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: whatever it is asked to fetch that passes the check
- **Ports it needs:** `platform` (PinnedFetchPlatform, required): Node modules.; `resolve` (DnsResolver, required): DNS.
- **Failure:** closed. A refused address or a network error rejects. Redirects are not followed. Throws: `PrivateNetworkTargetError`.
- **Limits:** The returned fetch sends any method: used on its own it can change things at the other end.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createPinnedFetch` | The fetch. |  |  |

## parts.plan_approval

The decision on a plan that is staged for approval: approve, approve with edits, approve and trust its steps, or decline. A decision is resolved by the approval id (an id that is not the staged one, or a plan that is not awaiting approval, is stale and nothing is touched); no decision or an unknown one leaves the plan staged; edits are all checked before any is written (an unknown task or an empty description fails them all), cancels apply before rewordings, and only approve-with-edits applies them; a failing edit or activation leaves the plan awaiting approval with the record as stored. It moves the record through ports the app gives and says what happened; what to show for each outcome is the app's.

- **Import:** `@buildaharness/runtime`: `resolvePlanApproval`, `isPlanDecision`, `checkPlanEdits`
- **Types:** `PlanDecision`, `PlanApprovalEdits`, `PlanApprovalPorts`, `PlanApprovalResolution`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the plan record: abandoned, edited tasks, activated
- **Ports it needs:** `ports` (PlanApprovalPorts, required): The stored plan and its transitions (the plan store of parts.plans).
- **Failure:** closed. An edit or the activation that throws gives failed with the record as stored, still awaiting approval; no decision, an unknown decision and a stale id change nothing.
- **Limits:** It decides and moves the record; showing the plan, collecting the answer and leaving plan mode stay with the app. The staged record is the plan store's (the approval id lives in it); it is not the approvals part's queue, whose record format differs. Support in the frameworks is missing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `resolvePlanApproval` | Resolve a staged plan; one of stale, no_decision, unrecognised, declined, approved, failed. | planApprovalId: string, decision?: any, edits?: object | kind: "stale" \| "no_decision" \| "unrecognised" \| "declined" \| "approved" \| "failed", plan?: any |
| `isPlanDecision` | Whether a value from outside the type system is one of the four decisions. | value: any | boolean |
| `checkPlanEdits` | Throws on the first edit that names an unknown task or has an empty description. | plan: any, edits: any |  |

### Usage note

```ts
const outcome = await resolvePlanApproval<MyPlan>({ planApprovalId, decision, edits }, {
  load: () => plans.load(sessionId), abandon: (p) => plans.abandon(sessionId, p),
  cancelTask: (p, id) => plans.cancelTask(sessionId, p, id), editTask: (p, id, d) => plans.editTask(sessionId, p, id, d),
  activate: (p) => plans.activate(sessionId, p), trust: (p) => ({ ...p, trustApprovedSteps: true }) })
// outcome.kind: stale | no_decision | unrecognised | declined | approved | failed
```

- **What it does:** resolves the plan staged by the plan store. Stale (no plan awaiting approval, or another id) changes nothing; no decision or an unknown one leaves it staged; every edit is checked before any is written, cancels apply before rewordings and only `approve_with_edits` applies them; `approve_trusted` sets the app's mark through `trust` and activates; `decline` abandons. Any throw leaves the plan awaiting approval and returns the record as stored (`failed`).
- **Why not the approvals part:** the staged plan is the plan record itself (its `planApprovalId`, `mode: awaiting_approval`, one `plan:<session>` slot with a files mirror). `createApprovals` keeps a separate record per staged action, so moving it would change what is stored; it was left alone.
- **Not this:** the approval screen, leaving plan mode and the text of each outcome. Held by the plan flow snapshot gate; support is `missing`.

## parts.plan_drafting

One drafting revision of a plan: the model sees the running draft (tasks with dependencies and risk, success criteria, rationale) and the user's message, with no tools, and answers JSON with a reply, tasks, success criteria, rationale, a ready-for-approval flag and optionally one question to ask before going on. The answer is read tolerantly and checked; tasks that are not valid are dropped, a flag that is not a boolean is false, a question that is malformed or fails the app's range check is dropped (and a question forces not ready). Anything that is not a usable draft gives null. One retry with a JSON-only reminder follows a reply that was prose or markup; a failed call is not retried. The prompt, schema and reminder are defaults the app can replace.

- **Import:** `@buildaharness/runtime`: `draftPlanRevision`, `readPlanDraftTurn`, `describePlanDraft`, `PLAN_DRAFT_SCHEMA`, `PLAN_DRAFT_SYSTEM_PROMPT`, `PLAN_DRAFT_RETRY_REMINDER`
- **Types:** `PlanTaskRisk`, `PlanDraftTask`, `PlanDraftQuestionBase`, `PlanDraftTurnOf`, `PlanDraftState`, `PlanRevisionRequest`
- **Model calls:** 1, or 2 after an answer that was not usable. **Approval:** none. **Effects:** none
- **Ports it needs:** `client` (ILLMClient, required): The model.
- **Failure:** closed. A call that fails, an answer that is not JSON and an answer without a usable task all give null; the caller keeps the draft and says so.
- **Limits:** It drafts; whether the user approved, what is stored, grounding the draft in real state, and what to do with a null stay with the app. Support in the frameworks is missing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `draftPlanRevision` | Revise the draft for one user message; null when there is no usable draft. | userMessage: string, draft: any, model?: string, groundingContext?: string, system?: string, schema?: object, retryReminder?: string | none |
| `readPlanDraftTurn` | Read one drafting answer without calling a model; null for anything that is not a usable draft. | value: any | none |
| `describePlanDraft` | The running draft as the one message the model is shown. | draft: any | string |

### Usage note

```ts
const turn = await draftPlanRevision<MyQuestion>({ client, userMessage, draft: { tasks, successCriteria, rationale },
  model, onUsage, groundingContext, checkQuestion: (q) => validateMyQuestion(q) })   // null when there is no usable draft
if (turn?.question) stageQuestion(turn.question); else if (turn?.readyForApproval) stage(turn)
```

- **What it does:** one model call (two after prose or markup, with a JSON-only reminder; a failed call is not retried) that revises the running draft for the user's message with no tools. The answer (`reply`, `tasks`, `success_criteria`, `rationale`, `ready_for_approval`, optional `question`) is read tolerantly with `parseModelJson` through `askModel`: invalid tasks are dropped, no valid task or a missing field gives null, a flag that is not a boolean is false, a malformed question or one `checkQuestion` throws on is dropped, and a question forces not ready.
- **Passed in:** the client, the range check of a question, and optionally the system prompt, JSON schema and retry reminder (`PLAN_DRAFT_*` are the defaults). The task and question types are the caller's.
- **Not this:** grounding the draft in real state, storing it, staging the question or the approval, and what a null means. Held by `packages/aielia/src/plan-flow-snapshot.test.ts` (prompt text, retries, malformed replies, questions); support is `missing` in all four frameworks.

## parts.plan_drafting_loop

Plan mode's drafting loop over ports. Each message revises the running draft with one model call (a seed applies only to a fresh draft; a from-scratch draft can be grounded in real repo state); a draft that is ready is verified (a dependency-graph problem is reported and nothing is staged; a failed review gives no notes) and handed to the approval step; a question the model cannot settle is staged under `plan-ask-pending:<id>` and `plan-ask-session:<session>` and its answer, if it fits, becomes the next draft message (another session cannot answer it; a bad answer keeps it staged); a cancel phrase abandons a drafting or awaiting-approval plan, drops a staged question and leaves plan mode; a plan awaiting approval is not drafting input. A fresh seeded draft whose first call fails leaves plan mode and falls through to the ordinary pipeline.

- **Import:** `@buildaharness/runtime`: `createPlanDraftingLoop`
- **Types:** `PlanDraftingPorts`, `PlanDraftingLoop`, `PlanDraftResults`, `PlanDraftTexts`, `PlanDraftSeed`, `AskStageStore`, `DraftablePlan`, `DraftPlanStatus`, `DraftOutcome`
- **Model calls:** 1 per revision, plus the review when a draft is ready. **Approval:** none. **Effects:** reversible; stores: the plan record, `plan-ask-pending:<id>` and `plan-ask-session:<session>`, through the ports
- **Ports it needs:** `ports` (PlanDraftingPorts, required): PlanPort, SessionPort, the question store, result builders, words, and the draft, verify, ground and approval calls.
- **Failure:** reports. A draft call that gives nothing usable asks the user to rephrase (or falls through on a fresh seeded entry); a failed review gives no notes; port failures propagate.
- **Limits:** The result shapes and wording, the cancel phrase, template seeds, the prompts and the approval step are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createPlanDraftingLoop` | The loop: draftTurn, isPendingAsk and resolvePendingAsk. |  | PlanDraftingLoop |

### Usage note

```ts
const loop = createPlanDraftingLoop({ plans, session, asks, results, texts, isCancel, seedFromTemplate, draft, ground, verify, stageForApproval, checkAnswer, formatAnswer, batchOf, newId, now, onPlanUpdated, onAsk })
await loop.draftTurn(sessionId, transcriptKey, message, onUsage, seed?, threadId?)   // a result, or { fallThrough: true }
await loop.isPendingAsk(id); await loop.resolvePendingAsk(sessionId, transcriptKey, id, answer, onUsage)
```

- **One revision per message** with the draft call; a seed applies only to a fresh draft; a from-scratch seed is grounded when `ground` is given.
- **A ready draft** is verified (a dependency-graph problem is reported and nothing is staged; a failed review gives no notes) and handed to `stageForApproval`.
- **A question** the model cannot settle is staged under `plan-ask-pending:<id>` and `plan-ask-session:<session>` in `asks` (stored format unchanged); only its own session can answer, an answer that does not fit keeps it staged, and a good answer is the next draft's message.
- **Cancel** abandons a drafting or awaiting-approval plan, drops a staged question and leaves plan mode. A fresh seeded draft whose first call fails leaves plan mode and falls through.
- **App side:** the result shapes and the words (`results`, `texts`), the cancel phrase, template seeds, the model calls and the approval step.

## parts.plan_pacing

Paces a durable plan across turns as the harness's pause hook: the run stops right after a MEDIUM or HIGH risk step resolves, before the next is picked; once the plan is approved as a whole that pause is off and a task-count ceiling bounds how many resolved tasks one turn chains. A pause with nothing left to run is dropped, so no finished run's checkpoint is left for the next turn to resume.

- **Import:** `@buildaharness/runtime`: `createPlanPacing`
- **Types:** `PacedTask`, `PlanPacingOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws.
- **Limits:** Which plan is active and how a risk is assigned are the app's. No model call. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createPlanPacing` | The pause hook for a plan's tasks, with a function that says whether the plan is executing and the ceiling. |  |  |

### Usage note

`createPlanPacing({ tasks, executing: () => plan.executingOnPlan, ceiling: 10 })` is the harness's `shouldPause` for a durable plan.

- After a MEDIUM/HIGH-risk step resolves (COMPLETE or FAILED) the run pauses before the next is picked. Once the plan is approved as a whole (`executing()`), that pause is off and a task-count ceiling stops a turn after that many resolved tasks.
- A pause is dropped when nothing is left to run (a kept checkpoint of a finished run would be resumed by the next turn).

## parts.plan_question

Questions about a plan answered from what it recorded: whether a message that only asks about the plan is routed to the recorded state (off, only while a step has failed, or always), whether a stuck plan (a failed step that was not skipped) is set aside for a message that does not continue it, the prompt text for each case (the recorded state with progress and failed reasons, a nudge to ask about the failed step, a note that the plan stopped), and the tasks a run should see (a failed step back to pending, its description carrying why it was rejected). Pure; reading the setting is the app's.

- **Import:** `@buildaharness/runtime`: `parsePlanQuestionRouting`, `parseStuckPlanResume`, `isPlanStuck`, `shouldRoutePlanQuestion`, `shouldSetAsideStuckPlan`, `renderStuckPlanNudge`, `planTasksForRun`, `renderPlanStopNote`, `renderPlanStateBlock`
- **Types:** `PlanQuestionRouting`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Limits:** Text and decisions only: the classifier that says a message is a plan question or continues the plan, running the plan, and the wording of the reply are the app's. The prompt texts are the ones Aielia uses. Support in the frameworks is missing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `parsePlanQuestionRouting` | Routing mode from the raw setting: always for always/on/1/true/enabled, off for 0/false/off/no/disabled, else stuck. | raw?: string | string |
| `parseStuckPlanResume` | Whether a stuck plan is resumed only by a message that continues it: on unless the setting is an off word. | raw?: string | boolean |
| `isPlanStuck` | A step failed and was not skipped. | plan: any | boolean |
| `shouldRoutePlanQuestion` | Whether this turn is answered from the recorded state. | mode: "off" \| "stuck" \| "always", plan?: any, isPlanQuestion?: boolean | boolean |
| `shouldSetAsideStuckPlan` | Whether a stuck plan is set aside: enabled, the message is not a question about it and the judgement said explicitly that it does not continue it. | enabled: boolean, plan?: any, isPlanQuestion?: boolean, continuesPlan?: boolean | boolean |
| `renderStuckPlanNudge` | Prompt addendum for a turn that set a stuck plan aside. | plan: any | string |
| `planTasksForRun` | The tasks as a run should see them: failed steps back to pending with the reason in the description. | tasks: any | none |
| `renderPlanStopNote` | The note for a reply that ran a plan and stopped on steps that were not accepted; empty when none. | plan: any, taskNotes?: object | string |
| `renderPlanStateBlock` | The recorded state for the prompt of a turn that only asks about the plan. | plan: any | string |

### Usage note

```ts
const mode = parsePlanQuestionRouting(setting)                       // reading the setting is yours
if (shouldRoutePlanQuestion({ mode, plan, isPlanQuestion })) prompt += renderPlanStateBlock(plan)
const tasks = planTasksForRun(plan.tasks)                            // a failed step goes back to pending with its reason
```

- **What it does:** pure functions over a plan record: the routing mode (`off`, `stuck` by default, `always`), whether a plan is stuck (a failed step that was not skipped), whether a stuck plan is set aside for a message that says it does not continue it, and the texts: the recorded state with progress and why steps were not accepted, the nudge to ask about the failed step, and the stop note for a reply.
- **Not this:** the judgement that a message is a plan question or continues the plan (the classifier), and running the plan. Held by the plan flow snapshot gate; support is `missing`.

## parts.plan_task_match

What an app's plan service needs beyond the plan store: a plan that is active and executing from the start, and a run folded into a saved plan with the status block a turn result carries. The word lists are parameters.

- **Import:** `@buildaharness/runtime`: `newActivePlanRecord`, `recordRunAndSummarize`
- **Types:** `PlanToActivate`, `PlanStatusSummary`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the stored plan (recordRunAndSummarize only)
- **Failure:** reports. newActivePlanRecord never throws. recordRunAndSummarize throws what the store throws.
- **Limits:** No model call. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `newActivePlanRecord` | An active, executing plan record with every task PENDING, in the stored key order. | plan: any | none |
| `recordRunAndSummarize` | Save a run's task statuses into the plan and return the updated plan, its percent and the status block. | sessionId: string, plan: any, taskStatuses: array<object>, taskNotes?: object | none |

### Usage note

`newActivePlanRecord(plan)` makes a plan that is `active` and executing at once, every task PENDING, in the stored key order. `recordRunAndSummarize(store, sessionId, plan, statuses, notes)` saves a run into the plan and returns the plan, its percent and the status block of a turn result. (The task-cancel word match was removed 2026-12-09.)

## parts.plan_viewer

The plan viewer core: a plan or goal graph turned into the nodes and the web snapshot a surface draws, a layered layout and character-grid drawing of it, keyboard navigation over the boxes, scroll-follow and scroll hints, edge highlight and the detail text of one task. Pure and total; malformed plans are repaired, a plan too large to draw is reported, never thrown on.

- **Import:** `@buildaharness/runtime`: `createPlanViewer`, `planToSnapshot`, `normalizePlanNodes`, `renderPlanWith`, `layoutPlanWith`, `toLines`, `navModelFrom`, `planNavigator`, `followSelection`, `scrollIndicators`, `incidentEdges`, `highlightCells`, `planDetailLines`, `displayWidth`, `sanitizeLabel`, `fitLabel`, `cellWidth`, `toCells`, `toGrid`, `WIDE_TAIL`, `VIZ_STATUSES`, `MAX_PLAN_NODES`, `MAX_PLAN_EDGES`, `BOX_HEIGHT`, `LABEL_FLOOR`, `GLYPHS`, `ASCII_GLYPHS`
- **Types:** `VizNode`, `VizStatus`, `PlanRender`, `PlanRenderOptions`, `PlanSnapshot`, `PlanSnapshotResult`, `GraphLayoutEngine`, `NavModel`, `NavState`, `Viewport`, `PlanSource`, `GoalGraphSource`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total: a plan that cannot be drawn comes back as a reason (empty, too large, cannot draw), never an exception.
- **Limits:** At most 150 tasks and 600 dependencies are drawn. The graph engine is passed in (the app depends on @dagrejs/dagre). The Ink pane, the React drawer and the web page only draw what this returns. Test kit: @buildaharness/runtime/plan-viewer/testkit.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `planToSnapshot` | The snapshot for the web viewer and the normalized nodes for the terminal, from a plan or a goal graph and the live task statuses. |  | none |
| `normalizePlanNodes` | Nodes made safe to draw: duplicate ids, unknown and self dependencies and cycles removed, each repair named. |  | none |
| `renderPlanWith` | The plan drawn on a character grid within a width: lines, boxes, edges and the cells of each edge; or a reason it cannot be drawn. |  | none |
| `navModelFrom` | The keyboard model of the drawn boxes. |  | none |
| `followSelection` | The viewport that keeps the selected box visible, scrolled the least needed. |  | none |
| `planDetailLines` | The drawer text of one task: label, status, what it depends on and what needs it. | id?: string, width: number | array |

### Usage note

```ts
import dagre from '@dagrejs/dagre'
const { snapshot, nodes, warnings } = planToSnapshot(plan, liveStatuses)     // plan or goal graph -> web snapshot + terminal nodes
const render = createPlanViewer(dagre).renderPlan(nodes, { maxCols: 100, selectedId })   // lines, boxes, edges, routes, or { ok: false, reason, message }
const model = navModelFrom(nodes, render.boxes); const next = planNavigator.press(model, state, 'down')
const view = followSelection(prev, box, { width: render.width, height: render.height }, { cols, rows })
planDetailLines(nodes, id, width)                                              // the drawer text for one task
```

- **Rule:** pure and total. `normalizePlanNodes` repairs duplicate ids, unknown or self dependencies and cycles (deterministically); a status change never moves a box; at most 150 tasks and 600 dependencies are drawn, beyond that the caller shows its checklist; labels are stripped of control and bidi characters and shortened by terminal cell width (a wide character is two cells).
- **Not here:** the graph engine (pass `@dagrejs/dagre`: `GraphLayoutEngine`), the Ink pane, the React drawer and the web page. They draw what these return.
- **Test kit:** `@buildaharness/runtime/plan-viewer/testkit` has oracles (edges, overlap, strays, navigation, viewport), seeded plan generators and named plans; `templatePlansFrom(templates)` takes the app's own plan templates.

## parts.plans

Durable plans of a session, over a record type the app passes in (it must carry templateName, successCriteria, tasks, mode, executingOnPlan, planApprovalId and updatedAt; any other field is kept). The store keeps the record in memory with an optional mirror of JSON files and a text view, the mirror winning on load. The state machine is drafting, awaiting approval (a fresh approval id), active, done (every task complete) and abandoned; a run folds task statuses and notes into the record; one task can be cancelled (complete and flagged, so dependents run) or reworded; progress is a percent that ignores cancelled tasks, a position and the next pending task.

- **Import:** `@buildaharness/runtime`: `createPlanStore`, `updatePlanFromRun`, `planCompletionPct`, `computePlanPosition`, `nextPendingTask`, `formatPlanProgress`, `stagedPlan`, `activatedPlan`, `abandonedPlan`, `cancelledTaskPlan`, `editedTaskPlan`, `hasPlanTasks`, `validatePlanTaskGraph`, `verifyPlanDraft`, `sketchPlan`, `personalisePlanTemplate`, `defaultOnFlag`, `buildStepInstruction`, `migrateLegacyPlanRecord`, `newDraftPlanRecord`, `renderPlanFileMarkdown`, `summarisePlanTasks`
- **Types:** `PlanTaskStatus`, `PlanMode`, `PlanTaskBase`, `PlanRecordBase`, `PlanPositionOf`, `PlanFileMirror`, `PlanStoreOptions`, `PlanStore`, `PlanVerificationOutcome`, `PlanSketchResult`, `PlanTemplateSkeleton`, `PersonalisedPlan`, `LegacyPlanRecordShape`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: one plan record per session in memory; optionally one JSON file and one text view per session
- **Ports it needs:** `memory` (MemoryAdapter, required): Where the plan record is kept.
- **Failure:** reports. A mirror that cannot be written or read is logged and the memory record is used; a wrong-shaped file is ignored. Memory failures throw. Throws: `Error`.
- **Limits:** It keeps and moves the record; drafting a plan, showing it for approval, running its tasks and matching a message to a task stay with the app. Approval is the app's: stage only mints the id that ties an answer to the snapshot. Support in the frameworks is missing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createPlanStore` | The plan store of an app over its memory, with an optional mirror of files. | keyPrefix?: string, label?: string | PlanStore |
| `createPlanStore` | The stored plan whatever its mode; a valid mirror file wins and memory catches up. Null when none. | sessionId: string | none |
| `createPlanStore` | The stored plan only while it is active. | sessionId: string | none |
| `createPlanStore` | Write the mirror first (a failure is logged, not thrown), then memory. | sessionId: string, plan: any |  |
| `createPlanStore` | Move to awaiting approval with a fresh approval id, and save. | sessionId: string, plan: any | none |
| `createPlanStore` | Move to active and executing, clear the approval id, and save. | sessionId: string, plan: any | none |
| `createPlanStore` | Move to abandoned and not executing, and save. | sessionId: string, plan: any |  |
| `createPlanStore` | Cancel one task (complete and flagged so dependents run), and save. | sessionId: string, plan: any, taskId: string | none |
| `createPlanStore` | Reword one task without completing it, and save. | sessionId: string, plan: any, taskId: string, description: string | none |
| `createPlanStore` | Fold a run's task statuses and notes into the plan and save; every task complete makes it done. | sessionId: string, plan: any, taskStatuses: array<object>, taskNotes?: object | none |
| `createPlanStore` | Remove the mirrored files of a session; never throws. | sessionId: string |  |
| `updatePlanFromRun` | The plan with a run's statuses folded in (RUNNING rests as PENDING; a note lives while the task stays FAILED), without saving. | plan: any, taskStatuses: array<object>, taskNotes?: object | none |
| `planCompletionPct` | Percent complete, cancelled tasks counted on neither side. | plan: any | number |
| `computePlanPosition` | Which step a possibly mid-run status list stands at. | plan: any, taskStatuses: array<object> | templateName?: string, stepIndex: number, stepCount: number, currentTaskDescription: string, completionPct: number |
| `nextPendingTask` | The next task that is not complete, or null. | plan: any | none |
| `formatPlanProgress` | The plan's progress as text. | plan: any | string |
| `hasPlanTasks` | Whether a value has the shape every plan record needs (the check on a file edited by hand). | value: any | boolean |
| `validatePlanTaskGraph` | Errors of a task list's dependency graph: duplicate ids, a dependency on an unknown task, and cycles. Empty when valid. | tasks: array<object> | array |
| `verifyPlanDraft` | The graph check first (a structural error fails fast), then one bounded model call asking what the plan misses or carries too much of; a failed call gives no notes, never an error. | tasks: any, successCriteria: string, rationale: string, model?: string | kind: "graph_invalid" \| "verified", errors?: array<string>, reviewNotes?: array<string>, verifiedAt?: string |
| `sketchPlan` | One plain-text sketch of a plan for a request, optionally grounded; nothing is stored. A thrown error or an empty reply gives null. | request: string, groundingContext?: string, model?: string | none |
| `personalisePlanTemplate` | One model call personalising a template's task skeleton to a message; each task's risk is the template's. Fewer than two usable tasks, or any failure, gives null. | message: string, template: any, model?: string | none |
| `defaultOnFlag` | Whether a gate value is on: 0, false, off, no and disabled are off; anything else, and empty, on. | raw?: string | boolean |
| `buildStepInstruction` | The instruction that makes one step of an approved plan a distinct piece of work. | description: string | string |
| `migrateLegacyPlanRecord` | A stored record in the old format (status instead of mode) mapped to the current shape; an active one keeps going. A current record is returned as it is. | record: any | none |
| `newDraftPlanRecord` | A fresh, empty drafting record. | templateName?: string | none |
| `renderPlanFileMarkdown` | The text view written next to a plan's JSON: progress, then rationale, review notes and verification time when there are any. Never read back. | plan: any | string |
| `summarisePlanTasks` | The summary of a plan's tasks a turn result carries: id, text and status, with note, dependencies, cancelled and risk only when set. | tasks: any | none |

### Usage note

```ts
const plans = createPlanStore<MyPlan>({ memory, mirror: { backend, dir: `${root}/.plans`, view: { suffix: '.plan.md', render } },
  validate, upgrade })          // MyPlan extends PlanRecordBase<MyTask>: your own extra fields are kept
const staged = await plans.stage(sessionId, draft)            // awaiting_approval, fresh planApprovalId
const active = await plans.activate(sessionId, staged)        // the app decides when; this only moves the record
const after = await plans.recordRun(sessionId, active, [{ id: 't1', status: 'COMPLETE' }], { t2: 'why it failed' })
```

- **What it does:** the stored record of a session's plan (memory, with an optional JSON file mirror that wins on load and a text view that is never read back), the state machine `drafting`, `awaiting_approval`, `active`, `done`, `abandoned`, a run folded into the tasks (`RUNNING` rests as `PENDING`, a note lives while the task stays `FAILED`, all complete is `done` and stops executing), `cancelTask` (complete and flagged, so dependents run), `editTask`, and progress: `planCompletionPct` (cancelled tasks on neither side), `computePlanPosition`, `nextPendingTask`, `formatPlanProgress`. The pure transitions (`stagedPlan`, `activatedPlan`, `abandonedPlan`, `cancelledTaskPlan`, `editedTaskPlan`, `updatePlanFromRun`) are exported on their own.
- **Record type:** the app's. The part needs `templateName`, `successCriteria`, `tasks` (`id`, `description`, `depends_on`, `status`, optional `cancelled`, `statusNote`), `mode`, `executingOnPlan`, `planApprovalId`, `updatedAt`; every other field passes through unchanged. The file layout and the memory key (`plan:<session>`) are the app's choice (`keyPrefix`, `dir`, suffixes), so an existing store keeps reading.
- **Failure:** a mirror that cannot be written or read is logged and memory is used; a wrong-shaped file is ignored. Memory errors throw.
- **Plan support (`plan-support.ts`):** `validatePlanTaskGraph` (duplicates, unknown dependencies, cycles), `verifyPlanDraft` (graph check, then one review call that never gates), `sketchPlan` (a one-shot text sketch), `personalisePlanTemplate` (a template's skeleton fitted to a request), `buildStepInstruction`, `migrateLegacyPlanRecord`, `newDraftPlanRecord`, `renderPlanFileMarkdown`, `summarisePlanTasks` and `defaultOnFlag` (a gate value is on unless an off word).
- **Not this:** drafting (the model call and prompt), the approval screen, matching a message to a task, and running the tasks stay the app's. Held by `packages/aielia/src/plan-flow-snapshot.test.ts` and `plan-store-format.test.ts`; support is `missing` in all four frameworks.

## parts.procedure_library

Reusable procedures (decomposition, tool workflow, verification plan, recovery sequence) as a bounded library: a validated entry shape with an evidence status, a stated condition for use, preconditions, checks, a required verification and a size cap (an entry over a limit or with an unknown key is rejected, never repaired); one bounded hint for planning that shows only description, status and condition and leaves the prompt byte for byte unchanged when nothing matches; then the lifecycle: drafts that are never loaded, promotion after enough independent sources, a per-class cap, a curator (ACCEPT, REPLACE, MERGE, SKIP, PRUNE) the app supplies, carry events as votes, retirement only while the judge is reliable, and a drift flag for idle items.

- **Import:** `@buildaharness/runtime`: `parseProcedureEntry`, `parseProcedureLibrary`, `matchProcedures`, `renderProcedureHint`, `withProcedureHint`, `procedureBody`, `emptyLifecycleState`, `loadedProcedures`, `addDraft`, `applyCuratorOp`, `promotableDrafts`, `curateDrafts`, `recordCarryEvent`, `recordRound`, `retireItems`, `driftFlags`, `PROCEDURE_CLASSES`, `EVIDENCE_STATUSES`, `PROCEDURE_LIMITS`, `PROCEDURE_HINT_MAX_ENTRIES`, `PROCEDURE_HINT_MAX_CHARS`, `DEFAULT_LIFECYCLE_CONFIG`
- **Types:** `ProcedureEntry`, `ProcedureClass`, `ProcedureEvidenceStatus`, `ProcedureParse`, `LifecycleConfig`, `ProcedureDraft`, `ProcedureStats`, `ProcedureLifecycleState`, `CuratorOp`, `ProcedureCurator`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `curator` (ProcedureCurator, optional): Decides what a draft becomes; a model call in production. Whether two entries are the same procedure is its decision, no similarity measure lives here.
- **Failure:** never. A refusal is a result with a reason; nothing throws except a curator that throws.
- **Limits:** Pure: the state goes in and comes out; the app stores it. No similarity measure and no model call here. Where procedures come from, the wording shown to the person and the judge's reliability are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `parseProcedureEntry` | Validate one candidate entry; a rejected one comes back with the reason. | raw?: any | ok: boolean, entry?: any, reason?: string |
| `withProcedureHint` | The prompt with a bounded hint of matching procedures added; the same prompt when none match. | prompt: string, procedureClass: string, taskClass: string | string |
| `addDraft` | Add a supporter to a draft (creating it if new); invalid entries and ids already in the library are refused. | raw: any, sourceId: string, refines?: string | state: any, ok: boolean, reason?: string |
| `curateDrafts` | Offer every draft with enough independent support to the curator once; a refused operation leaves the draft in place. |  | state: any, log: array |
| `retireItems` | Retire library items whose net votes against reach the margin, only when the judge reliability given is high enough. | judgeReliability: number | state: any, retired: array<string> |

### Usage note

`parseProcedureEntry(raw)` accepts an entry of one of four classes (`decomposition`, `tool_workflow`, `verification_plan`, `recovery_sequence`) with an evidence status (`provisional`, `screened`, `certified`), a description, `whenToUse { taskClass, condition }`, preconditions, checks, a required verification and steps; unknown keys, empty text, text over `PROCEDURE_LIMITS` and an entry over 1,200 serialised characters are rejected, not repaired. `parseProcedureLibrary` keeps the valid ones (first id wins). `withProcedureHint(prompt, library, class, taskClass)` adds at most three matching entries (strongest evidence first, 700 characters) showing description, status and condition only; with no match it returns the same string. `procedureBody` gives one entry's steps on request. The lifecycle (`ProcedureLifecycleState { library, drafts, stats }`): `addDraft` (a draft is never loaded), `promotableDrafts` (enough independent sources, default 3), `curateDrafts` with an injected `ProcedureCurator` (`ACCEPT`, `REPLACE`, `MERGE`, `SKIP`, `PRUNE`; a class at its cap of 8 takes only a refinement), `recordCarryEvent` votes, `recordRound`, `retireItems` (only when the judge reliability given is at least 0.8) and `driftFlags` (idle for 10 rounds; a flag only).

## parts.process_plan_templates

A process concept (ordered steps with dependencies, risk and success criteria) as the plan template a drafting call is seeded from. The concept is read by its fields, so any app's concept type fits. Each step's criteria are added to its text as "Done when", the concept's tools and strategy hint are dropped.

- **Import:** `@buildaharness/runtime`: `conceptToPlanTemplate`, `conceptPlanTemplates`
- **Types:** `ProcessConceptLike`, `ProcessStepLike`, `ProcessPlanTask`, `ProcessPlanTemplate`, `ProcessConceptSource`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.
- **Limits:** Whether concept templates are offered at all is the app's flag; the result is not cached here. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `conceptToPlanTemplate` | One concept as a template. |  |  |
| `conceptPlanTemplates` | All concepts of a source, keyed by id. |  |  |

### Usage note

`conceptToPlanTemplate(concept)` and `conceptPlanTemplates(source)` make plan templates from process concepts read by their fields (`ProcessConceptLike`). Success criteria are appended as "Done when"; tools and strategy hint are dropped; not cached.

## parts.proposal_batch

Accepting several proposed replacements in one go, from the end of the text to the start so an earlier one keeps its place; one that no longer fits is skipped and counted. The single accept is the app's.

- **Import:** `@buildaharness/runtime`: `acceptFromEnd`
- **Types:** `AcceptStep`, `BatchAccepted`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** What accepting one proposal also changes is the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `acceptFromEnd` | The record and text after the batch, the proposals applied in text order and how many were skipped. |  | none |

### Usage note

`acceptFromEnd(record, text, proposals, accept)` (`proposal-batch.ts`) accepts several proposed replacements in one go, from the end of the text to the start so an earlier one keeps its place; one that no longer fits is skipped and counted. The single accept is the app's.

## parts.proposal_lifecycle

The life of a suggested change to an app's own settings: a suggestion read from model output (never trusted: anything malformed becomes a no-op that is rejected, and the fingerprint is recomputed), a cheap check before any model is spent (every reason that applies is reported: unknown or kernel surface, wrong value, no-op, already in force, pinned by an operator, unmet requirement, dismissed before, capability beyond the grant, too large, evidence that does not resolve, a cluster the model cannot help with, an unknown reference, a task-specific id in the prose), an admission gate that decides whether the candidate beat the incumbent on runs the proposer never saw (a paired gain beyond a deadband, a step up the Ladder, no partition worse, a rise in cost paid for by a gain, a layer turned on must have fired; the label is screen or certificate), the evidence record shown line by line with absent fields shown as missing, and an append-only archive of outcomes with lineage and a best score that only rises, pruned by age and count. The surfaces, kernel list, layer facts and the runs are the app's.

- **Import:** `@buildaharness/runtime`: `suggestionFromJSON`, `suggestionFingerprint`, `isNoopSuggestion`, `validateSuggestionWith`, `admit`, `quantise`, `confidenceTerm`, `DEFAULT_GATE_CONFIG`, `describeEvidence`, `fixBreakList`, `SuggestionArchive`, `SUGGESTION_STATUSES`, `SUGGESTION_TIERS`, `DEFAULT_EDIT_SIZE_CAP`, `DEFAULT_ARCHIVE_RETENTION_MS`, `DEFAULT_ARCHIVE_MAX_ENTRIES`
- **Types:** `HarnessSuggestion`, `SuggestionStatus`, `SuggestionTier`, `SuggestionChange`, `SuggestionValidity`, `SuggestionDecision`, `ValidatorPorts`, `ValidatorSurface`, `ValidatorLayerFacts`, `ValidatorContext`, `ValidationResult`, `RejectionReason`, `ArmRecord`, `ArmResults`, `ArmVersions`, `PartitionInput`, `GateConfig`, `GateInput`, `GateResult`, `PartitionSummary`, `AdmissionReason`, `GateReasonCode`, `SuggestionEvidence`, `EvidenceLine`, `ArchiveEntry`, `NewArchiveEntry`, `ArchiveOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (ValidatorPorts, required): The app's surface registry, kernel path test, layer facts and reference check.
- **Failure:** never. Every check answers with reasons; a malformed suggestion is a no-op, not an error. The archive from JSON is total.
- **Limits:** Pure and deterministic: no model, no storage and no network. The runs the gate compares, the surface registry, the kernel list (a change to it is a kernel change: the admission and validator code are on it) and where the archive is kept are the app's. At the corpus sizes we have the label is always screen. Nothing here applies a change; consent, sending and applying are separate parts and stay off until the user turns them on.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `suggestionFromJSON` | Read a suggestion from anything; total, never throws. Unknown or malformed input becomes a no-op with an empty surface. | json?: any | HarnessSuggestion |
| `validateSuggestionWith` | Every reason a suggestion is rejected before any model call, or none. | s: any | ValidationResult |
| `admit` | Whether a candidate beat the incumbent on partitions the proposer never saw; accepted or not, a label (screen or certificate) and every reason. | partitions: array, turnsLayerOn: boolean, bestRecordedScore: number, config?: any | GateResult |
| `describeEvidence` | Every field of an evidence record as a line, in a fixed order; an absent field reads as missing. | e?: any | array |
| `fixBreakList` | The task ids a candidate fixed and broke across the partitions. | partitions: array | fixed: array<string>, broken: array<string> |

### Usage note

A suggested change to an app's own settings, from what a model wrote to what is kept. `suggestionFromJSON(json)` is total: anything malformed is a no-op with an empty surface (rejected later) and the fingerprint (`suggestionFingerprint`, FNV over surface, change and cluster, not prose) is recomputed, never trusted. `validateSuggestionWith(suggestion, ctx, ports)` runs before any model call and reports every reason that applies (`RejectionReason`): unknown or kernel surface, bad value, no-op, already in force, operator-pinned, unmet requirement, dismissed fingerprint, capability beyond the grant, edit too large, evidence that does not resolve, model-limited cluster, unknown reference, forbidden task id in the prose. The surfaces, kernel list, layer facts (`pinned`, `current`, `unmetWhenOn`, `protected`) and references come from the app through `ValidatorPorts`. `admit({ partitions, turnsLayerOn, bestRecordedScore, config? })` decides whether a candidate beat the incumbent on partitions the proposer never saw: equal task ids and versions, scores in [0, 1], a paired gain of at least the deadband on an unseen partition, a quantised score one Ladder step above the best recorded, no partition worse than minus the deadband, a cost rise paid for by a gain, and a fired beacon when a layer is turned on. The label is `certificate` only when the paired loss plus `sqrt(2 ln(K*T/delta)/m)` is below zero and that term is at most 0.1, otherwise `screen`. `describeEvidence` lists the evidence record in a fixed order with absent fields as "missing"; `fixBreakList` gives the tasks fixed and broken. `SuggestionArchive` is append-only (lineage by parent id, cell, gate result, decision), bounded by retention (90 days) and count (1,000); its best score survives pruning and only rises; `toJSON`/`fromJSON` (total) are the stored form. Nothing here applies a change, sends or collects anything.

## parts.provider_setup

Provider and API-key setup: clean a pasted key, check its shape offline (empty, spaces, another provider's key, too short), ask the provider whether it is accepted, and decide whether the app has the credentials its backend needs or must ask a visitor for a key.

- **Import:** `@buildaharness/runtime`: `cleanApiKey`, `checkApiKeyFormat`, `testApiKey`, `hasCredentials`, `requiresOwnKey`, `isKeyMissing`
- **Types:** `KeyRule`, `KeyProvider`, `KeyTestResult`, `CredentialFields`
- **Model calls:** 0. **Approval:** none. **Effects:** none; network: one GET to the provider in testApiKey
- **Failure:** closed. testApiKey never throws: no answer is `unverified`, 401 and 403 are `invalid`, other statuses `unverified`. The rest cannot fail. Statuses: `valid`, `invalid`, `unverified`.
- **Limits:** The providers (names, prefixes, test URLs, walkthrough text) are the app's data. A key that passes the shape check is not known to be valid until it is tested.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `cleanApiKey` | Strip whitespace and wrapping quotes from a pasted key. | raw: string | string |
| `checkApiKeyFormat` | Null when the key looks plausible, else a message for the user. | key: string | string |
| `testApiKey` | Ask the provider a free read-only question; never throws. | key: string | none |
| `hasCredentials` | Whether the config has the credential its backend needs. | config: any | boolean |
| `requiresOwnKey` | Whether the build is marked to make a visitor bring a key. | env: object, flag: string | boolean |
| `isKeyMissing` | Whether to steer the visitor to add a key: required, not on the desktop, no credentials. | required: boolean, isDesktop: boolean, hasKey: boolean | boolean |

### Usage note

```ts
cleanApiKey(' "sk-..." ')                       // strips whitespace and wrapping quotes
checkApiKeyFormat({ rule }, key)                // null, or a message: empty, spaces, other provider's prefix, too short
await testApiKey({ name, test: { url, headers: { Authorization: 'Bearer {key}' } } }, key, fetch)   // valid | invalid | unverified
hasCredentials(config, { anthropic: 'apiKey', proxy: 'authToken' })   // a backend not listed needs none
isKeyMissing(requiresOwnKey(env, 'VITE_REQUIRE_KEY'), isDesktop, hasKey)
```

- **Effects:** `testApiKey` makes one GET (10 s limit) through the `fetch` given.
- **Failure:** `testApiKey` never throws: no answer is `unverified`, 401 and 403 are `invalid`, other statuses `unverified`.

## parts.proxy_web_tools

Web search and page fetching through a proxy, for a place that cannot do either itself (a browser tab). A search result carries a signed tag that is kept by address; a later fetch of that exact address presents it. An address the model did not get from a search is granted only when the person typed it, otherwise the fetch is refused. The address guard gets a fixed non-routable answer in place of DNS: the proxy makes the real check.

- **Import:** `@buildaharness/runtime`: `createProxyWebTools`, `PROXY_MODE_DNS_SENTINEL`
- **Types:** `ProxyWebConfig`, `ProxyWebTools`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: the configured proxy: /web/search, /web/grant and /web/fetch
- **Failure:** closed. A proxy error throws with its own message; an address that was neither found by search nor typed throws before anything is sent. Throws: `Error`.
- **Limits:** The proxy, its token and the search key are the app's settings. Page text is untrusted: wrap it before a model reads it.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createProxyWebTools` | The search function, fetch function and resolver to give the web tools. | config: object | ProxyWebTools |

### Usage note

`createProxyWebTools({ proxyUrl, authToken, braveApiKey }, isUserAuthoredUrl)` gives `{ search, fetchImpl, dns }` for the web tools. `search` posts to `/web/search` and keeps each result's `fetchTag` by address; `fetchImpl` posts `/web/fetch` with that tag, or first `/web/grant` for an address the person typed, and throws for any other address. `dns` is `PROXY_MODE_DNS_SENTINEL`, a fixed non-routable answer: the proxy makes the real address check. A proxy error throws with its own message.

## parts.quoted_records

Records that quote the text (a claim: the sentence it is about, and where it was) and the links between records, following an edit of the text without a model. A record whose quote is gone and that a person did not confirm goes with its sentence, and so do the links that end at it; the others find their quote again nearest where it was (unchanged when it is nowhere). A proposed link between two sections goes when either section changed, because its reason was written about the text as it was; confirmed or drawn links stay.

- **Import:** `@buildaharness/runtime`: `followQuotedRecords`, `dropLinksTo`, `dropStaleProposedLinks`, `nearestOccurrence`
- **Types:** `QuotedRule`, `LinkEnd`, `FollowResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a quote that is nowhere is a dropped or an unmoved record in the result.
- **Limits:** Records are found again by their exact quote. Finding the records in a text is a model step and stays in the app.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `followQuotedRecords` | The records after an edit: those whose quote is gone and that are not kept are dropped (and their ids reported), the rest have their position moved to the occurrence of the quote nearest where it was. | records: array, markdown: string | records: array, gone: array<string> |
| `dropLinksTo` | The links that do not end at any of the ids. | links: array, ids: array<string> | array |
| `dropStaleProposedLinks` | The links without the proposed ones between two sections of which one changed. | links: array, changedSectionIds: array<string> | array |
| `nearestOccurrence` | Where a quote is now: the occurrence nearest where it was, or where it was when it is nowhere. | markdown: string, quote: string, was: number | number |

### Usage note

`followQuotedRecords(records, markdown, { quoteField, positionField, keptField? }, { dropGone? })` follows records that quote the text (a claim) through an edit with no model: a record whose quote is no longer in the text and that is not kept (`keptField` true) goes with its sentence (its id is in `gone`), and the others get their position moved to the occurrence of the quote nearest where it was (unchanged when it is nowhere). `dropLinksTo(links, ids)` takes out the links that end at a dropped record. `dropStaleProposedLinks(links, changedSectionIds, { originField, proposed, sectionType })` takes out the proposed links between two sections of which one changed; confirmed and drawn links stay. `changedSectionIds` (text sections) says which sections changed. Pure.

## parts.record_fields

Checking a stored record against a field schema written as data: text, number, whole number with limits, true or false, one of a list of words, one fixed word, a list, a map, a nested record, optional fields, defaults and what to do with a field the schema does not name (leave it out, keep it or refuse it). It names the first problem with the path of the field and the words zod's English messages use, so a record that a zod schema used to check is refused with the same reason. It fits the schema of the versioned format part.

- **Import:** `@buildaharness/runtime`: `validateFields`, `fieldsFormatSchema`
- **Types:** `FieldSchema`, `FieldType`, `FieldKind`, `FieldIssue`, `FieldsResult`, `RecordKind`, `UnknownFields`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a damaged record is a result with its problems.
- **Limits:** Structure and limits only: no custom message, no refinement, no choice between shapes. The words are zod's English ones.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `validateFields` | The record read with its defaults filled in and its unknown fields dealt with, or every problem with its path and message. | value: any | none |
| `fieldsFormatSchema` | The schema in the form the versioned format part takes. |  | none |

### Usage note

`validateFields({ root, records }, value)` checks a stored record against a field schema written as data and returns `{ ok: true, value }` or `{ ok: false, issues: [{ path, message }] }`, all problems in the order of the schema. A record kind is `{ fields, unknown? }`; a field is `{ type, optional?, default?, ... }` with `type` one of `string`, `number`, `integer` (with `min`/`max`, inclusive), `boolean`, `enum` and `literal` (`values`), `list` and `map` (`of`: the type of an element or a value), `object` (`ref`: a record kind by name) and `any`. `unknown` says what a field the kind does not name becomes: `strip` (left out, the default), `keep` or `reject`. The words are those of zod's English messages (`Required`, `Expected string, received number`, `Invalid enum value. Expected 'a' | 'b', received 'z'`, `Number must be greater than or equal to 0`, `Expected integer, received float`, `Unrecognized key(s) in object: 'x'`), so a record that was checked by a zod schema is refused with the same reason. `fieldsFormatSchema(schema)` fits the `schema` of `defineFormat`, whose refusal then reads `The <name> is damaged at claims.0.kind: Invalid enum value ....`. Not matched: a custom message, a refinement, a union, and the fields of a zod object that holds an unknown-key rule other than strip, strict or passthrough. Pure.

## parts.record_list_ops

Edits of a record's keyed lists, generic over the app's types: change one item by id; edit an item with one required and one optional text field (an empty required one is refused, an empty optional one is dropped); remove an item and every reference to it; confirm a claim; add and remove a support link with the claim's status following (none, attached); and drop the sources a run added with the links to them, resetting a claim left with no backing.

- **Import:** `@buildaharness/runtime`: `updateById`, `editTextItem`, `removeItemAndRefs`, `confirmItem`, `hasSupportLink`, `withSupportLink`, `claimsAfterDetach`, `withoutFoundSources`
- **Types:** `ListRefusal`, `SupportLink`, `SupportStatuses`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A missing item or an empty required text is a refusal with the caller's reason. Statuses: `reason`.
- **Limits:** Pure functions of the lists: reading and saving the record, the id of a new link and the wording are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `updateById` | The list with the item changed. | id: string | array |
| `editTextItem` | The list with the item edited, or the reason it was refused. | id: string | none |
| `removeItemAndRefs` | The list without the item and without references to it. | id: string, refsField: string | array |
| `confirmItem` | The claims with one confirmed, optionally of another kind. | id: string | array |
| `hasSupportLink` | Whether the claim already has that link to the source. | linkKind: string, claimId: string, sourceId: string | boolean |
| `withSupportLink` | The claims and links with the link added. | claimId: string | none |
| `claimsAfterDetach` | The claims with one reset to no source when nothing backs it any more. | linkKind: string, claimId: string | array |
| `withoutFoundSources` | The claims, sources and links without the sources a run added. | claimId: string, sourceType: string | none |

### Usage note

Edits of a record's keyed lists, generic over the app's types: change one item by id, edit an item with one required and one optional text field (empty required refused), remove an item and every reference to it, confirm a claim, add and remove a support link with the claim's status following (none, attached), and drop the sources a run added with the links to them.

## parts.record_rules

The rules that keep a person's work safe when a model proposes changes to the records around a text: a confirmed or hand-drawn link is removed or changed only by the person, only the person confirms, a model may flag a section for review but never clear the flag, and a reference to a record that does not exist is reported and never silently deleted. Each returns a new value or a refusal with a reason.

- **Import:** `@buildaharness/runtime`: `removeLinkRule`, `confirmLinkRule`, `reviewTransition`, `findDanglingReferences`
- **Types:** `Refusal`, `LinkRule`, `LinkRuleMessages`, `ReviewRule`, `Reference`, `Dangling`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refused change is a result with a reason.
- **Limits:** Who counts as the person, which origins are protected and the wording of a refusal are the caller's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `removeLinkRule` | The record without the link, or a refusal when it is protected and the one asking is not the person. | linkId: string, byOwner: boolean | none |
| `confirmLinkRule` | The record with the link confirmed, or a refusal when the one asking is not the person. | linkId: string, byOwner: boolean | none |
| `reviewTransition` | Whether someone may move a record from one review state to another. | current: string, next: string, by: string | none |
| `findDanglingReferences` | Every reference whose id is not in its collection, with where it is and what is wrong. |  | array |

### Usage note

`removeLinkRule(meta, linkId, byOwner, rule)` and `confirmLinkRule(meta, linkId, byOwner, { ...rule, confirmedOrigin })`: a link whose origin is protected (`rule.protectedOrigins`: confirmed, hand-drawn) goes only for the owner, and only the owner confirms; the result is `{ ok, meta }` or a refusal with the reason in `rule.messages`. `reviewTransition(current, next, by, rule)` says whether `by` may move a record's review state: a model (`rule.flaggers`) may flag it, never clear it; only the owner marks it cleared or leaves the flagged state. `findDanglingReferences(items, known)` lists every reference (`{ type, id, lead, noun? }`) whose id is not in the collection of its type, as `where` and `${lead} ${noun ?? type} ${id} that does not exist`, in the order given. Nothing is deleted. Pure; the wording is the caller's.

## parts.record_store

Record stores for batch judgement: in memory, or over a memory adapter.

- **Import:** `@buildaharness/runtime`: `memoryRecordStore`, `adapterRecordStore`
- **Types:** `StoredRecord`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: records under the prefix
- **Ports it needs:** `adapter` (MemoryAdapter, optional): Storage for the persistent store.
- **Failure:** closed. A storage failure is thrown.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `memoryRecordStore` | Records that end with the process. |  | RecordStore |
| `adapterRecordStore` | Records that survive a restart. | prefix: string | RecordStore |

### Usage note

```ts
const r = await judgeBatch(threads, {
  id: (t) => t.id,
  render: async (t) => mayRead(t) ? { text: wrapped(t) } : { skip: 'excluded' },
  system: PROMPT, listKey: 'triage',
  entry: EntrySchema, entryId: (e) => e.threadId,
  toRecord: (e) => ({ ...e }),
}, { ask, store: adapterRecordStore(adapter, 'triage:'), batchSize: 20, concurrency: 3 })
```

- **Spec:** also `settle` (decided without a model), `basis` (judge again when it changes) and `userMessage` (default: texts joined by `=====`). `toRecord` returns `undefined` for "answered, nothing to keep" and `null` for "not usable".
- **Resume:** running again skips items that have a record on the same basis, so it needs a persistent store. `again: true` judges them anyway.
- **Pinned:** a record the store reports as `pinned` is not overwritten, whether pinned before or during the call.
- **Failure:** never throws for a model failure. `failed` (the call threw), `unanswered` (no usable entry) and `notAsked` are kept apart; `failedCalls` also counts unreadable answers. `firstError` is the first error of the run, `{ kind: 'call_failed' | 'spend_cap' | 'unreadable', message }` (a missing key is a `call_failed` with its text; the message is outside text, show it as such); `onBatch` gets the same as `batch.error`. A caller that must stop on one kind of error (a missing key) checks before the run. A `SpendCapReachedError` stops the run (`spend_cap`). A store failure throws.
- **Stop:** `shouldStop` sends no further batch; `signal` ends the wait and nothing more is written; `budget` counts one call per batch.
- **Spec:** `readId(shown)` turns the id the model was shown back into the item's id (see Documents of a folder).
- **Also:** `estimateBatch`, `readBatchEntries`, `memoryRecordStore`, and `judgedRecords(items, spec, store)`, the items whose record is on their current basis, with the record: what a later step (a move plan, a report) may act on, never an answer about an item as it was. What to do with them (a predicate, a destination) is the app's own two lines.
- **`ask`** is a `TextModel`: the run's `signal` arrives as `options.signal`.
- **Not covered:** retries, tool loops. Wrapping outside text is `render`'s job.

## parts.reminder_tools

The two reminder tools a model can call, `create_reminder` and `list_reminders`, and running them over a reminder store.

- **Import:** `@buildaharness/runtime`: `CREATE_REMINDER_TOOL`, `LIST_REMINDERS_TOOL`, `REMINDER_TOOLS`, `executeReminderToolWith`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: one record per created reminder, in the reminder store
- **Ports it needs:** `store` (ReminderStore, required): Where reminders are kept.
- **Failure:** closed. An unknown tool name throws; a missing text argument throws. Throws: `Error`.
- **Limits:** Stores the raw text only: there is no due-date parsing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `executeReminderToolWith` | Run one reminder tool; the result is the text for the model. | toolName: string, input: object | string |

### Usage note

`CREATE_REMINDER_TOOL`, `LIST_REMINDERS_TOOL` and `REMINDER_TOOLS` are the tool definitions. `executeReminderToolWith(store, toolName, input)` runs one: create stores the text as a reminder; list gives one line per reminder. An unknown tool throws. Whether a "reminder" is really a fact about the person is the model's call from the tool description; no word list refuses it (removed 2026-12-09).

## parts.reply_audit

Checks a finished reply against what the system recorded: it claims only recorded work, does not promise work not done, states no outside facts it did not read, matches the command output it quotes, does not deny recorded work, does not think aloud, and answers the message. Two model calls at once and a third on a disagreement, a category stands on two votes, and a failed check never flags a reply. Words the user notice and the one automatic retry. It refuses to run without the record of applied actions. The action-record format (the block the system appends to a stored reply, and its removal from model text) comes with it.

- **Import:** `@buildaharness/runtime`: `auditReply`, `replyAuditNotice`, `auditRetryNudge`, `createActionRecordFormat`, `ReplyAuditError`, `CLEAN_AUDIT`, `NON_ANSWER_CHECK_MAX_CHARS`, `AUDIT_NUDGE_PREFIX`, `sourceTarget`, `describeSourcesRead`
- **Types:** `ReplyAudit`, `ReplyAuditInput`, `ReplyAuditPrompts`, `ActionRecordFormat`
- **Model calls:** 2-3. **Approval:** none. **Effects:** none
- **Ports it needs:** `llmClient` (ILLMClient, required): The model.; `prompts` (ReplyAuditPrompts, required): The two prompts, the app's wording of what a good reply is.
- **Failure:** reports. A model or reading failure counts as no vote; fewer than two usable audit answers give a clean audit. Without the `actions` list it throws. Throws: `ReplyAuditError`.
- **Limits:** It reports; showing the notice and running the retry turn are the app's. The prompts, the marker and the wording of the notice are fixed by the app's stored format and tests. Exports to a framework do not carry it yet (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `auditReply` | The audit of one reply. | input: object | claimsUnrecordedWork?: boolean, promisesWorkNotDone?: boolean, unverifiedOutsideFacts?: boolean, contradictsCommandOutput?: boolean, contradictsRecordedWork?: boolean, leaksSelfCorrection?: boolean, nonAnswer?: boolean |
| `replyAuditNotice` | The user-facing lines for what the audit found; nothing when it found nothing. | audit: object, actions: array<string> | string |
| `auditRetryNudge` | The message for the one automatic retry, or nothing when the reply needs none. | audit: object, recorded: array<string>, userMessage?: string | string |
| `createActionRecordFormat` | The write, find and strip functions for the app's action-record marker. | marker: string | ActionRecordFormat |

### Usage note

`auditReply(input, client, prompts, { model?, onUsage?, checkNonAnswer? })` checks a reply against the record: two calls at once, a third on a disagreement, a category stands on two votes, a failed check never flags. `input.actions` (the applied-action record, an empty list for none) is required: without it the call throws `ReplyAuditError`. `prompts` are the app's two prompts (`audit` answers the six boolean keys of `ReplyAudit`, `responds` answers `{"respondsToMessage"}`).

- `replyAuditNotice(audit, actions)` and `auditRetryNudge(audit, recorded, userMessage?)` give the notice and the one automatic retry message; `AUDIT_NUDGE_PREFIX` starts every retry message.
- `createActionRecordFormat(marker)` gives `suffix`, `contains` and `strip` for the block the system appends to a stored reply; the marker is the app's stored format. Support in the four frameworks: missing.

## parts.reply_audit_stage

The reply-audit-and-retry step of a turn, over ports. It audits the delivered reply, appends the audit notice to the result, and when the finding earns it runs one automatic correction turn under a bounded retry budget: a first reply may be corrected for any finding, the reply to a correction only when it is itself an announcement or a non-answer, nothing once the budget is used. A model that wrote a forged action record into a turn that recorded no action counts as claiming unrecorded work. The flagged turn and its audit are billed before the retry runs. A correction that throws or comes back unfinished never replaces the delivered reply: the notice is added and the flagged reply stands. It answers retried, kept or continue.

- **Import:** `@buildaharness/runtime`: `runReplyAuditStage`
- **Types:** `AuditStageResult`, `ReplyAuditStagePorts`, `ReplyAuditStageOutcome`
- **Model calls:** 2-3 per audit, plus the correction turn. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (ReplyAuditStagePorts, required): What the app owns: recorded actions, the audit call, the retry budget, the correction turn, spend, log and stream marker.
- **Failure:** reports. A throwing or unfinished correction is reported through the note port and the flagged reply stands; the audit never throws for a model failure.
- **Limits:** What was recorded, the audit prompts, how a correction turn runs, the log wording around it and closing the turn are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runReplyAuditStage` | The audit and the one bounded correction of one delivered reply. | result: object | kind: string |

### Usage note

```ts
const outcome = await runReplyAuditStage(result, {
  userMessage, recorded, commandOutputCount, isCorrection, forgedRecord,
  runAudit: (onUsage) => auditReply(input, llm, prompts, { onUsage }),
  budget, retryTurn: (nudge) => runCorrectionTurn(nudge), acceptCorrection: (r) => r.status === 'ok',
  recordSpend, note, markCorrection,
})                                                       // { kind: 'retried', result } | { kind: 'kept' } | { kind: 'continue' }
```

- **What it does:** audits the delivered reply, appends the user notice to `result.auditNotice`, and when the finding earns it runs one correction turn under a bounded retry budget. Without a retry the audit's usage is folded into `result.usage`.
- **Retry rule:** a first reply is corrected for any finding with a nudge; the reply to a correction only when it is itself an announcement or a non-answer; never past the budget.
- **Failure:** a correction that throws, or that comes back unfinished (`acceptCorrection` false), never replaces the delivered reply: `kept` is returned, the notice is on the result, and the spend of the flagged turn and its audit was recorded before the retry ran.
- **App side:** what was recorded, how a correction turn runs, the debug log, the stream marker and closing the turn on `kept` stay with the app.

## parts.reply_grounding

Compares a finished reply with the raw text the tools returned: one bounded model call, never a harness layer. It recomputes any arithmetic itself instead of trusting a figure a source states about itself, treats the tool text as untrusted data, and answers grounded or ungrounded (with one sentence on the discrepancy). With nothing to compare (no raw tool text, an empty reply) or a failed or unreadable call it answers not checked, never a guessed grounded: a check that could not run must not upgrade a reply to verified.

- **Import:** `@buildaharness/runtime`: `checkReplyGrounding`, `GROUNDING_SYSTEM_PROMPT`
- **Types:** `GroundingResult`, `GroundingSource`, `GroundingVerdict`
- **Model calls:** 0-1. **Approval:** none. **Effects:** none
- **Ports it needs:** `llmClient` (ILLMClient, required): The model.
- **Failure:** reports. Nothing to compare, a failed call or an unreadable answer gives not_checked.
- **Limits:** It reports; what a verdict changes (a note, a downgrade of a claim) and whether the check is on are the app's. The prompt is fixed by the app's tests. Exports to a framework do not carry it yet (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `checkReplyGrounding` | The check of one reply against what the tools returned. | input: object | verdict: string, discrepancy?: string |

### Usage note

`checkReplyGrounding({ question, reply, sources }, llm, model?, onUsage?)` (`reply-grounding.ts`) compares a finished reply with the raw text its tools returned, in one bounded model call. A source is `{ tool, target?, excerpt? }`; only sources with text count, and each is wrapped as outside content. The model recomputes any arithmetic itself instead of trusting a figure a source states about itself, and answers `grounded` or `ungrounded` (with one sentence in `discrepancy`). With nothing to compare (no source text, an empty reply) or a failed or unreadable call the result is `not_checked`, never a guessed `grounded`: a check that could not run must not upgrade a reply to verified. `GROUNDING_SYSTEM_PROMPT` is the prompt. It reports; what a verdict changes and whether the check is on are the app's. It is a check of the reply, not a layer of the harness. A design asks for it with the turn's `grounding` option and a `grounding` stage.

## parts.repo_search_record

Recording what a repository search found for one claim: no result or a problem (noted on the claim, entry could not check or no source found, with "Not about this repository" for a claim that is not about code), or a verdict with the lines it rests on (three lines before and two after, cut to a limit) kept as code sources attached to the claim as proposed, and the claim settled with the verdict. Over ports: the app stores the sources and the claim.

- **Import:** `@buildaharness/runtime`: `recordSearchResult`, `evidencePassage`
- **Types:** `SearchEvidence`, `SearchResultLike`, `SearchEntry`, `RecordSearchPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the sources and claims the ports write
- **Failure:** reports. A port that throws throws through; nothing is retried.
- **Limits:** The search itself, the stores and the claim types are the app's ports.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `evidencePassage` | The lines kept for a piece of evidence: three before, two after, cut to the limit. | from: number, to: number, maxChars: number | string |
| `recordSearchResult` | Records one claim's search result through the ports and returns its entry for the report. | quote: string | none |

### Usage note

```ts
recordSearchResult(result, quote, { fileText, addressOf, repoName, maxPassageChars, setLookup, addCodeSource, attachProposed, settle })   // the report entry
evidencePassage(text, from, to, maxChars)
```

- **Rule:** a problem or a verdict of not supported is noted on the claim and the entry says so; evidence becomes code sources (three lines before, two after, cut) attached as proposed, then the claim is settled with the verdict.
- **Not here:** the search, the stores, the claim types.

## parts.repo_search_verify

Verifying claims against an attached repository, over ports: the index is built once per reader and dropped when it failed or was only partly readable (a repository with more than 5 files and 5% unreadable is refused, with the reason), the claims go in batches, a stop is honoured between batches, progress is reported before each batch, a batch whose search throws marks its claims could not check with the reason, and each result is recorded.

- **Import:** `@buildaharness/runtime`: `runRepoSearch`
- **Types:** `RepoSearchPorts`, `RepoSearchOptions`, `RepoIndexLike`, `SearchEntryLike`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the record port writes for each result
- **Ports it needs:** `ports` (RepoSearchPorts, required): The reader, its index, the model's search and where results are recorded.
- **Failure:** reports. A batch whose search throws becomes could-not-check entries; an unreadable repository or an index that failed throws. Statuses: `reason`.
- **Limits:** The reader, the index, the search loop (a model) and the storage are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runRepoSearch` | One entry per claim searched, in order. | ids: array<string>, batchSize?: number | array |

### Usage note

`runRepoSearch(ids, { batchSize, shouldStop, onProgress }, ports)` verifies claims against an attached repository: the index is built once per reader and dropped when it failed or was only partly readable (more than 5 files and 5% unreadable is refused with the reason), the claims go in batches of 25 by default, a stop is honoured between batches, progress is reported before each batch, a batch whose search throws marks its claims `could_not_check` with the reason, and each result is recorded through `ports.record`.

```ts
const entries = await runRepoSearch(claimIds, { shouldStop }, { reader, cachedIndex, startIndex, dropIndex, claimsOf, search, record })
```

## parts.repo_source

Reading a folder of files or a GitHub repository as a source of passages: a folder reader over a file listing or a file backend (dependency and build folders skipped, a file limit), a GitHub reader over the public API, several readers combined, addresses of a file in a folder, matching file names to what the person typed, and a searchable index of the files (a pattern search with line numbers and a read of lines) with bounded answers.

- **Import:** `@buildaharness/runtime`: `isSkippedFolder`, `folderFileAddress`, `pathInFolder`, `walkFolder`, `folderFromListing`, `folderFromFsBackend`, `matchFolderFiles`, `parseGithubRepoAddress`, `githubRepoReader`, `combineRepos`, `createRepoIndex`, `buildRepoIndex`, `FOLDER_MAX_FILES`, `MAX_INDEXED_FILE_CHARS`, `REPO_MAX_ANSWER_CHARS`, `REPO_MAX_MATCHES`
- **Types:** `FolderReader`, `RepoReader`, `GithubRepoSpec`, `GithubReaderOptions`, `RepoIndex`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A file that cannot be read is skipped and counted; a repository that cannot be reached is an error result of the reader, not an exception in the index. Statuses: `unreadable`.
- **Limits:** Read only; nothing is written anywhere. The network is the fetch given to the GitHub reader. The ceilings are exported as constants: the files a folder reader lists (FOLDER_MAX_FILES), the size of a file the index keeps (MAX_INDEXED_FILE_CHARS) and the text and the number of matches one search answers with (REPO_MAX_ANSWER_CHARS, REPO_MAX_MATCHES).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `folderFromListing` | A folder reader over a directory listing and a text-file read. | root: string, name: string | none |
| `folderFromFsBackend` | A folder reader over a file backend. | root: string, name: string | none |
| `parseGithubRepoAddress` | A GitHub repository (owner, name, optional branch and folder) from what the person typed, or nothing. | input: string | none |
| `githubRepoReader` | A reader of a public GitHub repository. |  | none |
| `combineRepos` | Several readers as one. |  | none |
| `matchFolderFiles` | The files whose names match what the person typed, best first. | query: string, limit?: number | array |
| `buildRepoIndex` | The searchable index of every file a reader lists; unreadable and oversize files are left out and counted. |  | none |
| `createRepoIndex` | The same index from files already read. |  | none |

### Usage note

Folders and repositories as a source of files. `folderFromListing(fs, root, name)` and `folderFromFsBackend(fs, root, name)` give a `FolderReader` (`list`, `read`, `name`) over a directory listing or a file backend, skipping dependency and build folders (`isSkippedFolder`) and stopping at a file limit. `folderFileAddress`/`pathInFolder` write and read a file's address; `matchFolderFiles(files, query)` finds files by what the person typed. `parseGithubRepoAddress` reads a repository address, `githubRepoReader(spec, { fetch })` reads a public repository, `combineRepos` joins readers. `buildRepoIndex(reader)` (or `createRepoIndex(files)`) is a searchable index with a pattern search (line numbers, bounded answers: `MAX_MATCHES` 30, `MAX_ANSWER_CHARS` 4000, files over `MAX_INDEXED_FILE_CHARS` left out and counted) and a read of lines. Read only; nothing is written. The network is the fetch given.

## parts.repo_verify

Checking a batch of claims against a repository with a model that can look things up: it searches, reads lines and lists folders, and answers each claim with a verdict and the file lines and exact words that decide it. The loop runs the lookups, refuses answers whose quoted words are not in the named file (the model is never trusted on a quote), and sends unsettled or unsourced claims back once in the same conversation. A backend without tool definitions is served through text tool calls.

- **Import:** `@buildaharness/runtime`: `verifyBatchWithTools`, `checkAnswers`, `locateExcerpt`, `REPO_TOOLS`
- **Types:** `LoopVerdict`, `LoopEvidence`, `LoopResult`, `LoopStep`, `LoopOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A claim the loop could not settle comes back with a problem and no evidence; a model that fails to answer is the same, never an exception from the checks. Statuses: `problem`.
- **Limits:** Read only. The prompt is for software repositories. The model judges; only quotes are checked mechanically, so a verdict is as good as its cited lines.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `verifyBatchWithTools` | One result per claim: verdict, reason, evidence found word for word with recomputed line numbers, and a problem when the result cannot be trusted. |  | array |
| `checkAnswers` | The model's answer as one result per claim; a missing answer, unknown verdict or unfound quote is marked with its problem. | claimIds: array<string> | array |
| `locateExcerpt` | The first and last line of an excerpt in a file text, or nothing when its words are not there; white space and case do not count and "..." joins pieces. | text: string, excerpt: string | from: number, to: number |

### Usage note

`verifyBatchWithTools({ claims: [{ id, quote }], articleText }, index, llm, options?)` checks claims against a `RepoIndex` with a model that may call `search`, `read` and `list` (`REPO_TOOLS`). Verdicts: supported, partly_supported, contradicted, not_supported, not_about_code. Every verdict except the last two must cite a file and a verbatim excerpt; `checkAnswers`/`locateExcerpt` accept it only when the words are in that file and give back the line range found in the file, not the one the model said. A claim with no answer, no usable verdict or no found quote carries a `problem`; those go back to the model once in the same conversation (`gapPass`, default on). A backend without tool definitions goes through `callWithTextTools`. Options: `maxToolCalls` (60), `maxTurns`, `maxTokens` (12,000), `onStep`, `onUsage`. Read only.

## parts.report_file

One report file written from kept judgement records: grouped by a field of the record or of the elements of a list in it, each line with its source path, and a count of the items with no current record. Written by the app, never by a model, through a temp file and a rename.

- **Import:** `@buildaharness/runtime`: `buildReport`, `writeReport`
- **Types:** `ReportOptions`, `ReportFileOptions`, `ReportRow`, `ReportText`, `ReportResult`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: one report file in the folder: a report the app wrote earlier is replaced; any other file is refused
- **Ports it needs:** `fs` (FsBackend, required): The folder's files.
- **Failure:** closed. Throws for a file name that is not a plain .md or .txt name, a folder that is not a full path or does not exist, a target that is a folder, a link that leads out of the folder, an existing file that is not a report the app wrote, or a write that fails (the old report stays whole and the temp file is removed). Throws: `Error`, `PathOutsideWorkspaceError`.
- **Outside text:** [{"field":"text","wrapped":false}]
- **Limits:** Reports only on kept judgement records. The model's words are data in it, cleaned of line breaks, hidden characters and markup and cut at 500 characters; the text, the folder and the file name come from the app. One group level. The first line is a marker comment: a file without it is never replaced. Cut at 1,000,000 characters (`truncated`).
- **Generated by the app generator as:** `step.write_report` (step, `writeReport`). A part with no template cannot be used in a design.
- **Support:** langgraph: partial, crewai: partial, mastra: partial, microsoft_agent_framework: partial

| Operation | What it does | Input | Output |
|---|---|---|---|
| `writeReport` | Reads the records that are on their items' current basis (judgedRecords), builds the report and writes it as `<folder>/<fileName>`. Items with no current record are counted, not listed. Replaces a report the app wrote earlier; refuses any other file of that name. | items: array<object>, folder: string, fileName: string, title: string, groupBy?: string, itemsField?: string | written: string, answered: number, listed: number, unanswered: number, groups: number, atomic: boolean, truncated: boolean |
| `buildReport` | The report text alone, from rows of {id, record}: no file is touched. | rows: array<object>, unanswered: number, title: string, groupBy?: string, itemsField?: string | text: string, answered: number, listed: number, unanswered: number, groups: number, truncated: boolean |

### Usage note

```ts
const r = await writeReport(documents, documentJudgeParts(folder), store, {
  fs, folder: '/notes', fileName: 'digest.md',
  title: 'Action items', groupBy: 'owner', itemsField: 'items',
})
```

- **What it does:** takes the items that have a record on their current basis (`judgedRecords`), builds one markdown report from the records, and writes it. `buildReport(rows, unanswered, options)` is the text alone.
- **Options:** `title`; `groupBy`, a field of each record, or, with `itemsField`, of each element of that list of objects (a record or element without it goes under "(none)"); `itemsField`, the record field that holds the list. Each line is the element's other scalar fields and the item's path. Groups and lines are sorted, so the same records give the same text.
- **Counts:** the report says how many items have an answer, how many lines are listed, and how many items have no current record yet (never judged, or changed since): those are counted, never listed.
- **Never model-written:** the text, the folder and the file name come from the app; a model's words are data in it, cleaned of line breaks, hidden characters and markup. The file name must be a plain name ending in `.md` or `.txt`; a name with a path, a leading dot or `..` is refused. The folder must exist; a link that leads out of it is refused. The first line of the file is a marker comment; a file that exists without it is not a report of the app and is never replaced.
- **Write:** to `.<name>.tmp` in the folder, then renamed over the old report, so a failure leaves the old report whole. A backend without `rename` writes in place (`atomic: false` in the result). The report is cut at 1,000,000 characters and says so (`truncated`).
- **Failure:** throws for a bad file name or folder, a target that is a folder, or a write that fails (the temp file is removed).
- **Not covered:** other formats, several files, reports of anything but kept judgement records.

## parts.resend_transport

Delivers one message through the Resend HTTP API: a single authenticated POST in Node or the browser. A network failure or a non-success answer becomes the app's delivery error (the first 300 characters of the answer as detail); a success returns the provider's id. The key and sender come from the app's settings, never from the model.

- **Import:** `@buildaharness/runtime`: `createResendTransport`, `emailSenderFor`
- **Types:** `TransportMessage`, `ResendTransportOptions`, `ResendTransportResult`, `EmailSenderSettings`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; network: api.resend.com
- **Failure:** closed. A delivery failure throws the app's error; no fetch at build time throws. Throws: `Error`.
- **Limits:** The message shape, the error type and the address check are the app's; approval before a send is the app's staging.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createResendTransport` | The sender. | apiKey: string, from: string, endpoint?: string | none |
| `emailSenderFor` | The transport the settings name (SMTP or Resend), or nothing when email is off or not fully set up. |  | none |

### Usage note

`createResendTransport(options, deliveryError, endpoint?)` (`resend-transport.ts`) delivers one message through the Resend HTTP API: one authenticated POST of sender, recipients, subject and plain text, in Node and the browser. A network failure and a non-success answer become the app's delivery error (the first 300 characters of the answer as detail); a success returns the provider's id. The key and the sender come from the app's settings, never from the model. Staging and approval before a send are the app's.

`emailSenderFor(settings, { smtp, resend })` (same file) is which transport the settings name: undefined when email is off or has no sender, the SMTP builder's result when the provider is `smtp` and host and port are set (auth only when user and password are both set), the Resend builder's when the provider is `resend` and the key is set, otherwise undefined. The two builders are the app's (the SMTP one is Node-only, so a browser build leaves it out and gets undefined for `smtp`).

## parts.resolve_flow

Resolving the issues of a text one category at a time: the wanted categories in a fixed order, a stop honoured between categories (the ones already worked on keep what they did), the acceptance of prepared suggestions last when asked, and the wording each action reports (suggested changes added and where to accept them, accepted and no longer fitting, checked of total, dismissed or confirmed).

- **Import:** `@buildaharness/runtime`: `resolveAllFlow`, `resolveCategoryFlow`, `suggestionReport`, `acceptedReport`, `checkedReport`, `countReport`
- **Types:** `ResolveReportOf`, `ResolveAllOptions`, `IssueRule`, `IssueRules`, `CategoryPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A failing action throws through; the categories already done keep what they did.
- **Limits:** The model calls, the category names and the rules table (the wording given to the model) are the app's, as data.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `suggestionReport` | What a run that prepared suggested changes reports. | category: string, added: number, none: string, model?: string | none |
| `acceptedReport` | What accepting all suggestions reports. | category: string, accepted: number, skipped: number | none |
| `checkedReport` | What a batch of checks reports. | category: string, checked: number, total: number, model?: string | none |
| `countReport` | What dismissing or confirming a count of items reports. | category: string, n: number, verb: string | none |
| `resolveCategoryFlow` | One category resolved by its rule in a table of data: accept all suggestions, change the record and count it, run a capped batch of support checks, or ask for suggestions about the items found (the instruction wording has {lines} where the items go). | model?: string | none |
| `resolveAllFlow` | Every wanted category in order, one action each, honouring a stop between categories; the acceptance action last when asked. | order: array<string>, acceptCategory: string | array |

### Usage note

```ts
resolveAllFlow(order, 'suggestions', { categories, accept, onProgress, shouldStop }, (category) => resolveOne(category))
suggestionReport(category, added, none, model); acceptedReport(category, accepted, skipped); checkedReport(category, checked, total, model); countReport(category, n, 'dismissed')
```

- **Rule:** categories run in the given order whatever order they were asked in; a stop is checked before each category; with `accept` the acceptance runs last, after the others.
- **Not here:** the actions, the category names, the model instructions.

## parts.responsive_layout

Which layout a width gets (phone, tablet, desktop) from breakpoints the app can set, the same from a media-query test, the width of a resizable side column kept within its limits and the room there is, and whether a reader sits beside the list, below it or replaces it.

- **Import:** `@buildaharness/runtime`: `layoutFor`, `layoutFromMedia`, `clampSide`, `readerPlacement`, `DEFAULT_LAYOUT_METRICS`
- **Types:** `LayoutMode`, `LayoutMetrics`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Cannot fail on typed input.
- **Limits:** Reading the real window width or media query is the screen's (it supplies `matches`).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `layoutFor` | The layout of a width. | width: number | string |
| `layoutFromMedia` | The layout from a media-query test; no test reads as a phone. |  | string |
| `clampSide` | The side column width within its minimum, its maximum and the room there is. | px: number, room?: number | number |
| `readerPlacement` | Beside, below or replacing the list. | mode: "phone" \| "tablet" \| "desktop", viewportWidth: number, sideWidth: number, railPinned: boolean | string |

### Usage note

```ts
layoutFor(window.innerWidth)                  // 'phone' < 640 <= 'tablet' < 960 <= 'desktop'
layoutFromMedia((q) => window.matchMedia(q).matches)
clampSide(dragPx, roomPx)                     // 260..640 by default
readerPlacement('desktop', width, sideWidth, railPinned)   // 'beside' | 'below' | 'replace'
```

- **Numbers:** `DEFAULT_LAYOUT_METRICS`; every function takes a `LayoutMetrics` to change them. No media test reads as a phone.

## parts.sample_mode

Sample mode: the app runs on invented data with no network and no model. A model client that refuses every call with the app's sample message, the answer a chat message gets, whether a backend name is the sample's, and the choice between sample, live and unavailable data.

- **Import:** `@buildaharness/runtime`: `createSampleMode`, `chooseDataSource`
- **Types:** `SampleMode`, `DataSource`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. The client's calls throw an Error with the sample message by design. Throws: `Error`.
- **Limits:** The sample data and the sample text are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createSampleMode` | The sample mode of an app. | backend: string, message: string | SampleMode |
| `createSampleMode` | The reply a chat message gets at once: the message with a full stop. |  | reply: string, model: string |
| `createSampleMode` | Whether a backend name is the sample's. | backend?: string | boolean |
| `createSampleMode` | A model client that throws the message on every call. |  | ILLMClient |
| `chooseDataSource` | sample when asked for; else live when there is one; else sample if the app falls back, else unavailable. | sample?: boolean, liveAvailable: boolean, fallbackToSample?: boolean | string |

### Usage note

```ts
const sample = createSampleMode({ backend: 'sample', message: 'This is only a sample' })
const llm = sample.llm()                  // every call throws the message
sample.answer()                           // { reply: 'This is only a sample.', model: 'sample' }
chooseDataSource({ sample: false, liveAvailable: false, fallbackToSample: true })   // 'sample'
```

- **Effects:** none; nothing leaves the machine. The invented data and its text are the app's.

## parts.sample_plan

A nine-task plan with every task status (complete, running, pending, waiting for a person, blocked, failed, cancelled), as plain data, for demos and the plan viewer's tests. The viewer snapshot is made from it by the app.

- **Import:** `@buildaharness/runtime`: `sampleNineTaskPlan`
- **Types:** `SamplePlan`, `SamplePlanTask`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure data.
- **Limits:** Demo data only; turning it into the viewer snapshot is the app's (bound to its plan types).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `sampleNineTaskPlan` | The plan: success criteria, rationale and nine tasks. |  | none |

### Usage note

`sampleNineTaskPlan()` (`sample-plan.ts`) returns a nine-task plan with every task status (complete, running, pending, human required, blocked, failed, cancelled) as plain data, for demos and the plan viewer's tests. The app turns it into its viewer snapshot.

## parts.scripted_client

A deterministic model client for tests and demos, with no network, key or model: structured calls are answered by an intercept the app gives, then by the first side call whose marker the system prompt contains (an inert default), else by the next scripted response in order; running out throws; plain chat streams fixed chunks.

- **Import:** `@buildaharness/runtime`: `createScriptedClient`
- **Types:** `ScriptedClientScript`, `ScriptedClientPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (ScriptedClientPorts, required): The default side calls, an intercept and the name used in the error.
- **Failure:** closed. A call with no scripted response left throws. Throws: `Error`.
- **Limits:** For tests and demos only; the markers and the classification answer are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createScriptedClient` | The client. | responses?: array, streamChunks?: array<string>, sideResponses?: array<array> | none |

### Usage note

`createScriptedClient(script, ports)` (`scripted-client.ts`) is a deterministic model client for tests and demos: structured calls are answered by the app's intercept, then by the first side call whose marker the system prompt contains, else by the next scripted response; running out throws.

## parts.scripted_search_fixture

Scripted-client fixtures for a batch of list items: the request message (one item per line), the ordered model script (one web_search call per scripted yield, then the final answer unless the last three yields were dead ends), and a stateful search mock that plays the yields back in the same order (an empty result for a dead end). Generic over the item; the items are the app's data.

- **Import:** `@buildaharness/runtime`: `fixtureRequestMessage`, `fixtureModelScript`, `fixtureSearch`, `DEAD_END_WINDOW`
- **Types:** `SearchFixtureItem`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. An item that needs a final answer and has none throws. Throws: `Error`.
- **Limits:** For tests and demos only.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fixtureRequestMessage` | The request message. | items: array | string |
| `fixtureModelScript` | The ordered model script. | items: array | array |
| `fixtureSearch` | The search mock. | items: array | none |

### Usage note

`fixtureRequestMessage`, `fixtureModelScript`, `fixtureSearch` (`scripted-search-fixture.ts`) build the test doubles for a batch of list items from a table of `{ item, searchYields, finalAnswer }`: the request (one item per line), the ordered model script (one `web_search` call per yield, then the answer unless the last three yields were dead ends) and a stateful search mock that plays the yields back in order. For tests and demos.

## parts.search_panel_state

The state of a search panel as a reducer: the typed query, the hits of the last search (none until one ran), whether a search is running and which hit is expanded. A blank query clears the results instead of searching; a failed search keeps the old results. Generic over the hit type.

- **Import:** `@buildaharness/runtime`: `initialSearchState`, `searchPanelReducer`, `searchQueryToRun`, `canSubmitSearch`
- **Types:** `SearchPanelState`, `SearchPanelAction`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** The search call, the match highlighting and the markup are the surface's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `searchQueryToRun` | The trimmed query to search for, or null when it is blank. | query: string | none |
| `canSubmitSearch` | Whether the submit button is usable: not searching and the query is not blank. | state: object | boolean |
| `searchPanelReducer` | The next state for one action (query, clear, start, done, failed, toggle). |  | none |

### Usage note

```ts
let s = initialSearchState<Hit>()
s = searchPanelReducer(s, { type: 'query', query })     // 'start' | 'done' (hits) | 'failed' | 'clear' | 'toggle' (index)
searchQueryToRun(query); canSubmitSearch(s)             // trimmed query or null; the button's enabled state
```

- **Rule:** a blank query clears the results instead of searching; starting a search collapses the expanded hit; a failed search keeps the old results and stops the spinner; toggling the open hit closes it.
- **Not here:** the search call, the highlighting and the markup. Generic over the hit type.

## parts.section_changes

What a change did to a text, read by comparing the text before and after: sections added, removed, renamed or moved, the sections whose wording changed and what was done to each (written, cleared, rewritten, added to, shortened, reworded), said in a sentence without asking a model. Also the stretch of text that differs and the passage worth lighting after a job (not when it is most of the text).

- **Import:** `@buildaharness/runtime`: `summarizeSectionChange`, `describeSectionChange`, `changedRange`, `litRange`, `NAME_OPEN`, `NAME_CLOSE`
- **Types:** `SectionChange`, `SectionEdit`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: no change is an empty summary.
- **Limits:** The words of the sentences are English and fixed. Headings only, no other structure.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `summarizeSectionChange` | The change between two texts as outline changes and reworded sections. | before: string, after: string | none |
| `describeSectionChange` | The change as a sentence; section names are wrapped in two private marker characters so a screen can style them. |  | string |
| `changedRange` | The stretch of the new text that differs from the old, or nothing when nothing was added or changed. | before: string, after: string | start: number, end: number |
| `litRange` | The changed stretch to light after a job, unless it is more than the given share of the text. | before: string, after: string, maxShare?: number | start: number, end: number |

### Usage note

`summarizeSectionChange(before, after)` compares two texts: sections added, removed, renamed or moved, the added ones that came with text, the reworded ones and what was done to each (`wrote`, `cleared`, `rewrote`, `added to`, `shortened`, `reworded`, from how much of the old wording is left). `describeSectionChange` says it in a sentence, with section names between `NAME_OPEN` and `NAME_CLOSE` so a screen can style them. `changedRange(before, after)` is the stretch of the new text that differs and `litRange(before, after, maxShare = 0.7)` is that stretch unless it is most of the text. Pure.

## parts.self_update

Self-update of a standalone binary over ports. Finds the latest release (the product manifest first, a tag-filtered release list as fallback, ETag-cached), compares versions, downloads, verifies the hash and replaces the binary, and runs the passive check that is throttled by a cache. Every URL must be https and a redirect must not end on http; the binary is checked against the manifest's hash (a different origin), the sidecar file is a cross-check, the file is hashed again from disk before install, no checksum means no install, and a failed run removes the temporary file and leaves the old binary.

- **Import:** `@buildaharness/runtime`: `runUpdate`, `checkForUpdate`, `fetchLatestRelease`, `verifyDownloadHashes`, `parseSidecarHash`, `parseManifest`, `parseGithubReleases`, `assetKeyFromName`, `parseUpdateCache`, `compareVersions`, `assertHttps`, `shouldRunPassiveUpdateCheck`, `updateAvailableNotice`, `DEFAULT_CHECK_INTERVAL_MS`, `UPDATE_REQUEST_TIMEOUT_MS`, `UPDATE_DOWNLOAD_TIMEOUT_MS`
- **Types:** `ReleaseAsset`, `ReleaseInfo`, `UpdateCheckCache`, `ReleaseSource`, `FetchOptions`, `GithubRelease`, `UpdateCheckResult`, `UpdateCacheStore`, `UpdateWording`, `UpdateFiles`, `RunUpdateInput`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: the binary at execPath, replaced after verification; the temporary file next to it, removed on failure; the throttle cache; network: one GET of the manifest (a second of the release list on fallback); one GET of the binary and one of its sidecar hash, in runUpdate
- **Ports it needs:** `files` (UpdateFiles, required): The machine: streamed download with a hash, hash of the file on disk, remove, make a directory, atomic replace with rollback.; `cache` (UpdateCacheStore, required): The throttle cache.; `fetchFn` (fetch, optional): The network.
- **Failure:** reports. runUpdate and checkForUpdate report failure as a result (exit code 1, or nothing) and never throw. fetchLatestRelease, verifyDownloadHashes and assertHttps throw with the reason. Throws: `Error`.
- **Limits:** The URLs, tag and asset naming, wording and data directory are the app's. The signed hash comes from the manifest; this part does not sign anything. Whether the running copy is a standalone binary is the caller's answer.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runUpdate` | The `update [--dry-run]` command: fresh check, compare, download, verify, replace. Returns the exit code (0 up to date, updated or dry run; 1 refused or failed) and reports through `log`. | dryRun?: boolean | number |
| `checkForUpdate` | The passive check: served from the cache inside the interval, otherwise one lookup. Never throws; any failure is nothing. |  | latestVersion: string, latestTag?: string, updateAvailable: boolean |
| `fetchLatestRelease` | The latest release: manifest first, release list as fallback; a 304 to the cached ETag means unchanged. | etag?: string | none |
| `verifyDownloadHashes` | The hash decision: no checksum, a file changed on disk, a mismatch or a sidecar that disagrees each throws; otherwise returns. | asset?: string, sidecar: string, actual: string, onDisk: string |  |
| `compareVersions` | Numeric major.minor.patch order; a prerelease sorts below its release. | a: string, b: string | number |
| `assertHttps` | Throws unless the URL is https (http only with the test override). | url: string, allowInsecureHttp?: boolean |  |
| `shouldRunPassiveUpdateCheck` | Whether the unsolicited check may run: not opted out, a terminal, not a scripted run. | updateCheck?: "enabled" \| "disabled", env: object, stdinIsTty: boolean | boolean |
| `updateAvailableNotice` | One line telling the user to run the update command or the npm command, by how this copy was installed. | latestVersion: string, currentVersion: string, isSea: boolean | string |

### Usage note

```ts
const code = await runUpdate({ manifestUrl, releasesApiUrl, tagPrefix: 'app-v', assetPrefix: 'app-', files: createNodeUpdateFiles(), cache: createFileUpdateCache(dataDir),
  currentVersion, isSea, platformKey: 'linux-x64', platform: 'linux', execPath: process.execPath, log })
const latest = await checkForUpdate({ ...sameSource, cache, currentVersion })   // passive, throttled, never throws
```

- **Rule:** https only (a redirect that ends on http is refused); the hash in the manifest is the trusted one and the sidecar next to the binary is a cross-check; the file is hashed again from disk before it is installed; no checksum means no install.
- **Effects:** one download, then one atomic replace of the binary. A failed run removes the temporary file and leaves the old binary in place.
- **Failure:** `runUpdate` returns 1 and says why; `checkForUpdate` returns nothing. The URLs, tag and asset naming and wording are the app's.

## parts.session_clear_sequence

What a session's turns have read (the tool and target, oldest first, the newest entry not repeated, only the newest ones kept, in memory only) for the check of a later reply, and the order in which a conversation ends: forget what it read, write its digest (the digest conversation closes even when that fails), one last awaited review, reset of the review trigger, deletion of the conversation, then a consolidation of what it left behind that is not awaited and whose failure is swallowed. Each switch is read when its step is reached.

- **Import:** `@buildaharness/runtime`: `createSourcesReadRecord`, `clearSessionSequence`
- **Types:** `ReadSource`, `SourcesReadRecord`, `SessionClearPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** irreversible; stores: the conversation is deleted, through the ports
- **Failure:** reports. An error of a step goes out unchanged (the digest conversation is closed first); the consolidation's failure is swallowed.
- **Limits:** The stores, the digest, the review and the consolidation are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createSourcesReadRecord` | A record of what each session read. | limit?: number | SourcesReadRecord |
| `clearSessionSequence` | End a conversation in the fixed order. |  |  |

### Usage note

`createSourcesReadRecord(limit = 60)` keeps, in memory per session, what the session's turns read (`tool: target`, oldest first, the newest entry not repeated, only the newest `limit` kept) for the check of a later reply; `get`, `note`, `clear`. `clearSessionSequence(ports)` ends a conversation in a fixed order: forget what it read, write its digest (the digest conversation closes even when that fails), a last awaited review, reset of the review trigger, deletion of the conversation, and a consolidation that starts without being awaited and whose failure is swallowed. Each switch is read when its step is reached.

## parts.session_commands

The session-level commands behind /memory and /plan. A selector is read as a 1-based number (or a category name) and the store is called with a 0-based index; each outcome has its sentence (usage, not found, restored, dismissed). Confirm and reject take a number or a category; forget and archive-forget take a number. A plan sketch is spend-checked before its model call and its usage is recorded, but it classifies, stages and executes nothing. The plan graph view reads the goal graph when it has threads, else the plan, else nothing, and never throws.

- **Import:** `@buildaharness/runtime`: `parseListIndex`, `asCategory`, `confirmPendingFact`, `rejectPendingFact`, `forgetListedFact`, `forgetArchivedFact`, `acceptMemoryProposal`, `dismissMemoryProposal`, `restoreArchivedMemory`, `undoMemoryChange`, `sketchWithSpend`, `readPlanGraph`
- **Types:** `PendingOutcome`, `MessageOutcome`, `PendingFactPorts`, `MemoryChangePorts`, `SketchPorts`, `PlanGraphPorts`
- **Model calls:** 0 (the sketch call is the app's port). **Approval:** none. **Effects:** reversible; stores: the memory stores and spend record, through the ports
- **Failure:** reports. An error of a port goes out unchanged, except `readPlanGraph`, which gives null.
- **Limits:** The stores and the model call are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `confirmPendingFact` | Confirm pending facts by number or category. | selector: string |  |
| `sketchWithSpend` | A spend-checked plan sketch. | sessionId: string, request: string |  |

### Usage note

The selectors and sentences of `/memory` and `/plan`: `parseListIndex` (1-based), `asCategory`, `confirmPendingFact`, `rejectPendingFact`, `forgetListedFact`, `forgetArchivedFact`, `acceptMemoryProposal`, `dismissMemoryProposal`, `restoreArchivedMemory`, `undoMemoryChange`, `sketchWithSpend` (a plan sketch is spend-checked before the call and its usage recorded) and `readPlanGraph` (the goal graph when it has threads, else the plan, null on failure). The stores are ports; the facts are a type parameter.

## parts.session_formatters

Session text for a chat surface: the status block, the memory views (facts with their chips, pending confirmation grouped by category, history, archive, status and its doctor checks, what was put in the prompt), search results, goal threads, the undo listing, a transcript as markdown, export file names and the cost summary.

- **Import:** `@buildaharness/runtime`: `formatStatus`, `formatMemorySummary`, `formatMemoryPendingOutcome`, `formatMemoryHistory`, `formatMemoryArchive`, `formatMemoryInjection`, `formatMemoryStatus`, `memoryStatusChecks`, `formatMemoryExport`, `formatTranscriptSearchResults`, `formatNextSteps`, `formatGoalGraphState`, `formatUndoLogListing`, `formatTranscriptMarkdown`, `defaultExportFilename`, `defaultMemoryExportFilename`, `formatCostSummary`
- **Types:** `StatusInfo`, `CostSummaryInfo`, `FactView`, `PendingFactView`, `MemorySummaryView`, `MemoryStatusView`, `SearchHitView`, `UndoLogEntryView`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** Reading the state and writing files are the surface's. The configuration listing and the provenance comment are the app's wording and are passed in.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `formatMemorySummary` | The /memory view: facts known, reminders, pending confirmation, strategy weights, learned decompositions and recovery sequences. |  | string |
| `formatMemoryStatus` | The memory status block: writes on or off, mode, store size against the budget, pending, history, last consolidation. |  | string |
| `formatTranscriptSearchResults` | One line per hit (short session id, time, role, snippet) or an explicit no-results line. | query: string | string |
| `formatCostSummary` | Last turn and session tokens with the cost and the note that fits the backend; "No usage yet" when there is none. |  | string |
| `formatTranscriptMarkdown` | A transcript as markdown, oldest first, with the AI provenance comment first; empty stays empty. | provenanceComment: string | string |

### Usage note

```ts
formatMemorySummary(summary)            // facts, reminders, pending confirmation, strategy weights
formatMemoryStatus(status); memoryStatusChecks(status)
formatSearchResults(hits, query); formatGoalGraphState(view); formatUndoLogListing(entries)
formatStatus({ configListing, transcriptLength, planActive, undoLogEntries, spendCapLine })
formatCostSummary({ lastTurn, session, backend, spendCapLine }); formatTranscriptMarkdown(transcript, provenanceComment)
```

- **Rule:** each formatter reads only the fields of its structural type (`FactView`, `PendingFactView`, `MemoryStatusView`, `UndoLogEntryView`, ...), so the app's own records go in as they are. An empty list is an explicit line, never a blank. The doctor report is `formatDoctorReport` of the doctor part.
- **Not here:** reading state, writing files, the wording of the app's configuration listing (passed as `configListing`) and its provenance comment.

## parts.session_handlers

The session-state port and the commands that read it, as view data. A surface keeps one record of what the last turn left behind (trace, sources, answer claim, plan status, a plan waiting for approval, usage, tool steps, why there is no trace); recording a finished turn, starting one, clearing, staging and deciding a plan, and the commands /why, /layers, /sources, /steps, /plan (show, sketch, graph, approve, trust, edit, decline), /clear, /undo, /undo-action, /checkpoint, /status, /export, /cost, /memory, /search, /goals and /doctor are decided here. A handler returns the text to show or a typed request (write this file, ask this question, open the pane); the surface keeps reading a line, asking, writing files and drawing.

- **Import:** `@buildaharness/runtime`: `createSessionState`, `beginTurn`, `noteNoTrace`, `recordTurnResult`, `resetForNewSession`, `explainInputOf`, `explainBlock`, `planBlock`, `planApprovalBlock`, `parsePlanEdits`, `PLAN_EDIT_QUESTIONS`, `planDecisionForKey`, `routePlanCommand`, `planSketchRequest`, `planSketchReply`, `resolvePlanCommand`, `beginPlanDecision`, `stagePlanApproval`, `planGraphMissingText`, `planGraphUnavailableText`, `planGraphStaticView`, `narrowPlanNodes`, `runCheckpointCommand`, `runStatusCommand`, `exportPath`, `planTranscriptExport`, `planMemoryExport`, `exportFailedText`, `runUndoCommand`, `runUndoActionCommand`, `runCostCommand`, `runMemoryShow`, `runSearchCommand`, `runGoalsCommand`, `runDoctorCommand`, `initialClarification`, `stepClarification`, `withFreeText`, `withNote`, `approvalChoices`, `approvalOutcome`, `turnFooter`, `streamedTurnTail`, `plainTurnText`
- **Types:** `SessionToolStepLike`, `PendingPlanApproval`, `SessionState`, `TurnResultLike`, `ExplainInput`, `PlanSnapshotLike`, `ChoiceOption`, `PlanDecisionKey`, `PlanEditsPayload`, `PlanRoute`, `PlanCommandOutcome`, `PlanGraphNodeLike`, `PlanRenderLike`, `CheckpointPorts`, `StatusPorts`, `FileExportRequest`, `UndoPorts`, `UndoActionPorts`, `UndoActionOutcome`, `CostPorts`, `MemoryShowPorts`, `ClarificationQuestionLike`, `ClarificationState`, `ClarificationStep`, `TurnHintsLike`, `TurnFooter`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (CheckpointPorts, required): The reads and writes each command needs, as small functions over the assistant.
- **Failure:** reports. A refusal (nothing to undo, no plan awaiting approval, usage) is returned text. A port that throws throws; the surface reports it.
- **Limits:** It decides and words; the surface reads the line, asks questions, writes the export file, opens the plan pane and prints. The trace, source, plan and usage types, the explainers and the formatters over them are the app's and are passed in.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createSessionState` | A fresh, empty session record. |  | SessionState |
| `recordTurnResult` | Records a reply turn: trace (none for a fast-path turn, with its reason), answer claim, sources, plan status (a fast-path turn keeps the last plan unless it reports one) and priced usage. A resolved staged action keeps the caller's reason and the last plan. | pendingActionId?: string, fastPathReason: string |  |
| `resetForNewSession` | /clear and /new: forget the display state of the old conversation. |  |  |
| `explainInputOf` | What the last turn left behind, in the shape the explainers take. |  | none |
| `planApprovalBlock` | A plan staged for approval as one block: template, success criteria, why, each task with its risk, review notes. | marker: string | string |
| `parsePlanEdits` | The "approve with edits" payload from two typed answers; unknown task ids are dropped with a note. | cancelRaw: string, editRaw: string | none |
| `routePlanCommand` | Which `/plan` words mean graph, sketch, a decision or the plain view. | args: array<string>, graphEnabled: boolean | none |
| `resolvePlanCommand` | The decision a `/plan approve\|trust\|edit\|decline` makes about the plan waiting, or the reason there is none. | sub: "approve" \| "trust" \| "edit" \| "decline" | none |
| `planGraphStaticView` | The lines of a plain plan graph, the dependency list when it is too wide, or the checklist when it cannot be drawn. | cols: number | blocks: array<string>, checklist: boolean |
| `runCheckpointCommand` | `/checkpoint` and `/checkpoint clear`. | args: array<string> | string |
| `runStatusCommand` | `/status`: the settings listing plus transcript length, plan state, undo log and spend cap. |  | string |
| `planTranscriptExport` | `/export`: nothing to write for an empty transcript, else the file to write and the confirmation. | count: number, path: string | none |
| `runUndoCommand` | `/undo`: remove the last exchange, naming a reminder it cannot take back. |  | string |
| `runUndoActionCommand` | `/undo-action [id]`: the listing, an error, or a staged revert for the surface to confirm. | args: array<string> | none |
| `runCostCommand` | `/cost`: the last turn and the persisted session spend. |  | string |
| `runMemoryShow` | `/memory`: status, summary and the stored digests line. |  | string |
| `runSearchCommand` | `/search <query>`: ranked search, or the usage line for an empty query. | args: array<string> | string |
| `runGoalsCommand` | `/goals`: the goal threads of the session. |  | string |
| `runDoctorCommand` | `/doctor`: run the surface's checks and show the report. |  | string |
| `initialClarification` | The start of the typed clarification loop: an empty draft per question, the first question shown. |  | none |
| `stepClarification` | Reads one typed token (s submit, b back, n next, o other, e<n> note on a picked option, t<n> or <n> pick) and says what to do: print a line, send the answers, or ask for free text or a note. | token: string | none |
| `withFreeText` | The typed free-text answer folded into the current question (replacing any pick), or a line to print when it is blank. | text: string | none |
| `withNote` | The typed note folded into the current question's draft. | note: string | none |
| `approvalChoices` | The approval options offered: the "don't ask again" choice only when the request has a scope to remember. | hasScope: boolean | none |
| `approvalOutcome` | What a chosen approval key means: whether to go ahead and whether to remember the scope (remembering needs a scope). | key: string, hasScope: boolean | confirmed: boolean, remember: boolean |
| `turnFooter` | The pieces that follow a reply: risk suffix, sources and plan hints, the notices as their own paragraphs and the next steps. | riskLevel?: string | none |
| `streamedTurnTail` | The text after a reply that was already printed as it streamed. |  | string |
| `plainTurnText` | The whole turn text when nothing streamed. | reply?: string | string |

### Usage note

The session state of a command-line chat (last trace, sources, answer claim, plan status, pending plan approval, usage, tool steps) and the handlers that change or read it: plan routing, the `/why` family, checkpoint, status, export, undo, undo-action, cost, memory, search, goals and doctor. The handlers return text or a typed request; the surface keeps readline, process and rendering. Trace, source, plan and usage types and the explainers are passed in as type parameters and ports.

###### Clarification prompts, approval answers and the end of a turn

```ts
let st = initialClarification(questions)
const step = stepClarification(questions, st, token)   // 'say' (print text, take step.state) | 'submit' (answers) | 'ask_other' | 'ask_note'
withFreeText(questions, step.state, typed); withNote(questions, step.state, typed)
approvalChoices(options, hasScope); approvalOutcome(key, hasScope)   // { confirmed, remember }
turnFooter(hints, riskLevel, formatNextSteps); streamedTurnTail(footer); plainTurnText(footer, reply)
```

- **Rule:** the answers can be sent only when every question has one; `o` is refused on a question that takes no free text; a note goes only on a picked option; "don't ask again" needs a scope, and without one it does not confirm.
- **Not here:** reading the line, printing, the prompt wording of the approval selector.

## parts.session_spend_limit

A per-session limit on cost and turns, checked before a turn starts.

- **Import:** `@buildaharness/runtime`: `checkSpendCap`, `addTurnToSpend`, `EMPTY_SPEND_STATE`
- **Types:** `SpendState`, `SpendCapConfig`, `SpendCapCheck`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A refusal is a result with its reason. A turn in flight is never interrupted.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `checkSpendCap` | May a turn start? | state: object, config: object, hints?: object | allowed: boolean, reason?: string |
| `addTurnToSpend` | The ledger after one more turn. | state: object, usage?: object, pricing: object | cumulativeCostUsd?: number, cumulativeCalls?: number, cumulativeInputTokens?: number, cumulativeOutputTokens?: number |

## parts.session_store

The bookkeeping of a conversation besides its model calls, kept in the memory store under keys by session id (Aielia's layout): the transcript (every message also gets its search entry; a steering note the person sent mid-turn is held and written just before the next assistant message; a message the app names, such as an automatic retry nudge, is not stored; a refused request is written as a settled pair), a fold before a turn (the older messages are told to a flush first; a failing flush never blocks), the rules the person set for the rest of the session (record, lift by position, apply the classifier's judgement), notices already shown (once per session, kept across a restart; a content-free generic notice is held back once any was shown), the session spend against a ceiling (always recorded, serialised so two writers do not drop each other's cost, checked only when a ceiling is set), plan drafting as the exclusive mode of a session or thread, the last-exchange undo, and the leftovers of a run that died (the checkpoint, how many resumes failed, whether any session is still worth resuming). Ending a conversation is two halves around the app's own records.

- **Import:** `@buildaharness/runtime`: `SessionStore`, `createSessionStore`, `planModeKey`, `standingConstraintsKey`, `notifiedNoticesKey`, `spendKey`, `indexMessage`
- **Types:** `PlanModeState`, `CheckpointLookup`, `SessionStoreOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: `transcript:<session>`, `transcript-msg:<session>:<n>`, `standing-constraints:<session>`, `notified-contradictions:<session>`, `spend:<session>`, `plan-mode:<session>`, `resume-attempts:<session>`, through the store
- **Ports it needs:** `memory` (MemoryAdapter, required): Where all of it is kept.
- **Failure:** reports. An index write that fails goes to the app's hook and is swallowed; a flush that throws never blocks a fold; a store that fails to read or write throws as the store does.
- **Limits:** The key layout is fixed (the app's stored data uses it). What a stored assistant message looks like, which messages are not stored, how a transcript is folded, the wording of a reached ceiling, and the app's own per-session records (facts, plans, goal tree, staged files, undo log) are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createSessionStore` | The store of one app's sessions, built over the memory store with the app's hooks; its methods append a message (appendMessage), read and fold the transcript (loadAndFoldTranscript), record and lift standing rules, show a notice once (firstUnseenNotice), record and check spend (recordSpend, checkSpendForTurn), enter and exit plan mode, undo the last exchange and report or clear a left-behind checkpoint (getCheckpointStatus, clearCheckpoint). |  | SessionStore |
| `planModeKey` | The key of the plan-mode record of a session or a thread. | sessionId: string, threadId?: string | string |

### Usage note

```ts
const store = createSessionStore(memory, { model: () => model, spend: { config: cap, check: checkSpendCap },
  skipUserMessage: isNudge, assistantText: (text, record) => text + suffix(record), fold, aboutToFold, onError, checkpoints })
await store.appendMessage(sessionId, `transcript:${sessionId}`, { role: 'assistant', content, actionRecord })   // transcript + index entry
const turn = await store.loadAndFoldTranscript(sessionId, summarize, flush)    // read, fold, write back only when something was folded
await store.recordStandingConstraints(sessionId, ['No tabs']); await store.liftStandingConstraints(sessionId, [1])
const notice = await store.firstUnseenNotice(sessionId, [text], genericText)   // shown once per session, kept across restarts
await store.recordSpend(sessionId, usage); await store.checkSpendForTurn(sessionId)
await store.enterPlanMode(sessionId, threadId?); await store.getPlanModeState(sessionId, threadId?)
await store.clearTranscript(sessionId) /* the app deletes its own records */; await store.clearBookkeeping(sessionId)
```

- **Keys (Aielia's layout):** `transcript:<s>`, `transcript-msg:<s>:<n>`, `standing-constraints:<s>`, `notified-contradictions:<s>`, `spend:<s>`, `plan-mode:<s>[:<thread>]`, `resume-attempts:<s>`; checkpoints are read through the `CheckpointLookup` the app gives (run id `turn:<s>`).
- **Transcript:** a held steering note (`recordAbsorbedSteering`) is written as its own user message just before the next assistant message; a user message `skipUserMessage` names is not stored; `recordDeclined` writes the user message and a `(Declined - ...)` reply together; `undoLastTurn` drops the last exchange (the user message(s) and reply, or the trailing user message(s) of a paused turn).
- **Spend:** serialised so two writers do not drop each other's cost; always recorded, checked only when a ceiling is set. The wording of a reached ceiling is the `check` the app gives.
- **Left-behind runs:** `getCheckpointStatus`, `clearCheckpoint`, `anySessionResumable` (a checkpoint that failed fewer than `RESUME_ATTEMPT_CAP` = 2 resumes; the app sweeps its stale staged files only when none is).
- **Not here:** what an assistant message looks like once stored (the system's action record), which messages are not stored, how a transcript is folded, the wording of a ceiling, the app's own per-session records (facts, plans, goal tree, staged files, undo log). Support in the four frameworks: missing.

## parts.setting_rules

The cross-field rules of a settings table as data, and the reader of a mode word with a warning: a rule says when these settings have these values these checks apply, a check says which settings must be set (optionally only when a setting has a value) and the message to give, with the value of a named setting put in; checks run in order and the first message wins. A raw value that is not one of a mode's words is reported by name before the app's own resolved word is used.

- **Import:** `@buildaharness/runtime`: `settingRulesFromData`, `warnedChoice`
- **Types:** `SettingMatch`, `SettingCheckData`, `SettingRuleData`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A rule never throws: it gives the message or nothing.
- **Limits:** Which settings exist, their types and the messages are the design's; a rule can test equality, membership and set-ness, not arithmetic.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `settingRulesFromData` | The rule functions of a design's config.rules, in the data order; each gives a message or nothing. | rows: array | array |
| `warnedChoice` | A reader of a mode word: the app's resolve gives the word, and a raw value outside the choices is warned about by variable name first. | choices: array<string> | none |

### Usage note

`settingRulesFromData(rows)` (`setting-rules.ts`) turns a design's `config.rules` into `SettingsRule` functions, in the data's order. A row is `{ when, checks }`: `when` says which settings must have which values for the rule to apply (`true` is a set setting, an array is any of those values, anything else is that exact value); each check is `{ if?, missing, message }`: when `if` holds (always when absent) and any setting in `missing` is not set, the message is the answer (`{key}` is replaced by that setting's value). The first message over all rules and checks wins, so the order of the data is the order problems are reported. `warnedChoice(choices, resolve)` is the reader of a mode word: `resolve` (the app's own function) gives the word, and a raw value that is not one of `choices` is warned about first, naming the variable, so a typo never silently becomes another mode. Pass the result to `settingsEnvView(table, rules)` or `defineSettings`.

## parts.setting_table_rows

A design's settings and layers as typed tables: each setting from the data (type, default, choices, the variable on each surface, secret, help, read-only message) joined with the app's hook functions, which must agree with the hooks the data declares; each layer row as a typed layer setting; and the on/off flag surface of each layer an advisor may name (floor layers and flagless layers skipped).

- **Import:** `@buildaharness/runtime`: `settingDefFromData`, `settingTableFromData`, `layerSettingsFromRows`, `advisorLayerSurfaces`
- **Types:** `SettingData`, `LayerGroup`, `LayerSetting`, `LayerRowData`, `LayerSurface`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. Data and hooks that disagree throw when the table is built. Throws: `Error`.
- **Limits:** The data and the hook functions are the app's; this joins them.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `settingTableFromData` | The typed table, in the data order. | data: any | none |
| `layerSettingsFromRows` | The typed layer settings. | rows: array | array |
| `advisorLayerSurfaces` | The flag surfaces of the layers an advisor may name. | layers: array | array |

### Usage note

`settingDefFromData(key, data, hooks)` and `settingTableFromData(data, hooks)` (`setting-table-rows.ts`) turn a design's `settings` section into the typed `SettingDef` table: the data's fields (type, default, choices, the variable on each surface, secret, help, read-only message), then the app's hook functions (`fromEnv`, `format`) and a help text a hook carries. A hook the data declares and the code lacks, or the reverse, throws. `layerSettingsFromRows(rows)` turns `config.layers.rows` into typed `LayerSetting`s (optional fields only when present). `advisorLayerSurfaces(layers, { isId, safetyRelevant, feedsCorrection })` derives the on/off flag surface of each layer an advisor may name; floor layers, flagless layers and other ids are skipped.

## parts.settings_env_view

The views of an app's one settings table that its surfaces need: which keys are secret, which variable pins each key on the command line and in a build, the environment of one surface read into config overrides (only for variables that are set, so an absent one never shadows a saved value), the keys with a fixed set of words, the plain-words help and the check for a bad positive number. A new setting is one entry in the table.

- **Import:** `@buildaharness/runtime`: `settingsEnvView`, `sharedSurface`
- **Types:** `EnvSurface`, `EnvKeySpec`, `SettingsEnvView`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws on its own; a bad environment value becomes a warning and the key is left unset.
- **Limits:** The table, the wording of its help and what each setting does are the app's. It reads no environment itself: the caller passes it in. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `settingsEnvView` | Define the settings of a table (with rules) and derive every view from it. |  | SettingsEnvView |
| `settingsEnvView` | The overrides one surface's environment gives; warnings go to the sink. | env: object, surface: "cli" \| "vite" |  |
| `settingsEnvView` | The variable that can pin each key on a surface. | surface: "cli" \| "vite" |  |
| `settingsEnvView` | The positive-number settings that hold something else. | config: object, surface?: "cli" \| "vite", keys?: array<string> | array |

### Usage note

`settingsEnvView(table, rules)` defines the settings (`defineSettings`) and derives what surfaces need from the one table.

- `secretKeys`, `envKeys` (per key the CLI variable, the build variable and whether the build one is display-only), `envVarFor(surface)`, `enumChoices` (keys with a fixed set of words and no wording of their own for a bad value) and `keyHelp`.
- `envOverridesFrom(env, surface, warn)`: only a variable that is set. The CLI counts an empty value as set; a build defines every variable, empty when unset, so there empty means unset. Warnings go to `warn` (default the console).
- `findInvalidNumeric(config, surface, keys)`: the positive-number settings holding NaN or text, which would silently switch a ceiling off.

## parts.settings_form

The state of a settings form as a reducer (the edited copy, the message above Save, whether a save is running, the folder just picked), how a number field reads its text, the Save button label, the sequencing of a Save click (prepare the patch, show the message or send it while saving), and the layer groups as rows (on, pinned, needs, cost, what else a layer controls).

- **Import:** `@buildaharness/runtime`: `initialSettingsForm`, `settingsFormReducer`, `positiveNumberOrUndefined`, `positiveIntegerOrUndefined`, `saveButtonLabel`, `sessionMessagesLine`, `timeoutView`, `submitSettingsForm`, `layerGroupViews`
- **Types:** `SettingsFormState`, `SettingsFormAction`, `LayerRowView`, `LayerGroupView`, `LayerLike`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input; the validation rule is the app's and its failure is shown as the message.
- **Limits:** The fields, the validation rule and the screen are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `positiveNumberOrUndefined` | A number field's text as a setting: a positive number, or nothing (no limit). | text: string | none |
| `positiveIntegerOrUndefined` | A whole-number field's text as a setting: a positive whole number, or nothing. | text: string | none |
| `saveButtonLabel` | The Save button label: Saving…, Save after reply or Save. | saving: boolean, busy: boolean | string |
| `sessionMessagesLine` | The diagnostics line with the number of messages this session. | count: number | string |

### Usage note

`settingsFormReducer` holds the edited copy, the message above Save, the saving flag and the folder picked; `submitSettingsForm` is a Save click (prepare the patch, show the message or send it while saving); `layerGroupViews` turns the layer list into rows; `positiveNumberOrUndefined` and `positiveIntegerOrUndefined` read number fields.

## parts.settings_save

A Save click on a chat screen over ports: while a turn runs the patch waits, merged with earlier ones; otherwise it is stored, read back, resolved against what the build pins, shown, checked for a saved limit that cannot be used (shown as a problem, no assistant), and the assistant is rebuilt on it. And what the screen does when the desktop host allows less than the settings ask for: the shell setting is switched off so it is not asked again.

- **Import:** `@buildaharness/runtime`: `saveChatSettings`, `applyHostAnswer`
- **Types:** `SettingsStoreLike`, `SaveSettingsPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the settings store and whatever the ports write
- **Failure:** never. A failing store or build rejects the call and the screen decides how to show it; a queued patch is never lost.
- **Limits:** The store, the resolution of the settings, the assistant builder and the screen are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

`saveChatSettings(ports, patch)` is a Save click after the form has prepared its patch: while a turn runs the patch is merged into the queued one and applied the moment the turn ends; otherwise it is stored, read back, resolved, shown, checked for an unusable limit, and the assistant is rebuilt on it. `applyHostAnswer` shows what the desktop host allows and turns a declined shell request off in the settings.

## parts.settings_store

Small saved values by key; the in-memory store.

- **Import:** `@buildaharness/runtime`: `createMemorySettingsStore`
- **Types:** `SettingsStore`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Limits:** In memory only: a persistent store is the app's to supply (on Node, parts.file_settings_store), so totals kept in this one reset on restart.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createMemorySettingsStore` | A store that lives as long as the object. |  | SettingsStore |

### Usage note

`SettingsStore` is `getSetting(key)` / `setSetting(key, value)`, async. A key never written reads as undefined; what was written is read back as the caller stored it, so validate on read. `createMemorySettingsStore()` is the in-memory one, for tests and values rebuilt on the next start. Removing a key is not part of it. A file-backed one for Node is `fileSettingsStore(path)` in `@buildaharness/app-node`.

## parts.settings_table

An app's settings as one table: precedence, environment variables, parsing, checks and a listing with secrets masked.

- **Import:** `@buildaharness/runtime`: `defineSettings`, `SettingError`, `formatChoices`, `parseSettingList`
- **Types:** `Settings`, `SettingDef`, `SettingType`, `SettingSurface`, `SettingEnvContext`, `SettingsRule`, `ConfigStore`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. parse and validate throw SettingError. A bad environment value is ignored with a warning; an unclear boolean is off. Throws: `SettingError`.
- **Limits:** A table may hold functions (fromEnv, format) and rules, which data cannot. No I/O: storage is a ConfigStore the app calls.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `defineSettings` | The settings of a table. | table: object | Settings |
| `defineSettings` | Read environment variables. | env: object, surface: "cli" \| "build" | values?: object, warnings?: array<string> |
| `defineSettings` | override > persisted > default. | persisted?: object, overrides?: object | config?: object, overridden?: any |
| `defineSettings` | A typed-in value. | key: string, raw: string | none |
| `defineSettings` | Positive settings that are not. | config: object, surface?: string, keys?: array<string> | array |
| `defineSettings` | Check a patched configuration. | patch: object, existing: object |  |
| `defineSettings` | List with secrets masked. | config: object, overridden: any | string |

### Usage note

```ts
const settings = defineSettings<Config>(
  { model: { type: 'string', env: 'APP_MODEL' }, limit: { type: 'positive', env: 'APP_LIMIT' }, token: { type: 'string', secret: true } },
  [(c) => (c.limit && !c.token ? 'limit needs a token' : undefined)],
)
const { values, warnings } = settings.fromEnv(process.env, 'cli')   // 'build' reads `buildEnv`
const { config, overridden } = settings.resolve(await store.load(), values)
```

- **Outputs:** `keys`, `fromEnv`, `resolve`, `parse`, `invalid`, `validate`, `format` (secrets masked). `store` is a `ConfigStore<C>`; the Node one is `jsonConfigStore` in `@buildaharness/app-node`.
- **Effects:** none. The caller prints the warnings and passes the environment in.
- **Failure:** `parse` and `validate` throw `SettingError`; an unclear environment boolean is off; `invalid` lists `positive` settings that are not positive numbers, which a caller should refuse to run with.
- **`AppIdentity`** is the app's name as data (id, name, version, environment prefix, earlier data folder and storage names).

## parts.settings_view

The settings screen's view model: the connection options and how they read, whether a field is pinned by the environment, the patch a save sends (only what changed), a layer choice stored only when it differs from the default, the usage table, the health rows and the on/off state of a group of layers.

- **Import:** `@buildaharness/runtime`: `prepareSettingsSave`, `LLM_BACKEND_LABEL`, `LLM_MODEL_PLACEHOLDER`, `DIRECT_API_BACKENDS`, `DEFAULT_SHELL_TIMEOUT_MS`, `isSettingPinned`, `settingsPatch`, `withLayerChoice`, `layerIsOn`, `layerGroupState`, `usageTableView`, `healthRowsView`
- **Types:** `LlmBackendId`, `UsageTableView`, `UsageTableRow`, `HealthRowView`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** The form, the inputs and the validation rules of the app's configuration are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `settingsPatch` | Only the keys of the form that differ from the saved configuration. |  | none |
| `prepareSettingsSave` | What a Save click does: the patch of changed keys, then the app's own validation; the patch to send or the message to show. | fallbackMessage: string | none |
| `withLayerChoice` | The layer choices with one change applied; a choice equal to the default is removed. | id: string, on: boolean, defaultOn: boolean | none |
| `usageTableView` | The usage rows (last turn, this session) with tokens and cost, a footnote that fits the backend, or the empty-state text. | backend: string | none |

### Usage note

```ts
settingsPatch(form, config, CONFIG_KEYS)               // only what changed
withLayerChoice(layers, 'reviewer', true, defaultOn)    // stored only when it differs from the default
usageTableView(lastTurn, session, backend); healthRowsView(checks); layerGroupState(layers, choices, pins, unmetCount)
prepareSettingsSave(form, config, CONFIG_KEYS, ['enableWeb'], (patch, touched) => messageOrNull, 'Invalid settings.')  // { ok, patch } | { ok: false, error }
```

- **Rule:** a field the environment pins cannot be changed by a save; a layer left at its default is not stored, so a later change of the default still applies; the usage wording matches `/cost`.
- **Not here:** the form, the inputs and the validation rules of the app's configuration.

## parts.shell_command

Runs an already approved shell command with a reduced environment, a time limit and limited network.

- **Import:** `@buildaharness/app-node`: `runShellCommand`
- **Types:** `ShellCommandOptions`
- **Model calls:** 0. **Approval:** caller. **Effects:** irreversible; stores: whatever the command changes; network: allowlisted hosts through the proxy; raw sockets are not stopped
- **Failure:** reports. A non-zero exit and a timeout are results; a spawn failure throws. Statuses: `timedOut`, `exitCode`. Throws: `Error`.
- **Outside text:** [{"field":"output","wrapped":false}]
- **Limits:** It asks no one and checks no path. Not a sandbox.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runShellCommand` | Run one command. | command: string, cwd: string, timeoutMs?: number, maxOutputBytes?: number, networkAllowlist?: array<string>, env?: array<string> | output?: string, exitCode?: number, timedOut?: boolean |

## parts.shell_output_reply

A command's output as the reply and the transcript carry it: the output is injection-checked as untrusted external content; a request-looking command under a deny-all network allowlist gets the containment note; the boundary tags go into the saved transcript only; and, unless a paused tool loop continues, one synthesis call answers from the output, falling back to the raw output when it fails, is blank or leaks a tool call. Also the conversation history that call sees (the message being answered dropped, the last 20 turns).

- **Import:** `@buildaharness/runtime`: `explainShellOutput`, `recentTranscriptHistory`, `SYNTHESIS_HISTORY_MESSAGES`
- **Types:** `ShellReplyPorts`, `ShellReplyContext`
- **Model calls:** 0-2. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (ShellReplyPorts, required): The app's injection check, history, model call and system prompt.
- **Failure:** reports. A failed synthesis call falls back to the raw output; the injection check's own failure is the port's.
- **Limits:** The synthesis wording of the user turn is fixed; the system prompt is the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `explainShellOutput` | The reply, the transcript text and the raw result for an applied command. | applied: any, ctx: any | reply: string, transcriptContent: string, rawResult: string |
| `recentTranscriptHistory` | The earlier conversation for the synthesis call. | userMessage: string, limit?: number | array |

### Usage note

`explainShellOutput(ports, applied, ctx)` turns a command's output into the reply and the transcript text: the output is injection-checked (untrusted external content), a request-looking command under a deny-all allowlist gets the containment note, the boundary tags go into the saved transcript only, and unless a paused tool loop continues one synthesis call answers from the output, falling back to the raw output when it fails, is blank or leaks a tool call. `recentTranscriptHistory(transcript, userMessage, limit = 20)` is the history for that call. The check, the call and the system prompt are the app's ports.

## parts.source_intake

Bringing a source's text in: deciding whether a source can be read, reading its address, making the text readable and cutting it, and saying why when it cannot; then applying the text: the first text becomes the passage, the same text keeps it current, a different text is held aside (the stored passage and every check stay) while the caller judges what it touches, and the writer can accept the held text.

- **Import:** `@buildaharness/runtime`: `fetchSourceText`, `receiveSourceText`, `acceptHeldText`
- **Types:** `HeldSource`, `FetchSourceOptions`, `FetchedSource`, `ReceiveSourcePorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `options` (FetchSourceOptions, required): The page reader (fetchWeb) and the rest of the options.
- **Failure:** reports. A source that cannot be read is reported with a reason and a status; nothing throws. Statuses: `reason`.
- **Limits:** Which sources are readable, the wording, and the judgement of what a changed text touches (a model call) are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fetchSourceText` | The text read, or the reason it could not be (not readable, no reader, unreachable). | maxChars: number | none |
| `receiveSourceText` | read, unchanged or changed (with the impacts the judgement returned). | text: string | none |
| `acceptHeldText` | The source with the held text as its passage, or a refusal when none is waiting. | now: string | none |

### Usage note

Bringing a source's text in. `fetchSourceText` decides whether a source can be read, reads its address, makes the text readable and cuts it, and says why when it cannot (and whether the source is to be marked unreachable). `receiveSourceText` applies the text: the first becomes the passage, the same keeps it current, a different one is held aside while the caller's judgement says what it touches; `acceptHeldText` takes the held text. Generic over the app's source type; the wording and the judgement are the app's.

## parts.source_passages

Stored source passages: a passage as read with its address, date and a change fingerprint (white space does not count), the lines of a file a source keeps, a repository file link, reading a source again (current, changed, unreachable) without moving a stored passage until accepted, and the sources as text for a model with every outside passage wrapped as untrusted.

- **Import:** `@buildaharness/runtime`: `fingerprintPassage`, `parseLineRange`, `sliceLines`, `excerptFor`, `parseRepoFileLink`, `withPassage`, `recheckPassage`, `acceptNewPassage`, `renderSources`, `documentFormatForFile`, `sourceKindForFile`, `DEFAULT_SOURCES_BUDGET_CHARS`
- **Types:** `LineRange`, `PassageSource`, `Freshness`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a range or link that does not read is a result of nothing.
- **Limits:** The app fetches pages and files and stores the sources; this part only holds the rules. The fingerprint algorithm is part of the stored data and does not change.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `fingerprintPassage` | A short stable hash of a passage that detects change; runs of white space are equal. | passage: string | string |
| `parseLineRange` | A line range from typed text like "40-60", "L40-L60" or "lines 40 to 60"; the numbers only. | text: string | from: number, to: number |
| `sliceLines` | Only the given lines (1-based, inclusive) of a text. | text: string, range: object | string |
| `parseRepoFileLink` | A GitHub file link as the raw address, the path and the line range of an #L fragment, or nothing. | address: string | rawUrl: string, path: string, lines?: object |
| `withPassage` | The source with a newly read text stored (cut to the lines it keeps), fingerprinted and current. | text: string, now: string | none |
| `recheckPassage` | The result of reading again: same fingerprint is current, different is changed (the stored passage stays), unreadable is unreachable. | now: string | none |
| `acceptNewPassage` | The person accepts the newly read text: it replaces the stored passage and the fingerprint. | passage: string, now: string | none |
| `renderSources` | The sources as text for a model, each cut to its share of a budget, every passage wrapped as untrusted except the kinds that are the person's own words; empty when none has text. | budget?: number | string |

### Usage note

`fingerprintPassage` (white space does not count; the algorithm is part of stored data and must not change), `parseLineRange`, `sliceLines`, `excerptFor`, `parseRepoFileLink` (github.com blob links and raw.githubusercontent.com, with an `#L10-L20` fragment), `documentFormatForFile`, `sourceKindForFile`. `withPassage(source, text, now)` stores a newly read text (cut to the lines the source keeps) as current; `recheckPassage(source, result, now)` marks it current, changed (the stored passage stays) or unreachable; `acceptNewPassage` replaces the stored passage. `renderSources(sources, budget, ownKinds)` is the text for a model: each source cut to its share of the budget, every passage wrapped as untrusted except the `ownKinds` (default `say_so`), an address defanged. The app fetches and stores.

## parts.source_upkeep

Looking after a text's sources over ports: opening a page or a file as a new text, keeping only some lines of a source (a dropped file can be narrowed, not widened), reading the web sources again (at most 30, one after another) or the files of a folder, and looking for pages that might back a claim (a web search on the claim's own words, pages already stored left out).

- **Import:** `@buildaharness/runtime`: `importPageAsText`, `importFileAsText`, `keepSourceLines`, `recheckSources`, `recheckFolderSources`, `findCandidates`
- **Types:** `ImportWords`, `ImportPagePorts`, `ImportFilePorts`, `ImportResult`, `LinesWords`, `SourceLinesPorts`, `SourceRecheckTally`, `CandidateWords`, `CandidateResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (undefined, required): The page reader, the web search, the folder and the store, as typed functions.
- **Failure:** reports. A page that cannot be read, a source that cannot be narrowed and a search that fails are reported with a reason; nothing throws. Statuses: `reason`.
- **Limits:** What a source is, how a page becomes text and every refusal's wording are the app's. A source's text is outside text.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `importPageAsText` | A new text from a page, or the reason. | address: string | none |
| `importFileAsText` | A new text from a file, or the reason. | name: string, text: string | none |
| `keepSourceLines` | ok, or the reason the lines could not be kept. |  | none |
| `recheckSources` | What was read, unchanged, changed, unreachable and skipped. |  | none |
| `recheckFolderSources` | What is unchanged, changed or gone. |  | none |
| `findCandidates` | The pages found, or why none. | claimId: string | none |

### Usage note

`importPageAsText`, `importFileAsText`, `keepSourceLines`, `recheckSources`, `recheckFolderSources`, `findCandidates` (`source-upkeep.ts`) look after a text's sources over ports: open a page or a file as a new text, keep only some lines of a source (a dropped file can be narrowed, not widened), read the web sources again (at most 30, one after another) or the files of a folder, and look for pages that might back a claim (a web search on the claim's own words, pages already stored left out). What a source is, how a page becomes text and every refusal's wording are the app's.

## parts.source_weighing

Which tool results of a turn count as sources and how each is quoted (a rule per group of tools: the key, a bounded excerpt), and the once-per-turn weighing of those sources against the finished answer: the judgment is recorded in the stores that carry it and an answer that did not weigh the sources comes back as the note to answer again with.

- **Import:** `@buildaharness/runtime`: `createSourceExcerpts`, `createSourceWeigher`
- **Types:** `SourceExcerptRule`, `SourceExcerpts`, `SourceWeighing`
- **Model calls:** 0-1. **Approval:** none. **Effects:** reversible; stores: the assessments recorded in the evidence stores
- **Ports it needs:** `ports` (undefined, required): What judges a source (a model call), where the judgment is recorded and how the note reads.
- **Failure:** reports. A weighing that could not be made does nothing and is tried again on the next answer; the second weighing of a turn does nothing.
- **Limits:** What a source is, which model judges it and the wording of the note are the app's. One weigher per turn.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createSourceExcerpts` | The excerpt rules of an app: the first rule naming a tool applies; the source is built from the tool, the key and the first characters of the result. |  | SourceExcerpts |
| `createSourceWeigher` | The turn's weigher: judges the finished answer once, records the assessments, and gives the note to answer again with when the answer did not weigh the sources. |  | string |

### Usage note

`createSourceExcerpts({ rules, excerptChars, make })` says which tool results are sources: the first rule naming the tool gives the key (a path, a query), `from(tool, input, text)` builds the source from the first `excerptChars` of the result and `push(sources, ...)` adds it (nothing for another tool). `createSourceWeigher({ assess, record, turnStore, harnessStore?, render })` is one turn's weigher: the first judged weighing is recorded in the turn's evidence store and in the harness's when it has one, and an answer that did not weigh the sources comes back as the note to answer again with; a weighing that could not be made, or a second one, does nothing. What a source is, which model judges it and the wording stay the app's.

## parts.startup_checks

The checks a terminal app makes before it starts anything: a configuration problem is turned into one message with advice on where to fix it, and a required terminal that is not there is refused with the way out; the first problem found is returned (configuration first). Also a prompt that opens on first use and is closed once, shared by the first-run questions.

- **Import:** `@buildaharness/runtime`: `startupProblem`, `createLazyPrompt`
- **Types:** `StartupCheckInput`, `LazyPrompt`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A refusal is a returned message; the app throws its own error with it. No errors of its own.
- **Limits:** Finding the configuration problem, what is thrown and what prints it are the app's. The lazy prompt is built with a function, so it has no operation here.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `startupProblem` | The message to fail with, or nothing when the app may start. | dataDir: string, configProblem?: string, approvalMode?: string, stdinIsTty: any, approvalEnvName?: string, appName?: string | none |

### Usage note

```ts
const failure = startupProblem({ dataDir, configProblem, approvalMode, stdinIsTty })   // a message, or undefined when the app may start
if (failure !== undefined) throw new StartupError(failure)

const prompt = createLazyPrompt(() => createInterface({ input, output }))   // opened on the first question
await runFirstRun(options, { ask: prompt.ask, log, save }); prompt.close()
```

A configuration problem is reported before a missing terminal. Finding the problem, what is thrown and what prints it stay the app's.

## parts.steering_notes

The notes a run leaves for its proposer: a hint looked up by a strategy's name (with a fallback), and a revision note for a reviewer's verdict only when it is worth a second answer (the top severity always, the middle one only from one lens). The table, the prefix and the sentences are the app's.

- **Import:** `@buildaharness/runtime`: `strategyHintFor`, `revisionNoteFor`
- **Types:** `VerdictLike`, `RevisionRule`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** The wording and the rule's names are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `strategyHintFor` | The hint for a strategy, else the fallback. | hints: object, fallback: string, strategy: string | string |
| `revisionNoteFor` | The prefixed summary, or null. | verdict: object, prefix: string | none |

### Usage note

`strategyHintFor(hints, fallback, strategy)` and `revisionNoteFor(verdict, prefix, rule)` (`steering-notes.ts`) are the notes a run leaves for its proposer: a hint looked up by a strategy's name, and a revision note for a reviewer's verdict only when it is worth a second answer (the top severity always, the middle one only from one lens). The table, the prefix and the sentences are the app's.

## parts.store_capture_port

The capture port backed by a record store: each text's comments and corrections live in its own record, the active text and held changes in the settings; loading gathers every record; saving writes only the texts the message changed, each in its own turn.

- **Import:** `@buildaharness/runtime`: `createStoreCapturePort`
- **Types:** `StoreCaptureRule`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** What a record holds and how a write is queued are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createStoreCapturePort` | A capture port over the store. |  | none |

### Usage note

`createStoreCapturePort(store, rule)` (`store-capture-port.ts`) is the capture port backed by a record store: each text's comments and corrections live in its own record, the active text and held changes in the settings; loading gathers every record, saving writes only the texts the message changed, each in its own turn through `rule.write`.

## parts.streaming_json

Reading a JSON object while it is still being written: the text of a string value as far as it has arrived, escapes decoded and an escape cut in half left out, nothing until the value's opening quote is written. Used to show a draft as a model types it.

- **Import:** `@buildaharness/runtime`: `partialJsonString`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a value that has not started is nothing.
- **Limits:** String values only, at the first occurrence of the key.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `partialJsonString` | The string value of a key in a partly written JSON object, or nothing yet. | json: string, key: string | string |

### Usage note

`partialJsonString(json, key)` is the string value of `key` in a JSON object that is still arriving: escapes decoded, an escape cut in half at the end left out, `undefined` until the value's opening quote is written. Used to show a draft as the model types it.

## parts.style_profile

How the owner writes, drawn from a capped sample of their own sent mail, separately for a colleague, a customer and a stranger: one model call describes the sample, fills only empty fields, and the profile is visible, editable and labelled as an observation when given to a model. Mail reaches the model only through the privacy gate.

- **Import:** `@buildaharness/runtime/mail`: `buildVoiceSample`, `deriveVoice`, `loadVoiceProfile`, `saveVoiceProfile`, `editVoice`, `renderVoiceForPrompt`, `emptyVoiceProfile`
- **Types:** `VoiceProfile`, `VoiceModel`, `RecipientKind`, `VoiceSample`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the voice profile in settings; network: the model
- **Ports it needs:** `model` (VoiceModel, required): Text in, text out; the host picks the cheaper model.; `store` (SettingsStore, required): Where the profile is kept.
- **Failure:** reports. An unusable model answer rejects with the failure; nothing is half-written.
- **Limits:** Only the owner own sent mail is sampled; an excluded sender, folder or account contributes nothing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `deriveVoice` | Describe the owner writing from the sample and fill the empty fields. |  |  |
| `loadVoiceProfile` | The stored profile of an account, or an empty one. | accountId: string | VoiceProfile |

### Usage note

```ts
import { mailSourceOf, mailThreadSource, mailWriterOf, createMemoryMailbox } from '@buildaharness/runtime/mail'
const source = mailThreadSource(mailSourceOf(provider))          // ItemSource<Thread>: lists only what the privacy gate lets a model read
const writer = mailWriterOf(provider, () => ({ move: true, send: false, delete: false }))   // refuses a switched-off action before the server
```

- **One interface:** `EmailProvider` is what every backend implements. `MailSource` is its read side, `MailWriter` its write side, so a part that only reads is given nothing that changes mail.
- **Privacy gate:** off until the owner switches the account on; folders, senders and `@domain`s can be excluded. A thread with one refused message is not listed and not returned by id.
- **Switches:** move, label, star, mark read and draft are on; send and permanent delete are off. Read on every call, so a change takes effect at once.
- **`ItemSource<I>`:** `id`, `list`, `get`, optional `changes`; `documentItemSource(folder)` is the folder's. `createMemoryMailbox` is an in-memory provider for tests.
- A design's `mailbox` port names the route and exclusions; the host writes the provider. Exports refuse such a design.

`LocalMailProvider({ account, source, localAccountId, actions? })` reads mail a desktop program already downloaded through the read-only `LocalMailSource` port (changes only through `LocalMailActions`; never sends or deletes); `AppleMailActions` is the scripted adapter over a `ScriptRunner`; `classifyLocalFolder`, `resolveFolderKinds`, `inferOwnAddress`, `recentInboxCounts` and `mapLocalSourceError` are the helpers. Support in the four frameworks: missing.

**Rule gate.** `createRuleGate(cache, { triage, correspondents, ownAddresses })` is the `RuleGate` the filing rules ask after every match; `threadEligibility(messages, triage, rec)` is its pure decision (first reason that applies: `no_triage`, `needs_reply`, `deadline`, `waiting_on`, `category` (only newsletter, receipt, notification, promotion are no-action), `you_wrote_in_thread`, `correspondent`), `correspondentsOf(cache, account)` finds the addresses the owner has written to and `eligibleMessageIds(messages, gate)` the examples that may back a rule. It fails closed: no triage record, not eligible.

**IMAP sign-in.** `signInImap({ platform, store, newId?, now? }, input)` resolves the typed server (`resolveImapServer`: a preset, or plain host names), registers the hosts and hands the password to `platform.transportFor(id, server)`, tests the login by listing folders, then saves the record; a failure after the password was stored calls `platform.clearPassword(id)` and throws an `ImapSignInError` (`describeImapFailure` words it per provider). `buildImapProvider`, `reopenImapAccount`, `removeImapAccount` and `suggestImapSettings` (form values from an Apple Mail account) go with it. The `ImapPlatform` is the host's: the desktop app's transport talks to Rust, which keeps the password.

## parts.task_list

A flat task-spec list as the harness's tasks: a task's own risk level, else the fallback (one level, or a function of the description); status defaults to PENDING, and a resumed plan's completed tasks stay in so their dependents are not blocked.

- **Import:** `@buildaharness/runtime`: `toTaskList`
- **Types:** `TaskSpec`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** A risk level the description says is the app's classifier, passed as the fallback function.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `toTaskList` | The harness tasks. | tasks: array<object> | array |

### Usage note

`toTaskList(tasks, fallbackRiskLevel)` (`task-list.ts`) turns a flat task-spec list into the harness's tasks: a task's own risk level, else the fallback (one level or a function of the description); status defaults to PENDING and a resumed plan keeps its completed tasks so their dependents are not blocked.

## parts.terminal_turn

The two small sequences a full-screen terminal runs around a typed chat line, over ports: echo the line into the log as a turn of its own (blank margins on both sides, the turn begun), and read the status line again after the work, with the plan graph too when it is open and has nodes.

- **Import:** `@buildaharness/runtime`: `echoChatTurn`, `refreshStatusAndPlan`
- **Types:** `TurnEchoLog`, `StatusRefreshPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the ports write: the log, the status line, the plan view
- **Failure:** never. A port that fails passes its failure on.
- **Limits:** The Ink components, the key handling and the process wiring are the screen's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `echoChatTurn` | Margin, the echoed line, margin, begin the turn. | line: string |  |
| `refreshStatusAndPlan` | Set the status indicators; update the plan graph when open. |  |  |

### Usage note

`echoChatTurn(log, line)` puts blank margins on both sides of an echoed chat line and begins the turn; a resolved approval or clarification answer does not go through it. `refreshStatusAndPlan(ports)` reads the status indicators again and, when the plan graph is open and has nodes, updates it.

## parts.terminal_view

The state a terminal screen subscribes to: a log of committed lines with the transient progress and streamed-reply regions (classified by the prefixes the app's writers use), a pending prompt the screen answers, a turn-activity tracker that keeps the liveness indicator honest, and the full-screen plan pane's open, close and throttled update.

- **Import:** `@buildaharness/runtime`: `LogViewBridge`, `TurnActivityTracker`, `PromptViewBridge`, `PlanPaneBridge`
- **Types:** `LogViewEvent`, `LogViewConfig`, `LogViewLine`, `LogViewState`, `PendingPrompt`, `PlanPaneView`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** Ink, React and capturing process output are the surface's. The stores have the subscribe / getSnapshot shape.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

```ts
const log = new LogViewBridge({ rules: { planPrefix, assistantPrefix, toolPrefixes }, sanitize: stripControls })
log.beginTurn(); log.handleEvent({ type: 'token', text: 'Hi' }); log.handleEvent({ type: 'line', lines: ['there'], stream: 'stdout' })
const tracker = new TurnActivityTracker(log); await tracker.track(() => dispatch(line))
const prompts = new PromptViewBridge(stripControls); const yes = prompts.askYesNo('Apply?'); prompts.submit('y')
const pane = new PlanPaneBridge<VizNode>(rawWrite); await pane.open(nodes); pane.update(next); await pane.close()
```

- **Rule:** a streamed reply and the line that closes it merge into one committed block; stderr is an error, a plan marker a plan, the assistant label an assistant block; an answer to a yes/no question is yes only when it starts with `y`; the pane opens and closes through an empty frame so the screen switch never shows a half frame; updates are throttled and identical content is ignored.
- **Not here:** Ink, React, `process.stdout` capture, the app's prefixes and control-character stripping (passed in). The stores have the `subscribe` / `getSnapshot` shape.

## parts.text_anchor

Finding a quoted passage again in text that changes: the occurrence nearest where it was, a match that allows white space to differ, a choice between equal passages by the words around them, and a result that says not found instead of failing. Also the sentence or selection under a cursor.

- **Import:** `@buildaharness/runtime`: `findNearest`, `findTolerant`, `findWithContext`, `contextAround`, `locateAnchor`, `refreshAnchors`, `sentenceAround`, `textUnitAt`
- **Types:** `TextRange`, `TextUnit`, `Anchor`, `AnchorHow`, `AnchorFound`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a passage that is not found is a result.
- **Limits:** Text only, no formats: the offsets are characters of the string given. Context is as long as the app remembered.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `findNearest` | The occurrence of a quote nearest the hint, or -1. | text: string, quote: string, hint?: number | number |
| `findTolerant` | The occurrence nearest the hint where any run of white space equals any other, as a range, or nothing. | text: string, quote: string, hint?: number | start: number, end: number |
| `findWithContext` | Among equal passages, the one whose surroundings agree most with the remembered words before and after. | text: string, anchor: object | number |
| `contextAround` | The words before and after a range, to remember with an anchor. | text: string, range: object, size?: number | before: string, after: string |
| `locateAnchor` | Where an anchor is in the text now, by the exact, context and tolerant rules, or not found. | text: string, anchor: object, rules?: array<string> | found: boolean, start?: number, end?: number, how?: "exact" \| "tolerant" \| "context" |
| `refreshAnchors` | Follow every item's anchor through an edit; the app decides what a moved or gone item becomes. Nothing is dropped. | text: string | array |
| `sentenceAround` | The sentence around a range. | text: string, start: number, end: number | start: number, end: number |
| `textUnitAt` | The selection, or the sentence around the cursor, never across a blank line. | text: string, start: number, end?: number | start: number, end: number, quote: string |

### Usage note

`findNearest(text, quote, hint)` is the occurrence of a quote nearest where it was (the first on a tie; -1 when absent or empty). `findTolerant` allows any run of white space in the text to stand for any run in the quote. `findWithContext(text, anchor)` chooses between equal passages by the words remembered before and after (`contextAround` takes them). `locateAnchor(text, anchor, rules?)` tries exact, then context, then tolerant, and reports `found` with `how`, or not found; `rules` limits it, so an app whose stored anchors were made by the exact rule alone passes `['exact']`. `refreshAnchors(items, text, { anchorOf, settle })` returns a list of the same length: `settle` is given each item and where its anchor is now, and keeps it (Write marks a comment `outdated` and a suggestion `stale`; nothing is dropped). `sentenceAround` and `textUnitAt` find the sentence or selection under a cursor. All pure.

## parts.text_comments

Comments on text: the person highlights a phrase or clicks in a sentence and types. The comment keeps the quoted text; when the text changes it is found again by that quote, and when the text is gone the comment is kept and marked outdated, never dropped. The comment record is the app's: the part is told how to build one.

- **Import:** `@buildaharness/runtime`: `addTextComment`, `commentsOverlapping`, `refreshTextComments`, `DEFAULT_COMMENT_MESSAGES`
- **Types:** `CommentSpan`, `SpannedComment`, `AddCommentResult`, `AddCommentMessages`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A refusal is a result with ok false and a reason; nothing throws.
- **Limits:** Pure: the list goes in and comes out; the app stores it. Only the exact rule is used to find a quote again.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `addTextComment` | Add an open comment on the selection or the sentence under the cursor; empty text or no text there is refused with a reason. | markdown: string, range: object, text: string | ok: boolean, comment?: any, comments?: array, reason?: string |
| `commentsOverlapping` | Comments whose text overlaps a range; those without text of their own are not here. | range: object | array |
| `refreshTextComments` | Follow every comment's quote through an edit; a comment whose text is gone is marked outdated, and found again if the text returns. | markdown: string | array |

### Usage note

`addTextComment(comments, markdown, range, text, make)` adds an open comment on the selection or the sentence under the cursor; `make` builds the app's comment from the trimmed text and `{ start, end, quote }`, so the record is the app's. `refreshTextComments` follows each comment's quote through an edit; a comment whose text is gone is marked `outdated` and kept, and found again if the text returns. `commentsOverlapping(comments, range)`. Pure.

## parts.text_decorations

What a page shows inside a text, as pieces of the text with what applies to each: the tint of the sentence that holds an item (one tint, in the worse tone, when two items share a sentence; an item whose quote no longer stands at its place is not marked), and the pieces where tints, open comments, pending suggestions and sections needing review overlap, each carrying everything that applies. A line for what is at the cursor. Rendering stays in the app.

- **Import:** `@buildaharness/runtime`: `sentenceMarks`, `layerPieces`, `describePieceAt`
- **Types:** `MarkTone`, `MarkInput`, `TextMark`, `TextPiece`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: nothing that applies is an empty list or no line.
- **Limits:** Which state gives which tone, and the words for a status, are the app's. Only styling that does not move the text is described.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `sentenceMarks` | The sentence tints for items that carry a tone and a status. | markdown: string | array |
| `layerPieces` | The pieces of the text where a tint, a comment, a suggestion or a review mark applies. |  | array |
| `describePieceAt` | One short line for what applies at a position, or nothing. | position: number | string |

### Usage note

What a page shows inside a text, as pieces of it. `sentenceMarks(markdown, items, sentenceOf)` takes items `{ id, position, quote, tone, status }` (the app works tone, `ok` / `tried` / `look` / `bad`, and status out from its own rules) and tints the whole sentence that holds each; an item whose quote no longer stands at its position is not marked, and two items in one sentence share one tint in the worse tone. `layerPieces({ marks, comments, suggestions, reviews })` cuts the text where any of them starts or ends and gives the pieces where something applies, each carrying every tint, comment id, suggestion id and review id that covers it. `describePieceAt(pieces, position, statusWords)` is the one line for what is at the cursor. Rendering and the choice of tone stay in the app.

## parts.text_edit_buffer

How a draft is laid out for a fixed-width text box and how the cursor moves in it: character wrapping into rows, offset to row and column and back, Home and End of the logical line, and the scroll window that keeps the cursor row in view.

- **Import:** `@buildaharness/runtime`: `wrapDraftIntoRows`, `offsetToRowCol`, `rowColToOffset`, `homeOffset`, `endOffset`, `computeViewportStart`
- **Types:** `DraftRow`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Cannot fail on typed input; a width below one counts as one.
- **Limits:** Key handling, history and drawing the cursor are the surface's. Wrapping is by character, not by word.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `wrapDraftIntoRows` | The visual rows of a draft at a column width; a row says whether the next continues its line. | value: string, columns: number | array |
| `offsetToRowCol` | The row and column of a cursor offset; a wrap boundary snaps to the next row, a line end stays. | cursor: number | row: number, col: number |
| `rowColToOffset` | The offset of a row and column, clamped into range (for moving a row up or down). | row: number, col: number | number |
| `homeOffset` | The start of the cursor's logical line. | value: string, cursor: number | number |
| `endOffset` | The end of the cursor's logical line. | value: string, cursor: number | number |
| `computeViewportStart` | The first visible row of a window of `maxRows`, scrolled the least needed to show the cursor row. | prevStart: number, cursorRow: number, totalRows: number, maxRows: number | number |

### Usage note

```ts
const rows = wrapDraftIntoRows(value, columns - 4)
const { row, col } = offsetToRowCol(rows, cursor)
setCursor(rowColToOffset(rows, row - 1, col))   // one row up, same column
computeViewportStart(prevStart, row, rows.length, maxRows)
```

- **Rule:** wrapping is by character; a wrap boundary puts the cursor at the start of the next row, a real line end keeps it. Home and End work on the logical line.
- **Effects:** none.

## parts.text_folder

The portable folder form of a text and the data about it as a map from path to text: the text, a metadata file, one file per stored source passage and numbered version files. Loading succeeds completely or refuses with a message naming what could not be read.

- **Import:** `@buildaharness/runtime`: `defineTextFolder`
- **Types:** `TextFolder`, `TextBundle`, `TextFolderLoad`, `TextFolderLayout`, `TextFolderFormat`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A folder that is not complete or readable is refused with a message; nothing is partly loaded. Statuses: `reason`.
- **Limits:** The metadata schema and its version check are the app's (they come in through readMeta).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `defineTextFolder` | A folder format from the file names and how to read the metadata and each version; it has serialize and load. |  | TextFolderFormat |

### Usage note

The portable folder form of a text and the data about it, as a map from path to text: the text, a metadata file, one file per stored source passage, and numbered version files. Loading succeeds completely or refuses with a message naming what could not be read (no text file, no metadata file, invalid JSON, a missing passage file, an unreadable version). Generic over the meta, source and version types; the file names and how each is read are passed in, and the written bytes are the app's.

## parts.text_revisions

How one piece of a text (a sentence, a paragraph or a section) read in each saved version. The piece is the unit the selection is; in an older version it is the unit of the same kind that shares the most words with it, so a reworded sentence is still found, and when nothing shares enough the piece was not in that version.

- **Import:** `@buildaharness/runtime`: `revisionsOfText`
- **Types:** `VersionText`, `TextRevision`, `TextRevisions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: a piece that was not in a version has no text for it.
- **Limits:** Word overlap, not meaning: a piece reworded beyond recognition is reported as not there.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `revisionsOfText` | The text now and in each version for the unit around a selection, newest first, or nothing when the selection is not a piece of text. | markdown: string, range: object | none |

### Usage note

`revisionsOfText(markdown, range, versions)`: the unit around a selection (sentence, paragraph or section, as `unitOfSelection`) as it read now and in each `VersionText { index, kind, label?, at, markdown }`. In an older version the piece is the unit of the same kind sharing the most words with it; below the threshold it was not in that version (`text: undefined`). Word overlap, not meaning. Pure.

## parts.text_sections

Sections of a text from its headings. When the text changes, a section keeps its id when its heading is unchanged, or when it is the one heading renamed in an otherwise unchanged outline; anything less certain gets a new id, and a section that matches nothing is reported as removed, never dropped silently. A kept section keeps its purpose and review; parents are the nearest earlier heading with a lower level; the title of a text is its first top-level heading. The section that holds a position, and marking material as used in it, are here too.

- **Import:** `@buildaharness/runtime`: `reconcileHeadingSections`, `nextSectionId`, `titleFromSections`, `sectionAt`, `markItemsUsed`, `changedSectionIds`
- **Types:** `HeadingSection`, `ReconcileSectionsResult`, `ReconcileSectionsOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: an uncertain match is a new id and a removed section in the result.
- **Limits:** Structure only: it reads headings, not meaning. Two or more changed headings at once are not paired.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `reconcileHeadingSections` | The sections of the text now, matched to the earlier ones; with the ids kept (and the old heading of a renamed one), the ids created and the earlier sections that no longer match. | previous: array, markdown: string | sections: array, kept: array, created: array<string>, removed: array |
| `nextSectionId` | A new section id: s followed by the first number above the count of taken ids that is not taken. | taken: array<string> | string |
| `titleFromSections` | The first top-level heading that has words in it, trimmed, or nothing. | sections: array<object> | string |
| `sectionAt` | The section that holds a position of the text: the one with the latest start among those whose span contains it, or nothing. | sections: array, position: number | none |
| `markItemsUsed` | Marks the items whose id is listed as used (the material a suggestion wrote in): a state field is set, and a field says the section it went into, or keeps what it had. | items: array, ids?: array<string> | array |
| `changedSectionIds` | The ids of the sections that are new, or whose text differs from the one they had before. | before: any, after: any | array |

### Usage note

`reconcileHeadingSections(previous, markdown, { freshReview, newId?, headingsOf? })` gives the sections of a text from its headings, matched to the earlier ones: a section keeps its id when its heading and level are unchanged, or when it is the one heading renamed in an otherwise unchanged outline (two or more changes are not paired). It returns `{ sections, kept, created, removed }`; `removed` are earlier sections that matched nothing, reported, never dropped silently. A kept section keeps its `purpose` and `review`; a new one gets `freshReview`; `parentId` is the nearest earlier heading of a lower level. `nextSectionId(taken)` (s1, s2 ...) is the default id. `titleFromSections(sections)` is the first top-level heading with words in it. `sectionAt(sections, position)` is the section that holds a position (the latest start wins, so a subsection over its parent). `markItemsUsed(items, ids, { stateField, state, whereField?, where? })` marks the listed items as used and says which section they went into, keeping what they had when there is none. Pure.

## parts.text_selection

Growing a selection by units of writing (a sentence, the paragraph, the section a heading holds, the whole article) and the unit a selection already is; and when to save a version while the person types: a sentence was finished, a heading line was completed, or the person began changing a different sentence. What a heading is comes in as a parser (default: Markdown headings outside fenced code).

- **Import:** `@buildaharness/runtime`: `parseHeadings`, `expandSelection`, `unitOfSelection`, `autosaveStep`
- **Types:** `ParsedHeading`, `HeadingsOf`, `SelectionUnit`, `SelectionRange`, `SelectionOptions`, `AutosaveStep`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: no unit is a result of nothing.
- **Limits:** Offsets are characters of the string given. The text is read as it is now, not from saved sections.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `parseHeadings` | Markdown headings outside fenced code, with a lead section for text before the first. | markdown: string | array |
| `expandSelection` | The next larger unit around a selection, or nothing when the whole article is selected. | text: string, range: object, options?: object | range: object, unit: "sentence" \| "paragraph" \| "section" \| "article" |
| `unitOfSelection` | The unit a selection is: exactly a sentence, paragraph or section; a cursor or phrase is the sentence around it. | text: string, range: object | range: object, unit: "sentence" \| "paragraph" \| "section" \| "article" |
| `autosaveStep` | Whether to save the text as it is now (after), as it was before the change (before), or not, and where the sentence being edited starts. | prev: string, next: string, lastSentenceStart?: number | moment?: "before" \| "after", sentenceStart: number |

### Usage note

`expandSelection(text, range, { wholeArticle, headingsOf })` is the next larger unit around a selection (sentence, paragraph, section, article); `unitOfSelection` is the unit a selection is. `autosaveStep(prev, next, lastSentenceStart, { headingsOf })` says when to save a version while the writer types (`after` a finished sentence or heading, `before` when the writer leaves a sentence). `headingsOf` defaults to `parseHeadings` (ATX headings outside fenced code, with a lead section); an app with other headings passes its own. Pure.

## parts.text_source_attach

Attaching a source to the text under the cursor: to the claims whose text overlaps it, or to a new claim made for it in the section it lies in; the links are hand-drawn, a drawn link replaces a proposal, and a claim with no source is marked as having one.

- **Import:** `@buildaharness/runtime`: `attachSourceToRange`
- **Types:** `AttachRecord`, `AttachPorts`, `AttachOutcome`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (AttachPorts, required): The record's own claim and link rules as typed functions.
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** What a claim and a link are, and the words, are the ports'.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `attachSourceToRange` | The record with the source attached and the claims it went to, or the reason. |  | none |

### Usage note

`attachSourceToRange(record, unit, ports)` (`text-source-attach.ts`) attaches a source to the text under the cursor: to the claims whose text overlaps it, or to a new claim made for it in the section it lies in. The links are hand-drawn, a drawn link replaces a proposal, and a claim with no source is marked as having one. Generic over the record; the claim, the link and the words are the ports'.

## parts.text_store

A store of text records that each hold a bundle (the text plus the data about it) over a port: an in-memory store, a store on a key-value memory adapter with an index, one record per id and settings (a damaged record is refused with a reason), the next free numbered id, a web-address check, clipped labels, writes that wait their turn per record, three-way adding of new items by id, partial record updates that skip a write that changes nothing, and helpers to rewrite one heading line, append a block to a note and build a web search query and its usable results.

- **Import:** `@buildaharness/runtime`: `createMemoryTextStore`, `createMemoryAdapterTextStore`, `nextNumberedId`, `isHttpAddress`, `clipText`, `clipLabel`, `writeInTurn`, `addNewById`, `updateRecordParts`, `renameSectionHeading`, `appendBlock`, `searchQueryFor`, `usableSearchResults`
- **Types:** `TextStore`, `MemoryAdapterTextStoreOptions`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A record that cannot be read is refused with a reason when it is loaded; a failed write rejects its own promise and the next write of the record still runs. Statuses: `reason`.
- **Limits:** The keys, the stored form and every message are the app's. The write queue lives in memory in one process.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createMemoryTextStore` | A store that lives as long as the object; bundles are copied in and out. |  | TextStore |
| `createMemoryAdapterTextStore` | A store on a key-value memory adapter, with the app's keys and stored form. |  | TextStore |
| `nextNumberedId` | The next free id of a numbered form, counting from the number of ids taken or from a start. | taken: array<string> | string |
| `isHttpAddress` | True for an http or https address only. | address: string | boolean |
| `clipLabel` | A short label from an instruction: white space collapsed, cut with an ellipsis. | text: string, max?: number | string |
| `writeInTurn` | Runs a write after every earlier write to the same record of the same store has settled. | recordId: string | none |
| `renameSectionHeading` | The text with one heading line rewritten, or a reason code when the section has no heading line or the heading is empty. | markdown: string, heading: string | none |
| `searchQueryFor` | The web search query for a stretch of text. | text: string | string |

### Usage note

A store of text records that each hold a bundle (the text plus the data about it): the port (`TextStore`: list, load, save, remove, optional clear-all, and settings), an in-memory store that copies bundles in and out, a store on any key-value memory adapter (an index, one record per id, settings under their own keys; a damaged record is refused with a reason, never half-loaded), the next free numbered id, a check for web addresses, clipped labels, writes that wait their turn per record of a store, the three-way add of new items by id, partial record updates that skip a write that changes nothing, and small text helpers (rewrite one heading line, append a block to a note, the web search query for a claim and the usable search results). Generic over the bundle and reference types; the keys, the stored form and the messages are the app's.

## parts.text_tool_calls

Tool use for a model backend that cannot take tool definitions itself: the tools are described in the system text, the conversation so far is written out as one prompt, and a reply that asks for lookups (a JSON object, or the XML call form some models write instead) is turned back into the tool calls an API backend returns, so the caller's own loop runs them as for any backend.

- **Import:** `@buildaharness/runtime`: `callWithTextTools`, `hasNativeToolCalls`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. A reply that is not a call is returned as content; nothing throws.
- **Limits:** The tool results come back as the next message and the loop that runs the tools is the caller's. Call ids are numbered from the length of the conversation.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `hasNativeToolCalls` | Whether the client takes tool definitions and returns tool calls itself. |  | boolean |
| `callWithTextTools` | One model turn with tools over plain text: tool calls when the reply asks for lookups, else the reply as the content. |  | none |

### Usage note

For a model backend that cannot take tool definitions itself (the local `claude -p` client runs its own tool loop and hands back only text). `hasNativeToolCalls(llm)` is false only when the client says `nativeToolCalls: false`. `callWithTextTools(llm, messages, tools, options)` describes the tools in the system text, writes the conversation as one prompt, asks for a JSON object `{"tool_calls":[{"name","input"}]}` (the XML `<invoke>` form some models write instead is read too) and returns the same shape an API client does: `toolCalls` with ids `t<turn>_<n>`, or the reply as `content` when it asks for nothing. The loop that runs the tools is the caller's. Pure.

## parts.text_update_flow

What happens after a writer's text changed, as a flow over ports: one line per changed section (heading, how it read before or that it is new, how it reads now) for the model that judges the effect of the edit, and the pass that extracts claims, checks each added or matched claim that needs it and then checks the whole text for consistency. A failed extraction leaves the metadata as it was and skips the consistency check.

- **Import:** `@buildaharness/runtime`: `editSummary`, `extractAndCheckFlow`
- **Types:** `ExtractionLike`, `ExtractCheckPorts`, `ExtractCheckResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A step that fails is its port's to report; the flow keeps the metadata it had.
- **Limits:** The model calls, the metadata and claim types and what counts as needing a check are the app's ports.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `editSummary` | One line per changed section: heading, before, after. | changedIds: array<string> | string |
| `extractAndCheckFlow` | Extract claims, check each added or matched claim that needs it, then check consistency. |  | none |

### Usage note

```ts
editSummary(changedIds, oldById, newSections, (old) => beforeText, (now) => afterText)
extractAndCheckFlow(meta, { extract, applyExtraction, claimOf, needsCheck, check, consistency })   // { meta, extraction, autoChecks, consistency? }
```

- **Rule:** claims found by the extraction are applied only when it succeeded; each added or matched claim is checked only if `needsCheck` says so; the consistency check runs only after a successful extraction, over the metadata the checks produced.
- **Not here:** the model calls, the metadata and claim types, what needs a check.

## parts.text_update_order

The order of what happens when a writer's text changed, over ports: reconcile the sections, refresh the structure (title, suggestions, comments, links gone stale), follow the claims to their sentences (a claim whose sentence is gone is dropped only when no extraction follows), keep a checkpoint of a large rewrite and save; then, unless analysis is off or no section changed, extract and check, resolve what the edit means for the other sections, and save again.

- **Import:** `@buildaharness/runtime`: `runTextUpdate`
- **Types:** `TextUpdatePorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the article the save port writes: once for the structure, once more after the model judgements
- **Ports it needs:** `ports` (TextUpdatePorts, required): The article's own steps as typed functions.
- **Failure:** reports. A model step that fails is its port's to report in the outcome; a port that throws throws, and the structural save has already happened.
- **Limits:** How a section is matched, what a suggestion or a link is and what a model is asked are the app's ports.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runTextUpdate` | Runs the update and returns the outcome the ports built. | markdown: string, analyze?: boolean | none |

### Usage note

`runTextUpdate(before, markdown, { analyze }, ports)` is the order of what happens when the writer's text changed: reconcile the sections, refresh the structure (title, suggestions, comments, stale links), follow the claims to their sentences (a claim whose sentence is gone is dropped only when no extraction follows), keep a checkpoint of a large rewrite, save; then, unless analysis is off or no section changed, extract and check, resolve what the edit means for the other sections, and save again. Every step is a typed port; the part holds the order and the decisions.

```ts
const outcome = await runTextUpdate(before, markdown, { analyze: true }, { reconcile, refreshStructure, followClaims, snapshotsFor, build, save, startOutcome, extractAndCheck, resolve, finishOutcome })
```

## parts.tool_args

Reads a string argument of a model's tool call.

- **Import:** `@buildaharness/runtime/tool-args`: `requireStringArg`, `requireNonEmptyStringArg`, `optionalStringArg`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. Throws when a required one is missing, blank or not a string, or an optional one is present and not a string. Throws: `Error`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `requireStringArg` | The argument. | input: object, key: string | string |
| `requireNonEmptyStringArg` | The argument, which must not be blank; the app may supply the error to throw. | input: object, key: string | string |
| `optionalStringArg` | The argument, or nothing when absent, null or empty; the app may supply the error for a non-string. | input: object, key: string | string |

## parts.tool_control_plane

Keeps one turn's tool outcomes and resolves a live control state from them, so the tool gate refuses a retry loop: eight counted failures deny, the ninth call is refused. A call that found nothing is free twice, then counts.

- **Import:** `@buildaharness/runtime`: `createTurnControlPlaneState`, `recordToolOutcome`, `moreRestrictiveControlState`, `toolAvailabilityManifest`, `toolManifestFromDesign`, `toolDefinitionFromDesign`, `declaredToolDefinition`, `declaredToolNames`
- **Types:** `TurnControlPlaneState`, `ToolOutcome`, `DesignedTool`, `DeclaredToolData`, `ControlState`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws for a tool outcome. With pinNormal the state records but stays at allow.
- **Limits:** In memory and for one turn: a resumed turn starts again. It does not decide; the tool gate does.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createTurnControlPlaneState` | A fresh state for one turn, over the names of the tools the turn may use. | toolNames: array<string>, pinNormal?: boolean | TurnControlPlaneState |
| `recordToolOutcome` | Record one call's outcome and resolve the control state again. | outcome: object | permission?: "ALLOW" \| "DENY", execution_mode?: string, escalation?: string |
| `moreRestrictiveControlState` | Whichever of two control states restricts tool use more; a tie keeps the first. | a: object, b: object | ControlState |
| `toolManifestFromDesign` | The tool manifest the tool gate reads, from the `tools` section of a design: each tool with its effect and its effect class. | tools: object |  |
| `toolDefinitionFromDesign` | What the model is told about one tool, from a design tool: its name, its description and its input schema (no input means no arguments; strict_input false leaves additionalProperties false out). Throws for a tool with no description. | name: string, tool: object | name: string, description: string, input_schema: object |
| `declaredToolDefinition` | The definition of one named tool of a design's `tools` section; throws for a name the design does not have. | tools: object, name: string | name: string, description: string, input_schema: object |
| `declaredToolNames` | The names of the tools of a design that carry a description, in the design's order. | tools: object | array |
| `toolAvailabilityManifest` | Every named tool as available. | toolNames: array<string> |  |

### Usage note

```ts
const state = createTurnControlPlaneState(['read_file', 'fetch_url'])        // once per turn
const cs = recordToolOutcome(state, { toolName, ok, negative, callKey, summary })   // after each call
evaluateToolGate({ tool, manifest, controlState: moreRestrictiveControlState(state.controlState, harnessState) })
```

- **What it does:** turns one turn's tool outcomes into a live harness `ControlState`, so the gate can refuse a retry loop. Pure and in memory; the state is the caller's value and is lost at the end of the turn.
- **Outcome:** `ok` false is a failure. `negative` (a call that worked and found nothing) is free twice for the same `callKey`, then counts. Eight counted failures deny; the ninth call is refused.
- **`pinNormal`:** records everything but never restricts (for comparing with the gate off). The app decides from its own settings; this part reads no environment.
- **`moreRestrictiveControlState(a, b)`:** whichever of two states restricts more; ties keep `a`.
- **Not this:** it does not decide (that is the gate) and does not persist a state across a resume.

## parts.tool_effect_classes

The harness's view of an app's tools: each tool's effect class read from the one tool table, for the derivation of which tools are consequential. A tool missing from the table counts as consequential.

- **Import:** `@buildaharness/runtime`: `effectClassesOf`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws.
- **Limits:** Which class a tool has is in the app's tool table. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `effectClassesOf` | Every tool's effect class by name, in the manifest's order. | manifest: any |  |

### Usage note

`effectClassesOf(manifest)` is each tool's effect class by name, read from the one tool table. The harness derives the consequential tools from it; a tool missing from the table counts as consequential.

## parts.tool_gate

Decides whether a tool call may go ahead, from the declared effect of the tool and the state around the call.

- **Import:** `@buildaharness/runtime`: `evaluateToolGate`, `toolPolicyFrom`
- **Types:** `ToolEffect`, `ToolManifest`, `ToolGateInput`, `ToolGateRule`, `ToolGateResult`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws; an entry that cannot be read counts as unlisted. A caller that cannot ask a person treats require_approval as a refusal. Statuses: `require_approval`, `deny`.
- **Limits:** Decides on the tool's name only, never its arguments, and runs nothing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `evaluateToolGate` | Decide one call. | tool: string, manifest: object, risk?: "LOW" \| "MEDIUM" \| "HIGH" \| "UNKNOWN", controlState?: object, origin?: "user" \| "untrusted" | decision: "allow" \| "require_approval" \| "deny", rule: string, reason: string, origin?: "user" \| "untrusted" |
| `toolPolicyFrom` | The gate as a flow's tool policy. | manifest: object | ToolPolicy |

### Usage note

```ts
const manifest: ToolManifest = { read_note: { effect: 'read' }, send_note: { effect: 'outward' } }
const { decision, rule, reason } = evaluateToolGate({ tool, manifest, risk, controlState, origin })
const policy = toolPolicyFrom(manifest, () => ({ controlState: current }), askThePerson)   // a flow's ToolPolicy
```

- **Effects:** `read`, `local` (the app's own small records), `review` (a draft), `reversible` (move, label), `outward` (leaves the machine, destroys, writes files, runs code). The app declares one per tool.
- **Inputs:** only `tool` and `manifest` are required. `risk: 'UNKNOWN'` means it could not be assessed. `controlState` is the harness's, structurally. `origin: 'untrusted'` means proposed after reading outside content.
- **Order:** `outward` asks. `review` or `reversible` with untrusted origin asks. A control state that denies: `deny`. Escalation, then unknown risk: ask. A tool not in the manifest asks. Otherwise `allow`.
- **So:** an `outward` tool asks even under a denying state. An unlisted tool is denied under one.
- **Output:** `decision` (`allow` / `require_approval` / `deny`), `rule` (which line decided, so an app can word its own reason), `reason`, and `origin` echoed.
- **Failure:** never throws; an entry that cannot be read counts as unlisted. A caller that cannot ask a person treats `require_approval` as refusal.
- **Not this:** it decides on the tool's name only, never its arguments, and runs nothing. Binding a yes to what was shown is the approval part.
- **In a flow:** the policy can only add to what a tool or node itself declares.

## parts.tool_gate_client

The tool server's side of the tool-proposal gate: asks the parent process over one persistent connection whether a read-only call may run, reports what it returned, and asks the parent to run a network tool itself. Fails open: no port, a connection error, an unparseable answer or silence past the timeout allow the call.

- **Import:** `@buildaharness/runtime/tool-server`: `createToolGateClient`
- **Types:** `GateSocket`, `ToolGatePorts`, `GateDecision`, `ToolGateClient`
- **Model calls:** 0. **Approval:** none. **Effects:** none; network: a loopback port to the parent
- **Ports it needs:** `ports` (ToolGatePorts, required): The parent's gate port and a net.Socket-shaped connection: the host's.
- **Failure:** reports. Never throws for a gate or a report; an execution throws only the parent's own error message. Every transport fault resolves to allow (execution: not handled). Statuses: `allow`, `deny`.
- **Limits:** One round trip in flight; the wire protocol has no request ids. The gate is defence in depth, not the boundary.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createToolGateClient` | The client from its ports: the gate port, the socket and the timeouts. |  | ToolGateClient |

### Usage note

`createToolGateClient({ port, connect })` is the tool server's side of the tool-proposal gate (the part of `@buildaharness/runtime/tool-server`). `requestToolGate(tool, input)` asks the parent whether a read-only call may run (`{ decision: 'allow' | 'deny', reason? }`); `reportToolResult(tool, input, text, ok?, notFound?)` tells it what the call returned (capped at 6000 characters); `requestToolExecution(tool, input)` asks it to run a network tool itself (text, undefined when declined or unreachable, throws the parent's error). One persistent connection, newline-delimited JSON, one round trip in flight. It fails open: no port, a connection error, an unparseable answer or silence past the timeout (3 s; 60 s for an execution) resolve to `allow` (`{ handled: false }` for an execution), and the cached connection is dropped. `port` is read at every call; `connect` returns a `net.Socket`-shaped object, so the part holds no Node import.

## parts.tool_loop

The generic half of a tool-using turn: ask the model, gate each proposed call, run it, record the outcome, feed it back, and stop with a final answer, a pause for approval or an escalation. Nudges once on an empty reply, never shows leaked tool-call syntax, streams the final answer, and makes one tool-less summary call when the steps run out.

- **Import:** `@buildaharness/runtime`: `stepToolLoop`, `runToolIterations`, `withFallbackReply`, `summarizeWhenOutOfSteps`, `persistPausedLoop`, `looksLikeUnparsedToolCall`, `withUserMessage`, `fallbackFinalReply`, `EMPTY_REPLY_NUDGE`, `OUT_OF_STEPS_NUDGE`, `UNPARSED_TOOL_CALL_PATTERN`, `trimmedAverage`, `nextItemBudget`, `buildBatchBudgetTrace`, `batchItemPrompt`, `deadEndStopRule`, `resolutionFromSubLoop`, `batchProbeCount`, `projectBatch`, `batchConfirmationReason`, `resolveRemainingBatchItems`, `synthesizeBatchReply`, `runInvestigation`, `BATCH_PROBE_ITEM_CAP`, `BATCH_PER_ITEM_FLOOR`, `BATCH_SLACK_FACTOR`, `BATCH_LARGE_PROJECTION_THRESHOLD`, `BATCH_ABSOLUTE_TURN_CEILING`, `BATCH_DEAD_END_WINDOW`, `INVESTIGATION_WALK_CAP`, `INVESTIGATION_WALK_MAX_DEPTH`, `toolsFromGroups`, `startLoopMessages`, `resumeLoopMessages`, `remainingIterations`, `recoveryIterationBudget`, `runFlatToolLoop`, `resumeFlatToolLoop`, `toolOutcomeRecord`, `resolveBatchItemLoop`, `runBatchLoop`
- **Types:** `PausedLoopSnapshot`, `FlatLoopOutcome`, `BatchLoopResult`, `ToolLoopStepPorts`, `ToolLoopStep`, `ToolLoopRunOptions`, `ToolLoopHooks`, `ToolLoopOutcome`, `ToolLoopGateDecision`, `StageOutcome`, `PausedResult`, `PauseStore`, `BatchBudgetState`, `BatchItemStatus`, `GenericBatchItemResolution`, `BatchBudgetTrace`, `BatchSubLoopResult`, `InvestigationPorts`
- **Model calls:** 1+. **Approval:** caller. **Effects:** reversible; stores: the pause record, through the pause store
- **Ports it needs:** `ports` (ToolLoopStepPorts, required): What the loop needs from the app, as one object: `llm` (the model; its callChatStructured may take backend gate hooks), `tools` (the definitions offered), `gate` (allow, deny or require_approval, usually the tool gate over the control plane), `execute`, `stage` (the approvals: calls that pause for a person, or that a backend already staged; the loop never approves) and `hooks`.; `save` (undefined, optional): Where a paused loop is kept (`pauseStore`: any `{ set(key, value) }`, a SettingsStore or memory adapter fits).
- **Failure:** reports. A tool that throws is a result the model sees, not an error of the loop. A model call that throws is thrown. A reply that is empty twice becomes the fallback reply; steps used up end in a summary, or an escalation when the summary is empty. Statuses: `final`, `needs_approval`, `escalated`. Throws: `Error`.
- **Limits:** What a tool is, how it runs, which calls stage and the pending-state format are the app's. One model call per iteration, plus one for the summary. Exports to a framework do not carry the loop yet (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `stepToolLoop` | One iteration: one model call and what follows from it. Not done means another iteration is needed. | dispatchedAnyToolCall?: boolean | done?: boolean, result?: object, deadEndStopped?: boolean |
| `runToolIterations` | The bounded loop over steps, with the fallback reply for an empty answer and the last summary call when the steps run out. | maxIterations: number, initialDispatched?: boolean, summarizeWhenOutOfSteps?: boolean | result?: object, iterationsUsed?: number |
| `persistPausedLoop` | When the loop paused on a staged call it dispatched itself, save what is needed to continue and strip the resume handle from the result. |  | kind?: "final" \| "needs_approval" \| "escalated" |
| `looksLikeUnparsedToolCall` | Whether a reply holds tool-call syntax the client could not turn into a call. | content: string | boolean |
| `fallbackFinalReply` | The reply for a model that returned nothing twice, built from what is on record. | actions?: array<string> | string |
| `trimmedAverage` | The average of per-item call counts, one lowest and one highest dropped once there are three, so one odd item cannot swing the projection. | counts: array<number> | number |
| `nextItemBudget` | The allowance of the next batch item: the calibrated average, floored, with slack on top. | callsPerItemHistory: array<number>, perItemFloor: number, slackFactor: number, absoluteTurnCeiling: number | number |
| `buildBatchBudgetTrace` | The measurement of a batch turn (calls per item, projected and used totals, each item's outcome), for tuning the ceiling, floor and slack. | itemCount: number, projectedTotal: number, resolutions: any |  |
| `batchItemPrompt` | The prompt that scopes a sub-loop to one item of a batch. | item: string, totalItems: number | string |
| `deadEndStopRule` | The stop rule of one item's sub-loop: after each tool result, stop once the last window results of the tracked tools were all dead ends. Its state is its own. | window?: number | none |
| `resolutionFromSubLoop` | A sub-loop's result as the item's resolution: found, not found (dead end, or a call that needs approval), or truncated while still productive. | item: string, outcome: any, window?: number |  |
| `batchProbeCount` | How many items a batch probes first: one of three, otherwise two. | itemCount: number | number |
| `projectBatch` | The projection of the remaining items from the probes' real cost, and whether it is large enough to need confirmation first. | probes: any, remainingCount: number | projectedTotal: number, needsConfirmation: boolean |
| `batchConfirmationReason` | The confirmation question for a large projection. | projectedTotal: number, remainingCount: number | string |
| `resolveRemainingBatchItems` | Every remaining item in its own sub-loop, one at a time, each allowance recalibrated on the ones before, stopping once the turn-wide ceiling is spent. Gives every resolution and the items never attempted. | probedResults: any, remainingItems: array<string> | resolutions: any, notAttempted: array<string> |
| `synthesizeBatchReply` | One final reply from every item's findings; items never attempted are appended as a plain list so none is dropped. | userMessage: string, systemPrompt: string, resolutions: any, notAttempted: array<string>, options: object | string |
| `runInvestigation` | A bounded, strictly read-only investigation: one web search and one reminder listing from the question alone, then a bounded breadth-first read of the workspace. A throwing or empty call is skipped. | req: any | none |
| `toolsFromGroups` | The tools offered to the model, in order: each group counts only when its tool context is configured. |  | none |
| `startLoopMessages` | The conversation a turn starts with: the system prompt, the transcript so far, the user's message. | systemPrompt: string, transcript: any, userMessage: string | none |
| `resumeLoopMessages` | The conversation a paused loop continues with: the paused one, the assistant message that held the staged call, and the call's result. | state: any, toolResultText: string | none |
| `remainingIterations` | The iteration budget left after an approval: never less than one. | maxSteps: number, iterationsUsed: number | number |
| `recoveryIterationBudget` | The per-attempt budget of a harness-driven loop: a fixed headroom below the app's ceiling (so the gate's same-turn deny fires first), never below the floor. | maxSteps: number, headroom: number, floor?: number | number |
| `runFlatToolLoop` | A new flat loop: build the conversation, run the iterations under the step ceiling, and keep a pause. | systemPrompt: string, transcript: any, userMessage: string, maxSteps: number | none |
| `resumeFlatToolLoop` | A flat loop that paused on a staged call, continued after the approval within the budget it had left; iterations add up. | state: any, toolResultText: string, maxSteps: number | none |
| `toolOutcomeRecord` | One finished call as the control plane records it: the call key, and a summary that never carries the whole text. | call: object, result: object, quoteChars?: number | toolName?: string, ok?: boolean, negative?: boolean, callKey?: string, summary?: string |
| `resolveBatchItemLoop` | One batch item in its own bounded sub-loop: the single-item prompt, a fresh dead-end window, the sub-loop under the item's budget, and its result as the item's resolution. |  |  |
| `runBatchLoop` | The gated batch entry point: probe, calibrate, then pause for confirmation on a large projection or resolve the rest and write the one reply. | items: array<string> | kind?: "final" \| "needs_approval" |

### Usage note

```ts
const out = await runToolIterations({ messages, maxIterations: 8, sources, llm, summaryOptions, summarizeWhenOutOfSteps: true, onToken,
  step: (dispatched) => stepToolLoop(messages, dispatched, ports) })   // ports: llm, tools, callOptions, gate, execute, stage, hooks
const saved = await persistPausedLoop(out.result, { store, key: (id) => `loop-pending:${id}`, state: (resume) => ({ ...resume }) })
```

- **What it does:** the generic half of a tool-using turn. One iteration asks the model, nudges once on an empty reply, never shows leaked tool-call syntax, runs each proposed call through the gate, records the outcome, folds the result back, and streams the final answer with markup held back. The loop ends with `final`, `needs_approval` (from the app's `stage` port) or `escalated`; when the steps run out one tool-less summary call is made.
- **Ports:** `llm`, `tools`, `gate(call)` (allow, deny, require_approval; usually the tool gate over the control plane), `execute(call)`, `stage` (calls that pause for approval, and calls a backend already staged), `hooks` (reporting, trace, outcome recording), `callOptions` (model and backend gate hooks, passed straight to the client). Pause storage is `persistPausedLoop` over any `{ set }` store.
- **Batch research and investigation (`tool-batch.ts`):** one request naming N similar lookups is resolved item by item, each in its own bounded sub-loop. `batchProbeCount` and `projectBatch` probe first and project the rest (a large projection needs confirmation, `batchConfirmationReason`); `trimmedAverage`/`nextItemBudget` calibrate each allowance (`BATCH_*` constants); `deadEndStopRule` and `resolutionFromSubLoop` end and map a sub-loop; `resolveRemainingBatchItems` runs the rest under the turn ceiling; `synthesizeBatchReply` writes one reply and appends the items never attempted; `buildBatchBudgetTrace` measures the turn. `runInvestigation` is a bounded read-only investigation (web search, reminders, a breadth-first workspace read; `INVESTIGATION_WALK_*`).
- **Wrappers of the flat and batch loops (`tool-loop.ts`, `tool-batch.ts`):** `runFlatToolLoop`/`resumeFlatToolLoop` build (or rebuild after an approval, `resumeLoopMessages`) the conversation, run the iterations under the step ceiling (`remainingIterations`; `recoveryIterationBudget` for the harness-driven loop) and hand the outcome to the app's `persist`. `toolsFromGroups` lists the configured tools in order; `toolOutcomeRecord` shapes one finished call for the control plane. `resolveBatchItemLoop` runs one item in its own sub-loop (item prompt, fresh dead-end window, result as resolution) and `runBatchLoop` is the gated entry: probe, calibrate, confirm or resolve and synthesize.
- **Not this:** what a tool is (names, running, staging kinds, source quoting) and the pending-state format stay the app's. Held by the differential snapshots in `packages/aielia/src/agent-loop.differential.test.ts`; support is `missing` in all four frameworks.

## parts.tool_registry

A table of tool handlers by name: find the handler, run it, and report an unknown name as `Unknown tool: <name>`. One handler may serve several names and is told which was called.

- **Import:** `@buildaharness/runtime`: `createToolRegistry`
- **Types:** `ToolHandler`, `ToolHandlerRegistry`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. An unregistered name throws `Unknown tool: <name>`. A handler's own error passes through unchanged.
- **Limits:** It only finds the handler. What a tool does, its configuration check and its error texts are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createToolRegistry` | A registry over pairs of tool names and a handler. |  | ToolHandlerRegistry |

### Usage note

`createToolRegistry([[names, handler], ...])` finds the handler of a tool by name (`has`, `execute(name, input, ctx)`); the handler is told which name was called. An unregistered name throws `Unknown tool: <name>`; a handler's own error passes through unchanged. What each tool does, and its "not configured" error, are the app's.

## parts.tool_server_handlers

The bodies of a stdio tool server's tools over ports: read a file, list a directory, stage a write, shell command or email for approval (never apply; an email still carrying a marked gap or an unverified mark is refused), fetch a page and search the web (the parent's finished answer when it gives one, else the host's fetch with the page reported raw and returned tagged as untrusted), recall memory through the parent, and create and list reminders with the fact-versus-to-do guard.

- **Import:** `@buildaharness/runtime/tool-server`: `createToolHandlers`
- **Types:** `ToolHandlerPorts`, `ToolHandlers`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: pending-action files staged for approval; the shared reminders file
- **Ports it needs:** `ports` (ToolHandlerPorts, required): Path check, file reads and listing, staging, delegation to the parent, page fetch, untrusted tagging, search, email check and the reminder guard: the host's.
- **Failure:** reports. A throw in a read-only tool is reported to the parent as a failed call and returned as an error; a staging tool returns the error without staging.
- **Limits:** The tool table, descriptions and schemas, everything platform stay in the server.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createToolHandlers` | The tool bodies from their ports: the gate, path check, file reads, staging, parent delegation, fetch and search, tagging and the reminder file. |  | ToolHandlers |

### Usage note

`createToolHandlers(ports)` holds the bodies of a tool server's tools: `readFile`, `listDirectory`, `stageWrite`, `stageShell`, `stageEmail`, `fetchUrl`, `webSearch`, `recallMemory`, `createReminder`, `listReminders`; the staging ones return the MCP result shape; the read-only ones return a `GatedOutcome` that the server runs behind `runGatedTool` (the gate stays named at each registration in the server's table, where a structural test pins it). Staging tools only stage (a pending-action record through `ports.stage`), validating the path or address first, so nothing is staged for an out-of-workspace path, and there is no safe subset that skips approval. `fetchUrl` and `webSearch` take the parent's finished answer (`ports.delegate`) when it gives one; otherwise a fetched page is reported to the parent raw and returned to the model through `ports.tagUntrusted`. `recallMemory` is served by the parent or reports unavailable. `createReminder` refuses a fact-shaped text (the host's lexical `textIsFact` / `messageIsFactOnly`) without reporting it. The tool table, descriptions, schemas, file system, sockets and lexical patterns stay in the server.

## parts.tool_server_reminders

Reminders in one file that a tool server and its parent process both read and write, in the entry shape of the runtime's file memory adapter; creates are serialized and the write is the host's atomic one.

- **Import:** `@buildaharness/runtime/tool-server`: `createReminderFile`, `REMINDERS_FILE_KEY`
- **Types:** `ReminderFilePorts`, `ReminderFileRecord`, `ReminderFile`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the shared reminders file
- **Ports it needs:** `ports` (ReminderFilePorts, required): Reading, and an atomic write with owner-only permissions: the host's.
- **Failure:** reports. An unreadable file or a write error is thrown to the caller.
- **Limits:** Stores the raw text only; due dates are not parsed here.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createReminderFile` | The reminder file store from its ports: reading and the atomic write. |  | ReminderFile |

### Usage note

`createReminderFile({ readTextFile, writeFileAtomic })` keeps reminders in one `{ key: 'reminders', value: [...] }` file that two processes share. `read(file)` returns the list (empty when the file is missing); `create(file, rawText)` appends `{ id, rawText, createdAt, dueAt: null, done: false }`, serialized so two creates cannot drop each other. The atomic write (temporary file, owner-only mode, rename) is the host's.

## parts.tool_server_skeleton

The shape every read-only tool of a stdio tool server shares: ask the gate, refuse on a deny, run, report the outcome, and report and return an error on a throw; the MCP result shape; and the eval harness's injected failures.

- **Import:** `@buildaharness/runtime/tool-server`: `runGatedTool`, `toolText`, `toolError`, `errorMessage`, `createToolFailureInjector`, `DEFAULT_INJECTED_FAILURE_SYMPTOM`
- **Types:** `ToolServerResult`, `GatedToolPorts`, `GatedOutcome`, `ToolFailureInjector`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A throw in the tool body is reported to the parent as a failed call and returned as an error result.
- **Limits:** The tool table, descriptions and wording are the server's; the MCP SDK does the JSON-RPC framing.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runGatedTool` | Run one read-only tool call behind the gate. | tool: string, input?: any | ToolServerResult |
| `createToolFailureInjector` | Injected tool failures for the eval harness, from BENCHMARK_TOOL_FAILURE; inert when unset. |  | ToolFailureInjector |

### Usage note

`runGatedTool({ requestToolGate, reportToolResult }, tool, input, run)` is the common shape of a read-only tool: ask the gate (a deny returns `Denied: <reason>` as an error), run, report the outcome when `run` returns `report`, and report and return `Error: <message>` when it throws. `run` returns `{ text, isError?, report?: { ok?, notFound? } }`. `toolText`, `toolError` and `errorMessage` build the MCP result shape. `createToolFailureInjector()` is the eval harness's injected failures (`BENCHMARK_TOOL_FAILURE`), inert when unset. The tool table, descriptions and wording stay in the server; the MCP SDK still does the JSON-RPC framing.

## parts.tool_server_staging

Stages a proposal from a tool server in its own process as a pending-action file in Chat's record shape, for the parent to approve or decline. It never applies the action. Proposals of one process are chained so none is dropped; staging is serialized.

- **Import:** `@buildaharness/runtime/tool-server`: `createToolServerStager`
- **Types:** `ToolServerStagerPorts`, `StageablePayload`, `ToolServerStager`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: a pending-action file under the workspace; one key of the earlier record is rewritten
- **Ports it needs:** `ports` (ToolServerStagerPorts, required): The file system: the host's.
- **Failure:** reports. A write error is thrown to the caller; a missing earlier record only means the new one starts its own chain.
- **Limits:** Kinds and wording of the proposals are the app's. The parent applies or discards the record.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createToolServerStager` | The stager from its ports: the file system and the record format version. |  | ToolServerStager |

### Usage note

`createToolServerStager({ fs, versionTwo? }).stage(workspaceRoot, { kind, ...payload })` writes a proposal as `<root>/.pending-actions/<id>.json` in Chat's record shape (`fileStore` with `chatPendingCodec`; a version 2 record when `versionTwo()` is on) and returns `{ id }`. It never applies anything. A second proposal of the same process links the first one (`nextPendingActionId`, and `chainedFrom` on itself) so the parent surfaces both; if the first file is gone it starts its own chain. Calls are serialized. The earlier record is read, one key set and written back, so fields it does not know are kept.

## parts.tool_server_support

Small checks a stdio tool server runs in its own process: whether a recipient looks like an address, a feature switch read from the environment variables a parent hands down (first set wins; `1`, `true`, `on`, `yes` are on, any other value is off). Plain functions with no imports, so the tool-server entry stays light.

- **Import:** `@buildaharness/runtime/tool-server`: `isLikelyEmailAddress`, `switchFromEnv`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. No failure of its own.
- **Limits:** The names of the variables are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `isLikelyEmailAddress` | Whether a text looks like an address. | value: string | boolean |
| `switchFromEnv` | A switch from the first variable that is set. | env: object, names: array<string>, whenUnset: boolean | boolean |

### Usage note

`isLikelyEmailAddress(text)` and `switchFromEnv(env, names, whenUnset)` (first variable set wins; `1`, `true`, `on`, `yes` are on, any other value is off) are the small checks a stdio tool server needs without importing the rest of the runtime. `warnedText(text, detection)` puts the injection warning in front of flagged text; `wrapUntrusted` wraps it.

## parts.tool_staging

Finds the calls of a model reply that must be staged for approval instead of run: a table of staging tools in lookup order (the first one proposed wins and the rest of the reply is not run), refusals before staging, rejections the model can correct, and adoption of a call a backend already staged.

- **Import:** `@buildaharness/runtime`: `stageProposedCalls`, `shellApprovalReason`, `unreadWriteRefusal`, `adoptStagedCall`, `describeStagedResult`
- **Types:** `StagedProposal`, `StagingTool`, `StageCallsPorts`, `StagedReasons`
- **Model calls:** 0. **Approval:** caller. **Effects:** reversible; stores: whatever the app's staging tools record as a pending action
- **Ports it needs:** `ports` (StageCallsPorts, required): What the app stages and how a staged call reads: its tools and its pending-action words.
- **Failure:** reports. A tool that is proposed but not configured, and a failing `describe`, throw. A refusal or a throw from `execute` is a rejection the model sees. Statuses: `paused`, `rejected`.
- **Limits:** What a staging tool is, how it stages and how its reason is worded are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `stageProposedCalls` | Stage the first staging call in the reply. Gives paused, rejected or nothing. |  | kind?: "paused" \| "rejected" |
| `shellApprovalReason` | The approval prompt for a proposed shell command; a command that names a path outside its working directory carries the extra warning. | command: string, cwd: string, mayLeaveWorkspace: boolean | string |
| `unreadWriteRefusal` | The tool error for a write over an existing file this conversation has not read, or nothing when the write may go ahead. | input: object | string |
| `adoptStagedCall` | Reads a call a backend already staged ({ id, kind, ...payload }) into the paused result; a kind the table does not know becomes the fallback kind. | fallbackKind: string | kind?: "needs_approval", reason?: string, pendingActionId?: string, pendingActionKind?: string |
| `describeStagedResult` | The proposal (id, kind, reason) of a staged result of one kind, with the reason read from the same table as adoptStagedCall. | kind: string | id?: string, kind?: string, reason?: string |

### Usage note

`stageProposedCalls(response, ports)` finds the calls of a model reply that must be staged for approval instead of run. `ports.tools` is the table of staging tools in lookup order (the first one proposed wins and the rest of the reply is not run); each has `configured`, `preflight` (a refusal the model sees), `execute` (a throw is a rejection the model can correct) and `describe` (id, kind, reason; a throw is an error of the turn). `adoptStaged` takes a call a backend staged itself. Returns `{ kind: 'paused', result }`, `{ kind: 'rejected', call, error }` or undefined.

`shellApprovalReason(command, cwd, mayLeaveWorkspace)` words the approval prompt of a shell command (with the extra warning when it may leave its working directory); `unreadWriteRefusal(input, ports)` is the tool error for a write over an existing file the conversation has not read.

## parts.tool_step_summaries

One readable line per tool call from a table the app supplies (tool name to summariser), the same on every surface and backend; a tool not in the table reads `Calling <tool>`. A second table says how a line reads once the turn is over. Also strips a tool-server prefix from a qualified tool name.

- **Import:** `@buildaharness/runtime`: `createToolStepSummaries`, `stripToolServerPrefix`
- **Types:** `ToolStepSummariser`, `ToolStepSummaries`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. No failure of its own.
- **Limits:** The words of each line are the app's table.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createToolStepSummaries` | The two line functions (under way, settled) over the app's tables. |  | ToolStepSummaries |
| `stripToolServerPrefix` | The bare tool name of a qualified one (`mcp__<server>__<tool>`); an unqualified name unchanged. | name: string, prefix?: string, separator?: string | string |

### Usage note

`createToolStepSummaries({ inProgress, settled?, fallback? })` gives `summarize(tool, input)` and `summarizeSettled(tool, input)` over tables of summarisers by tool name (an unknown tool reads `Calling <tool>`; a tool without a settled entry reads as it did under way). `stripToolServerPrefix(name, prefix?, separator?)` gives the bare name of an `mcp__<server>__<tool>` name.

## parts.tool_step_wiring

What a tool step reports while it runs: the step line before a call and a second line when the gate refused it, a trace and debug-log entry per call (the result cut at a limit), the call kept as a source, the outcome folded into the turn's live state; and the chat options for a backend that runs its own tool loop (its steps shown live, the gate before each read-only call, the calls answered on this side, each result reported back, a missing file a negative outcome rather than a fault).

- **Import:** `@buildaharness/runtime`: `createToolStepWiring`, `createBackendToolOptions`
- **Types:** `ToolStepWiring`, `ToolStepWiringPorts`, `ReportedToolStep`, `ToolCallTrace`, `ToolStepDebugEntry`, `ServedTools`, `BackendToolOptionsPorts`, `BackendToolOutcome`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. No failure of its own; a failing call is logged to the console and traced as failed.
- **Limits:** The gate, how a tool runs and what a source is are the app's. Which calls stage for approval is the app's staging step.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createToolStepWiring` | The step reports and the hooks of the tool loop, from the app's summary, trace, log, source and outcome ports. |  |  |
| `createBackendToolOptions` | The chat options for a backend with its own tool loop: gate, served tools, result report. |  |  |

### Usage note

`createToolStepWiring({ sessionId, onToolStep?, summarize, trace?, debugLog?, keepSource, recordOutcome?, logFailure?, debugChars? })` gives `reportStep(tool, input)`, `reportDenied(tool, input, reason)` (a second report of a call the gate refused) and the `hooks` the tool_loop part takes: a success is traced, logged (the result cut at `debugChars`, default 4000) and kept as a source; a failure is logged to the console and traced as failed; a refusal and a rejected staging trace as failed; an outcome goes to `recordOutcome` when there is one. `createBackendToolOptions({ model, onUsage, showSteps, wiring, gate, allows?, served, execute, keepSource, recordOutcome? })` gives the chat options for a backend that runs its own tool loop (claude-cli): its steps shown live, the gate before each read-only call (a refusal is reported, then denied), the `served` tool groups answered on this side (a group that is disabled, or a tool in no group, declines; only a group with `asSource` keeps a source), and each result reported back (a missing file is a negative outcome, not a fault). What a tool is, the gate and the trace event shapes beyond `tool_call` stay the app's. Held by `packages/aielia/src/agent-loop.differential.test.ts`.

## parts.tool_yield

Whether one web tool result was productive or a dead end, with no model call: the empty-search literal is always a dead end, anything else is productive (an app may pass a check of its own).

- **Import:** `@buildaharness/runtime`: `yieldOfToolResult`
- **Types:** `ToolYield`, `ToolYieldPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (ToolYieldPorts, required): The empty-search literal and the dead-end check.
- **Failure:** never. Pure: a refusal is a result.
- **Limits:** The literal and the markers are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `yieldOfToolResult` | productive or dead_end. | toolName: string, resultText: string | string |

### Usage note

`yieldOfToolResult(toolName, text, ports)` (`tool-yield.ts`) says whether a web tool result was productive or a dead end with no model call: the empty-search literal is always a dead end, anything else is productive. `ports.looksLikeDeadEnd` is an optional check an app may add; none ships.

## parts.transcript_index

A conversation that can be searched, and a summary of its older part. Every message added to `transcript:<session>` is also written as its own record `transcript-msg:<session>:<n>` (n from a persisted per-session counter, so a fold that shortens the transcript never makes a new index collide with an old one); a failed index write is reported and never loses the message. Search scores every key of the store once and keeps the message entries, across all sessions, so a small number of results is cut after the ranking. A backfill indexes conversations kept before the index existed, once per store. The summariser is the port a fold calls (`older messages -> text or null`) with one model-written implementation: one bounded call that is given the older messages as JSON (each long message shortened in the middle), keeps what a later question could depend on, and answers null on any failure so the fold cuts each message to a preview instead.

- **Import:** `@buildaharness/runtime`: `appendIndexedMessage`, `searchIndexedMessages`, `backfillMessageIndex`, `transcriptKey`, `transcriptMessageKey`, `transcriptCountKey`, `TRANSCRIPT_MESSAGE_PREFIX`, `TRANSCRIPT_PREFIX`, `MESSAGE_INDEX_BACKFILL_VERSION`, `MESSAGE_INDEX_BACKFILL_VERSION_KEY`, `summarizeOlderMessages`, `createSemanticSummarizer`, `shortenMiddle`, `SUMMARY_SYSTEM_PROMPT`, `SUMMARY_SCHEMA`
- **Types:** `IndexedMessage`, `TranscriptHit`, `TranscriptIndexOptions`, `Summarizer`, `SummarizerOptions`
- **Model calls:** 0-1. **Approval:** none. **Effects:** reversible; stores: `transcript:<session>`, `transcript-msg:<session>:<n>`, `transcript-msg-count:<session>` and `message-index-backfill-version`, through the store
- **Ports it needs:** `memory` (MemoryAdapter, required): Where the conversation and its index are kept.; `llm` (ILLMClient, required): The model that writes a summary.
- **Failure:** reports. An index write that fails is reported to the app's hook and swallowed; a search or backfill that fails gives no results or does nothing; a summary that cannot be written is null.
- **Limits:** The key layout is fixed (the app's stored data uses it). Which messages are older, when to fold, the wording of the summary heading, and whether a message is stored at all (an automatic nudge is not a user turn) are the app's or the fold's. Search is the store's own scoring. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `appendIndexedMessage` | Add a message to the conversation and index it. | sessionId: string, message: object |  |
| `searchIndexedMessages` | Ranked search over the indexed messages of every session. | query: string, topK?: number | array |
| `backfillMessageIndex` | Index the conversations kept before the index existed (once per store). |  |  |
| `summarizeOlderMessages` | One bounded model call that condenses the older messages of a long conversation; null on any failure. | older: array<object> | string |
| `createSemanticSummarizer` | The summariser as the port a fold takes. |  | Summarizer |

### Usage note

```ts
await appendIndexedMessage(memory, sessionId, { role: 'user', content })     // transcript:<session> += message; transcript-msg:<session>:<n> written
const hits = await searchIndexedMessages(memory, 'dentist', 10)               // ranked, across sessions
void backfillMessageIndex(memory)                                             // once per store, never awaited by a turn

const summarize = createSemanticSummarizer(llm, () => ({ model, onUsage }))   // the port a fold calls
const folded = await compactTranscriptSemantic(stored, summarize)            // null from it = each message cut to a preview
```

- **Keys:** `transcript:<s>` (the conversation, the one source of truth), `transcript-msg:<s>:<n>` (`{ sessionId, role, content, at }`), `transcript-msg-count:<s>` (the next `n`), `message-index-backfill-version`. `n` comes from the counter, not from the transcript length, because a fold shortens the transcript.
- **Best effort:** a failed index write goes to `onError` and is not thrown; a lost entry only costs search recall. A search the store fails gives no results.
- **Summariser:** one bounded call with the older messages as JSON (long ones shortened in the middle), `{ summary }` back, cut to 8000 characters; null on an error, an empty answer or an input over 80000 characters.
- **Not here:** which messages are older and when to fold (`compactTranscript*`), whether a message is stored at all, the flag that turns the summary on. Support in the four frameworks: missing.

## parts.turn_context

Blocks of context added to the system prompt of one turn: a note that says what the text is and how to treat it (data, not instructions), then the text; nothing when there is no text. A long text is cut with a line saying the rest is not shown, and a list is written as bullet lines. Records are written as an indented outline within a budget, top levels first, marked as outside content. An app's context sources for a turn are joined into one.

- **Import:** `@buildaharness/runtime`: `contextBlock`, `clipWithNote`, `bulletLines`, `renderOutline`, `joinContextSources`
- **Types:** `OutlineRules`, `TurnContextSource`, `TurnContextRequest`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure.
- **Limits:** Which blocks a turn has and what the notes say are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `contextBlock` | One block, or nothing without a body. | note: string, body?: string | string |
| `clipWithNote` | A text cut to a length with a line that says the rest is not shown. | text: string, max: number, note?: string | string |
| `bulletLines` | A list as bullet lines, or nothing when empty. | items: array<string> | string |
| `renderOutline` | Records as an indented outline within a budget, wrapped as outside content, with a line that counts what did not fit. | items: array | string |
| `joinContextSources` | Several context sources as one; a failing one adds nothing. |  | none |

### Usage note

`contextBlock(note, body)` is `\n\n[note]\nbody`, or nothing without a body; `clipWithNote(text, max, note?)` cuts a long text and says the rest is not shown; `bulletLines(items)` writes a list. `renderOutline(items, { label, children, budgetChars, moreNote? })` writes records as an indented outline wrapped as outside content, taking whole top levels first and counting what did not fit. A `TurnContextSource` is an app's own context for a turn (`captureContextSource` makes one from a capture port); `joinContextSources` joins several. The notes say what the text is and that it is data, not instructions.

## parts.turn_delivery

What happens to a finished turn result with the reply audit and its correction wired over the call: the sources it read join the session record, a forged action record is removed, the reply is logged, the audit may correct it once under a bounded budget (the correction runs under the same options marked as a correction, with a marker on the stream, and never replaces the reply unless it finished or paused for the person), next steps are proposed and folded into the usage, the spend is recorded, the post-turn hook runs unless the call resumed something by id, and the turn is closed in the trace. Also the best-effort bigger picture the next-step proposers get (earlier conversation, steps this turn, every goal thread).

- **Import:** `@buildaharness/runtime`: `createTurnDelivery`, `readNextStepContext`
- **Types:** `TurnDelivery`, `DeliveryCall`, `DeliveryOptions`, `DeliveryLogKind`, `DeliveryAuditInput`, `TurnDeliveryPorts`, `NextStepContextPorts`
- **Model calls:** 0 (the audit and the next-step call are the app's ports). **Approval:** none. **Effects:** reversible; stores: the session's source record, the debug log and the spend, through the ports
- **Failure:** reports. An error of a port goes out unchanged; a correction that throws or does not finish keeps the delivered reply with the audit notice; a failed context read gives an empty picture.
- **Limits:** What the audit reads, the wording of the log line, the next-step call and the post-turn hook are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createTurnDelivery` | The function that delivers a finished result for a call. |  | TurnDelivery |
| `readNextStepContext` | The bigger picture for the next-step proposers; empty when a read fails. | sessionId: string | NextStepContext |

### Usage note

`createTurnDelivery(ports)` returns `(result, { sessionId, userMessage, options, writesBefore }) => Promise<result>`: the shared delivery of a finished turn with the reply audit wired over the call. The sources it read join the session record, a forged action record is removed, the reply is logged, the audit may correct it once under a bounded budget (the correction runs under the call's options marked as a correction, `onToken` gets a marker line first, and a correction that throws or does not finish keeps the delivered reply with the notice), next steps are proposed and their usage folded in, the spend is recorded, the post-turn hook runs unless the call resumed something by id, and the turn is closed. `readNextStepContext(ports, sessionId, opts)` is the best-effort bigger picture for the next-step proposers (empty when a read fails). The audit's input, the log wording, the next-step call and the hook are the app's.

```ts
const deliver = createTurnDelivery({ sourcesRead, forgedRecord, replyLoggedEarly, log, replyLine, auditEnabled, audit, proposerKind, nextSteps, recordSpend, afterDelivered, traceEnd })
const result = await deliver(turnResult, { sessionId, userMessage, options, writesBefore })
```

## parts.turn_driver

The turn loop of a line-based surface, over ports. `createTurnDriver` runs one turn (begin, call the assistant, branch on the status): a staged action and a message-level approval through one approval prompt with "don't ask again", a whole-plan approval (approve, edit, trust, decide later, decline), the typed clarification questions (loop until submit, then resume by id), the recording of a finished turn and the reply shown streamed or whole. `createLineDispatcher` is the line side: the quit word, a bare 1/2/3 that runs a next-step option, the command lookup, the busy flag, the steering backstop and the queued-message notice.

- **Import:** `@buildaharness/runtime`: `createTurnDriver`, `createLineDispatcher`
- **Types:** `DriverSelectOption`, `DriverResult`, `DriverTurnRequest`, `DriverPresentation`, `DriverWording`, `DriverApprovalMemory`, `TurnDriverPorts`, `TurnDriver`, `LineDispatcherPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Ports it needs:** `ports` (TurnDriverPorts, required): Reading and writing, the assistant call, progress, approval memory and the app's wording and presentation of a result.
- **Failure:** reports. A failed turn is shown through `errorText` and the loop goes on. A decline, a left-pending plan and a closed input are outcomes, not errors. A port that throws in a prompt throws.
- **Limits:** It decides and sequences; the surface reads the line, draws, and writes to the process. The assistant, the wording, the trace, source, plan and usage types and the next-step formatter are the app's and are passed in.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createTurnDriver` | The loops of one turn: handleTurn, handleClarification, printPlanApproval, promptPlanEdits, handlePlanApprovalCommand and the next-step options the last turn offered. | planMarker: string, nonInteractiveDecline: boolean | TurnDriver |
| `createLineDispatcher` | dispatchOne (quit word, next-step pick, command lookup, turn with busy flag and steering backstop), routeMessage (queue a message that arrives during a turn when the goal graph is on) and isKnownCommand. |  | none |

### Usage note

What happens between a typed line and the text shown, for any line-based surface (a terminal REPL, a scripted run). `createTurnDriver(ports, planMarker, nonInteractiveDecline)` holds the sequencing of one turn: begin, run through `ports.runTurn`, then branch on the status. A staged action and a message-level approval go through one approval prompt (with "don't ask again" through `approvalMemory`); a whole-plan approval offers approve, edit, trust, decide later and decline; the typed clarification questions loop until submit and resume the paused turn by id; a finished turn is recorded in the session state and shown streamed or whole. `createLineDispatcher(ports)` is the line side: the quit word, a bare 1/2/3 that runs a next-step option, the slash-command lookup (own properties only), the busy flag, the steering backstop and the "queued" notice for a message that arrives during a turn.

```ts
const driver = createTurnDriver(
  { session, wording, say, write, sanitize, askSelect, askLine, inputUnavailable, runTurn, showProgress, clearProgress,
    showToolStep, approvalMemory, actionScope, messageScope, recordDeclinedRequest, present, price, formatNextSteps, errorText },
  '▌ ', false)
await driver.handleTurn('hello')
const { dispatchOne, routeMessage } = createLineDispatcher({ commands, isQuit, endSession, say, close, handleTurn: driver.handleTurn, driver, goalGraphEnabled, steering, logQueuedMessage, enqueue })
```

The surface supplies reading and writing, the assistant call, progress drawing, the approval memory and the app's wording and presentation of a result (`wording`, `present`, `errorText`). Trace, source, plan and usage types are type parameters or ports. No `node:*`, no DOM.

## parts.turn_entry

The start of a chat turn in its fixed order: reset, trace, the bookkeeping of a new message, the log lines, then the spend ceiling check; a turn that only continues one that already passed (a resume by id, the correction of a delivered reply) is not checked again, and a turn over the ceiling is a result of the app with its reason and no model call made. Also the stop signal of a fresh turn (a resume by id is not stopped by the call's signal), the options of the one automatic correction (every resume id cleared) and which results of a correction may replace the reply (finished, or paused for a person).

- **Import:** `@buildaharness/runtime`: `startTurn`, `turnSignal`, `correctionOptions`, `isAcceptedCorrection`
- **Types:** `StartTurnPorts`, `StartTurn`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. An error of a port goes out unchanged.
- **Limits:** The trace events, log lines, the spend figures and the refusal result are the app's, reached through ports. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `startTurn` | The start of a turn: admitted, or the refusal result. | options: object | admitted: boolean |
| `isAcceptedCorrection` | Whether a correction's result replaces the reply. | status: string | boolean |

### Usage note

`startTurn({ options, start, traceStart, startMessage, logUserMessage, logGateRetry, checkSpend, traceRefused, refused })` is the start of a chat turn in its fixed order: reset, trace, the bookkeeping of a new message (the correction budget is full again), the log lines, then the spend ceiling check. A call that continues a turn which already passed the check (a resume by id, the correction of a delivered reply) is not checked again. A turn over the ceiling comes back as `{ admitted: false, result }` (the app's own result for it), with no model call made. `turnSignal(options)` is the stop signal of a fresh turn (a resume by id is not stopped by it); `correctionOptions(options, sessionId)` the options of the one automatic correction (every resume id cleared); `isAcceptedCorrection(status)` whether a correction's result replaces the reply (finished, or paused for the person).

- **Outputs:** whether the turn is admitted, or its refusal result. **Effects:** only through the ports. **Failure:** an error of a port goes out unchanged. Support in the four frameworks: missing.

## parts.turn_entry_stages

The stage functions of a turn that decide before anything is read or drafted: the goal scope (only for a call that carries a steering channel), the resume of a staged action (the goal thread is finished once an approved action ended ok), of a staged clarification (one raised while drafting a plan, or an ordinary one whose validated answer may become the turn's message) and of a staged plan approval (a result, or a fall-through to the ordinary turn), plan drafting taking the turn while it is the session's exclusive mode, and the automatic entry into it for a plan-shaped message when the rollout switch is on and no plan is active.

- **Import:** `@buildaharness/runtime`: `createEntryStages`
- **Types:** `EntryStageOptions`, `EntryStageState`, `EntryStagePorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the plan, goal tree and transcript, through the ports
- **Failure:** reports. An error of a port goes out unchanged.
- **Limits:** The stores, the drafting calls and the wording are the app's. One turn at a time. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createEntryStages` | The six stage functions for the sequencer. |  |  |

### Usage note

`createEntryStages(ports)` returns the stage functions `goal_scope`, `resume_action`, `resume_clarification`, `resume_plan_approval`, `plan_mode` and `plan_gate` for `runTurnStages`. The goal thread is scheduled only for a call that carries a steering channel; a staged action, clarification (one raised while drafting a plan, or an ordinary one whose validated answer may become the turn's message) and plan approval resume by id; plan drafting takes the turn while it is the session's exclusive mode, and a plan-shaped message enters it when the rollout switch is on and no plan is active. The stores, the drafting calls and the wording are the app's, reached through ports that receive the turn's state.

## parts.turn_explain

What a user is told about a finished turn: /why (confidence, whether the reply was checked against what was read, the layers that fired in order, memory in the prompt), /layers (all 11), /sources, /steps and /plan, plus the plain-language names of the harness's nodes and layers. One function of the turn's data, so every surface reads the same.

- **Import:** `@buildaharness/runtime`: `createTurnExplainer`, `nodeDisplayName`, `nodeToLayer`, `buildWhyChain`, `verificationHealthLabel`, `answerClaimLabel`, `batchBudgetSummaryLine`, `LAYER_ORDER`, `LAYER_DISPLAY_NAME`, `LAYER_SHORT_CODE`, `EXPLAIN_COMMANDS`, `FAST_PATH_REASON`, `GENERIC_NO_TRACE_REASON`, `NO_DRAFTED_PLAN_BUT_GOAL_TASKS_TEXT`, `NO_PLAN_TEXT`, `NO_SOURCES_TEXT`, `NO_STEPS_TEXT`
- **Types:** `TurnExplainPorts`, `TraceLike`, `AnswerClaimLike`, `LayerSlug`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** The tool-step wording and the source-reliability rule are the app's (two ports). A fast-path turn has no trace and the text says so.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createTurnExplainer` | The five explainers and the bare-command dispatcher, bound to the app's tool-step wording and source-reliability rule. |  | none |
| `nodeDisplayName` | Short wording for a harness node id; an unknown id is returned as written. | node?: string | string |
| `verificationHealthLabel` | High confidence, Reasonably confident or Worth double-checking, from the lower of strength and feasibility. | strength: number, feasibility: number | string |

### Usage note

```ts
const explain = createTurnExplainer({ summarizeSettledToolStep, lowerConfidenceSourceLines })
explain.explainWhy(input); explain.explainLayers(input); explain.explainSources(input); explain.explainSteps(input); explain.explainPlan(input)
explain.explainCommand('/why', input)    // undefined for anything that is not a bare explain command
nodeDisplayName('gather_evidence')       // 'Gathering evidence'
```

- **Rule:** what a user is told about a finished turn is one function of data the turn produced, so the CLI and the chat app cannot drift. `/why` lists only the layers that fired, once each, in order; `/layers` lists all 11; the confidence buckets are plain language, never raw scores. A fast-path turn has no trace and says so.
- **Not here:** the app's tool-step wording and its source-reliability rule (the two ports). Node and layer names are the harness's.

## parts.turn_facts

The facts one turn gives: the classifier's stated facts when the model-inferred switch is on (each stamped with the turn's time and origin). The harness bridge and the memory writer call the same function, so both see the identical list.

- **Import:** `@buildaharness/runtime`: `buildTurnFactsWith`
- **Types:** `TurnFactsPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** caller. An error of a port goes out unchanged.
- **Limits:** The fact shape and the switch are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `buildTurnFactsWith` | The facts of the turn. | sessionId: string, statedFacts: array, policyEnabled?: boolean | array |

### Usage note

`buildTurnFactsWith(ports, sessionId, statedFacts, policyEnabled = true)` (`turn-facts.ts`) is the list of facts one turn gives: the classifier's stated facts, each with the turn's time and origin `turn:<sessionId>`, when the model-inferred switch is on (the layer policy's verdict unless a flag was set explicitly), else none. The harness bridge and the memory writer call it, so both see the identical list. No word pass runs on the message.

## parts.turn_guard

What surrounds one turn, whatever the turn does inside. Before the turn: the spend ceiling is asked, except for a turn that only continues one that already passed (a resume after an approval, a correction of a reply already given), and a refusal is a result with its reason, no model call made. Around the turn: a stop that ends it at once (the work is raced against the signal, a stopped turn's later model calls are refused by a gate that stays armed until its work ends, and the next turn waits for that work for a grace period before arming the gate again). After the turn: a bounded correction retry (a budget of tries, which findings earn one, and an attempt that may not replace what was already delivered: a throw or an unfinished result is reported and swallowed). Also adds up the usage of every call of a turn. Before the turn runs, the gate on a message: an unknown or high risk, or a request for several reminders at once, waits for a person; "don't ask again" covers only that exact message at that risk and is kept in memory only; an unclear request is asked about first (one bounded model call that fails open).

- **Import:** `@buildaharness/runtime`: `admitTurn`, `TurnGuard`, `createTurnGuard`, `createRetryBudget`, `mayRetry`, `attemptCorrection`, `sumUsage`, `STOPPED_TURN_GRACE_MS`, `evaluateMessageGate`, `canRememberApproval`, `scopeOfMessage`, `ApprovalMemory`, `checkAmbiguity`, `AMBIGUITY_CONTEXT_TURNS`, `classifyTurnEntry`, `appendNotice`, `cacheNote`, `replyLogLine`, `foldUsage`
- **Types:** `MessageGateDecision`, `ApprovalScope`, `AmbiguityCheck`, `TurnAdmission`, `TurnGuardHandlers`, `StartTurnWork`, `RetryBudget`, `CorrectionHooks`, `TurnEntryFields`, `TurnEntry`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A stop ends the turn with the app's stopped result; any other error of the turn is reported to the app's hook and rethrown unchanged. A failed correction never replaces the delivered answer. Throws: `TurnAbortedError`.
- **Limits:** The ceiling's figures, what the turn does, what a correction says, which findings ask for another try, and what is logged or traced for a stop or an error are the app's; the part orders the waiting, racing and counting only. One turn at a time per guard. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `admitTurn` | Whether a turn may start: an exempt turn always may; otherwise the check decides. | exempt: boolean | allowed: boolean, reason?: string |
| `createTurnGuard` | A guard for one app's turns (one at a time). `run(signal, body, { onStopped, onError })` runs the body with a function that starts the turn's work; its `gate` is handed to the model client wrapper. | graceMs?: number | TurnGuard |
| `createRetryBudget` | The tries left for correcting one message's reply: reset, remaining, take. | max: number, initial?: number | RetryBudget |
| `mayRetry` | Whether a finding earns a correction try: a first reply for any finding, a correction only when the finding asks for another try, never past the budget. | isCorrection: boolean, retryAgain: boolean, remaining: number | boolean |
| `attemptCorrection` | One correction attempt that may not replace what was delivered: the accepted result, or nothing (a throw or an unaccepted result goes to the hooks). |  |  |
| `sumUsage` | Usage records added together; nothing when none carried any. | parts: array<object> | inputTokens?: number, outputTokens?: number, costUsd?: number, cachedInputTokens?: number |
| `classifyTurnEntry` | What kind of entry a call into a turn is, from its own fields: a gate retry (the same message run again after a message-level approval), a new message (not logged or counted before), and whether it starts a fresh message for the correction budget. | pendingActionId?: string, pendingClarificationId?: string, planApprovalId?: string, approved?: boolean, auditRetry?: boolean | isGateRetry: boolean, isNewMessage: boolean, startsMessage: boolean |
| `appendNotice` | A notice added to one already there, on a separate line, or just the new one. | existing?: string, notice: string | string |
| `cacheNote` | The note on a log line that shows whether the backend reports prompt-cache hits; empty until a call reports cached tokens. | usage?: object | string |
| `replyLogLine` | The log line of a delivered turn: status, risk, cache note, text. | status: string, riskLevel?: string, usage?: object, text: string | string |
| `foldUsage` | The usage of extra calls added to a turn's own usage; absent stays absent until some call reports. | base?: object, extra: array<object> | inputTokens?: number, outputTokens?: number, costUsd?: number, cachedInputTokens?: number |

### Usage note

```ts
const guard = createTurnGuard()                      // guard.gate goes to gateLlmClient(client, guard.gate)
const admission = await admitTurn({ exempt: isResume, check: () => spendCheck(sessionId) })   // { allowed, reason? }
const result = await guard.run(signal, async (start) => {
  const out = await start(() => runTurn())           // raced against the signal
  return out
}, { onStopped: () => cancelledResult, onError: (err) => log(err) })
```

- **Spend check:** `admitTurn` does not ask the check for an exempt turn (a resume after an approval, a correction of a reply already given). A refusal is a result with its reason; no model call is made.
- **Stop:** a stopped turn ends at once with `onStopped()`; its work is left to finish, its later model calls are refused (the gate stays armed until the work ends), and the next `run` waits for it at most `STOPPED_TURN_GRACE_MS` (10 s, or the `createTurnGuard` argument). Any other error goes to `onError` and is rethrown unchanged.
- **Correction retry:** `createRetryBudget(max, initial?)` (`reset`, `remaining`, `take`), `mayRetry({ isCorrection, retryAgain, remaining })`, and `attemptCorrection(attempt, accept, { onThrew, onUnfinished })`, which returns the accepted result or nothing so the delivered answer stays.
- **Usage:** `sumUsage([...])` adds usage records, skipping missing ones; `foldUsage(base, extra)` adds extra calls to a turn's own usage.
- **Entry and log text:** `classifyTurnEntry` says from a call's own fields whether it is a gate retry, a new message or starts a fresh message for the correction budget; `appendNotice`, `cacheNote` and `replyLogLine` are the text helpers.
- **Not here:** the ceiling's figures, what the turn does, what a correction says, what is logged. One turn at a time per guard. Support in the four frameworks: missing.

## parts.turn_interpretation

How a turn reads its message and picks its tasks. Reading: the classification is made once (an audit retry inherits it), a medium-risk reminder request stores a record at once only when no tool loop will offer the reminder tool, a consequential request that names no specific action gets a question before anything is staged (the message-level gate is always checked, the tool-loop case only when the guard is on, never for an unknown risk or an explicit go-ahead), then the approval wait, else go on. Tasks: the message as one task, the decomposition when it is on, the active plan's steps (a question about the plan keeps the plan but runs one task; an abandon request drops it). Nothing is written to the transcript or traced here.

- **Import:** `@buildaharness/runtime`: `interpretIntentWithPorts`, `resolveTasksWithPorts`
- **Types:** `InterpretedClassification`, `TurnInterpretationOf`, `InterpretParams`, `InterpretPorts`, `ResolvedTasksOf`, `ResolveTaskItem`, `ResolveTasksPorts`
- **Model calls:** 0 (the classification and the ambiguity check are the app's ports). **Approval:** none. **Effects:** reversible; stores: a plan abandon and a reminder record, through the ports
- **Failure:** reports. An error of a port goes out unchanged.
- **Limits:** The classification, its fields beyond the few read here, the result shapes are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `interpretIntentWithPorts` | The decision for a message: question, approval or proceed. | params: object |  |
| `resolveTasksWithPorts` | The tasks a non-trivial turn runs. | params: object |  |

### Usage note

`interpretIntentWithPorts(params, ports)` reads a message at the start of a turn and returns one of four decisions, writing nothing and tracing nothing: `bypass` (a per-task plan cancel, handled before any classification so it spends no model call), `needs_question` (the request names no specific action, so a question is asked before anything is staged), `needs_approval` (the message-level gate) or `proceed`. A medium-risk reminder request stores a record at once only when no tool loop will offer the reminder tool; an explicit go-ahead is never re-questioned; an unknown risk (the classifier failed) stays on the approval gate. `resolveTasksWithPorts(params, ports)` says which tasks a non-trivial turn runs: the message as one task, the decomposition when it is on, the active plan's steps (a question about the plan keeps the plan but runs one task; an abandon request drops it), and a reframe of a single non-low task's description. The classification, the plan store, the results and their wording are the app's.

## parts.turn_ports

The three ports a turn's stages talk to, and the stage logic that needs only them. PlanPort (load, save, create a draft, abandon), GoalPort (load, empty, save) and SessionPort (append a message, plan-mode state, the rules the user stated for the session). Four helpers: choose the active goal thread and save the tree only when the choice switched; apply the rules a message lifts and states (lifted first so a rule restated in the same message survives; only the lasting ones are kept, all when the classifier did not say which) and return the rules in force; route a message to plan drafting while drafting is the exclusive mode; enter plan drafting on a plan-shaped message when plan mode is on and no plan is active. A helper returns the turn's result, or nothing when the ordinary pipeline carries on.

- **Import:** `@buildaharness/runtime`: `selectGoalScope`, `applyStandingConstraints`, `routeActivePlanMode`, `routePlanAutoEntry`
- **Types:** `PlanPort`, `GoalPort`, `SessionPort`, `SessionMessage`, `ConstraintClassification`, `DraftingAnswer`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the goal tree and the standing rules, through the ports
- **Ports it needs:** `goals` (GoalPort, required): The session's goal tree.; `session` (SessionPort, required): The conversation and per-session state.
- **Failure:** reports. A failing port call propagates to the app's turn guard; nothing is swallowed here.
- **Limits:** The adapters over the app's stores, the order of its stages and what each result looks like are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `selectGoalScope` | The active goal thread of a session; the tree is saved only when the selection switched. | sessionId: string | string |
| `applyStandingConstraints` | Records what a message lifts and states and returns the rules now in force. | sessionId: string, classification: object | array |
| `routeActivePlanMode` | The plan-mode stage: the drafting call takes every message while drafting is exclusive. | sessionId: string, threadId?: string |  |
| `routePlanAutoEntry` | The plan-gate stage: enter drafting on a plan-shaped message. | enabled: boolean, planActive: boolean, planShaped: boolean, sessionId: string, threadId?: string |  |

### Usage note

```ts
const goalThread = await selectGoalScope(goalPort, sessionId, selectActiveThread)          // saves the tree only when the choice switched
const inForce = await applyStandingConstraints(sessionPort, sessionId, classification)     // lift first, then record the lasting rules
const taken = await routeActivePlanMode({ session: sessionPort, sessionId, threadId, draft: () => loop.draftTurn(...) })
const entered = await routePlanAutoEntry({ enabled, planActive, planShaped, session: sessionPort, sessionId, threadId, onEntered, draft })
```

- **Ports:** `PlanPort<P>` (load, save, createDraft, abandon), `GoalPort<R>` (load, empty, save) and `SessionPort` (append a message, plan-mode state, standing rules). The record types are the app's; the ports need only the base fields.
- **Stages:** each helper returns the turn's result, or `undefined` when the ordinary pipeline carries on. A drafting call that answers `{ fallThrough: true }` is the same as `undefined`.
- **Rules:** a lifted rule goes before a stated one, so a rule restated in the same message survives; a classifier that omits `lastingConstraints` keeps every stated rule.
- **App side:** the adapters over its stores and the order of its stages.

## parts.turn_prepare_stage

What a turn gathers before the prompt is built, in a fixed order (the chat-held state of a writing app, the transcript, the facts, the reminders, the recall pointer, whether memory is off), then the system prompt from those blocks by the app's own composition. Also the stage that follows classification: the opt-in layers for the message (handed on first), the rules the user stated or lifted told to the model (this message's included), a message that only asks about the plan answered from its recorded state with the plan kept out of the run, and a stuck plan set aside unless the message carries it on (a plan question takes precedence).

- **Import:** `@buildaharness/runtime`: `runPrepareStage`, `runStandingRulesStage`
- **Types:** `PrepareStagePorts`, `PrepareStageResult`, `StandingRulesPorts`, `StandingRulesResult`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the session's standing rules, through the ports
- **Failure:** reports. An error of a port goes out unchanged.
- **Limits:** Which rules a message states, the wording of every block and the plan record are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runPrepareStage` | The transcript, facts and system prompt of a turn. |  |  |
| `runStandingRulesStage` | The text to append to the prompt and the plans kept out of the run. |  | promptAddition: string |

### Usage note

`runPrepareStage(ports)` reads, in a fixed order, the writer block, the transcript, the facts, the reminders, the recall pointer and whether memory is off, and builds the system prompt with the app's `compose`; it returns the transcript, facts, known fact keys, recall block and prompt. `runStandingRulesStage(ports)` resolves the opt-in layers (handed on before anything else is read), records and tells the model the rules the user stated or lifted, answers a message that only asks about the plan from its recorded state (the plan is kept out of the run), and sets a stuck plan aside unless the message carries it on; a plan question takes precedence over setting aside. It returns the text to append to the prompt and the plans. Which rules a message states, the wording of each block and the plan record are the app's.

## parts.turn_presentation

What every surface shows for a finished turn, decided once: a reply with its hints (sources, plan completion, notices, next steps) as data, an approval card for a staged action with its labels or for the message-level gate, a clarification (an escalation when it has no questions or id), a plan approval (an escalation when its id is missing), an escalation or a cancel, each with the reason there is no harness trace.

- **Import:** `@buildaharness/runtime`: `presentResult`
- **Types:** `PresentableResult`, `TurnHintsOf`, `PresentationOf`, `PresentationWording`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. Never throws.
- **Limits:** The wording and the shapes of questions, plan approvals and next steps are the app's (type parameters). Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `presentResult` | The presentation of a turn result. | result: object |  |

### Usage note

`presentResult(result, wording)` decides once what every surface shows for a finished turn: a reply with its hints as data, an approval card (an action with its labels, or the message gate), a clarification (falling back to an escalation when it has no questions or id), a plan approval (an escalation when its id is missing), an escalation or a cancel, each with the reason there is no harness trace. The wording (default reasons, labels, the no-trace sentences) is given as `PresentationWording`.

## parts.turn_result_assembly

The result of a turn that ends ok, assembled in one fixed order for each way it can end. A trivial turn writes the exchange, checks its facts and returns an empty but present trace, so the Why view still renders. A plan-pacing pause saves the plan's statuses first, lands the run's evidence on the goal thread, keeps the model's answer in the reply with the pacing question after it, and grounds the answer without the note. A finished run adds the stop note of a plan that stopped on a rejected step (unless the reply already says the task was not accomplished) and the unresolved-constraint note, writes the exchange, saves the plan only on this path so an aborted turn leaves it as it was, and grounds the full reply. An escalation records only the user message and shows the supervisor's question with its choices. The run's checkpoint or result is reduced to a view by the app; the stores, wording and claim shape are the app's ports.

- **Import:** `@buildaharness/runtime`: `assembleTrivialResult`, `assemblePausedResult`, `assembleSuccessResult`, `assembleEscalatedResult`
- **Types:** `RunView`, `ResultAssemblyPorts`, `AssembleBase`
- **Model calls:** 0 (the grounding call is the app's port). **Approval:** none. **Effects:** reversible; stores: the transcript, plan and goal tree, through the ports
- **Failure:** reports. An error of a port goes out unchanged.
- **Limits:** The result shapes, the stores and the wording of a note are the app's (type parameters). Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `assembleSuccessResult` | The result of a finished run. | p: object, run: object |  |
| `assemblePausedResult` | The result of a plan-pacing pause. | p: object, run: object |  |

### Usage note

`assembleTrivialResult`, `assemblePausedResult`, `assembleSuccessResult` and `assembleEscalatedResult` (`turn-result-assembly.ts`) build the result of a turn that ends ok (or escalates) in one fixed order, over the steps of `turn-results.ts`. A trivial turn writes the exchange and returns an empty but present trace. A pause saves the plan first, lands the run's evidence on the goal thread, keeps the shown answer and adds the pacing question, and grounds the answer without the note. A finished run adds the plan stop note (unless the reply already says the task was not accomplished) and a suffix, saves the plan only on that path, and grounds the full reply. An escalation records only the user message. The app reduces its checkpoint or run result to a `RunView` and supplies the ports (`ResultAssemblyPorts`: exchange, plan progress, goal sync, sources, risk state, stop note, claim builder, optional grounding).

## parts.turn_results

The steps every result of a turn shares, in their fixed order. The user message and the reply are written to the transcript, the session is told the reply is ready, then the message's facts are checked and the contradiction notice is built from what that found, so no path that returns a result can drop the signal. A plan's progress is saved and traced only when the turn ends or pauses. A plan-pacing pause keeps the reply already shown and adds the question of whether to go on. An escalation shows the supervisor's question with its choices, else the missing information, else the reason. A run's task evidence lands on the goal thread looked up by id (next steps proposed once, when the sync carries the thread to done; a failed proposal means none); the approval-pause entries never fail the turn.

- **Import:** `@buildaharness/runtime`: `recordExchange`, `savePlanProgress`, `pacingReply`, `escalationReason`, `syncGoalThreadEvidence`, `syncGoalThreadSafely`, `completeGoalThread`
- **Types:** `ExchangePorts`, `PlanProgressPorts`, `GoalSyncPorts`
- **Model calls:** 0 (the next-step call is the app's port). **Approval:** none. **Effects:** reversible; stores: the transcript, plan and goal tree, through the ports
- **Failure:** reports. An error of a port goes out unchanged, except in `syncGoalThreadSafely` and `completeGoalThread`, which report it and return.
- **Limits:** The result shapes, the stores and the wording of a notice are the app's. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `recordExchange` | Write the exchange, check the facts, return the contradiction notice. | input: object |  |
| `syncGoalThreadEvidence` | Land a run's tasks on the goal thread. | sessionId: string |  |

### Usage note

The steps every result of a turn shares. `recordExchange(ports, input)` writes the user message and the reply, signals the reply is ready, checks the message's facts and returns the contradiction notice, in that order. `savePlanProgress` saves a plan's progress and traces it. `pacingReply(reported, next)` is the reply and note of a plan-pacing stop. `escalationReason(blocker)` is the question with its choices, else the missing information, else the reason. `syncGoalThreadEvidence`, `syncGoalThreadSafely` and `completeGoalThread` land a run's task evidence on the goal thread looked up by id (next steps proposed once, when the sync carries the thread to done and a failed proposal means none; the safe entries report a failure through `failed` instead of throwing).

## parts.turn_sequencer

The order of one turn as data: a list of stages that run in order, each a function of the turn's working state that lets the next stage run or finishes the turn with its result (the early returns of a long turn function), with the statuses where a stage may stop to wait for a person. The design is checked first (every stage has a function and the reverse, ids are unique). An error goes out unchanged; a turn no stage finishes is an error. Also adds the usage of every model call of a turn, and puts together the system text of a turn from the app's instructions and short blocks that depend on the moment (a heading with one line per item, a block that follows a state, nothing when a block has nothing to say), and folds a long conversation (the oldest messages into one summary, the latest few kept whole, by the app's own summarizer or by a free preview of each).

- **Import:** `@buildaharness/runtime`: `runTurnStages`, `checkTurn`, `turnPauses`, `proceedTurn`, `finishTurn`, `addUsage`, `createUsageAccumulator`, `TurnSequencerError`, `listBlock`, `flagBlock`, `composeSystemText`, `DEFAULT_COMPACTION`, `SUMMARY_HEADER`, `compactTranscript`, `compactTranscriptSemantic`, `messagesAboutToBeCompacted`
- **Types:** `CompactionLimits`, `CompactionResult`, `TurnDesign`, `TurnStageSpec`, `TurnStageOutcome`, `TurnStageHandlers`, `TurnRun`, `UsageAccumulator`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A design that does not match its functions, or a turn no stage finishes, throws TurnSequencerError before or after the stages; an error of a stage is rethrown unchanged. Throws: `TurnSequencerError`.
- **Limits:** The stages and their working state are the app's; the part runs them in order and does nothing else (no tracing, no abort check between stages, no retry). Clean-up that must run on an error belongs inside the stage. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runTurnStages` | Run the stages in order until one finishes the turn. | design: object | result?: object, stage?: string, ran?: array<string> |
| `checkTurn` | What is wrong with a design and its functions. | design: object | array |
| `turnPauses` | The statuses at which a turn may stop to wait. | design: object | array |
| `proceedTurn` | A stage's answer: go on to the next stage. |  |  |
| `finishTurn` | A stage's answer: finish the turn with this result. |  |  |
| `addUsage` | A usage total plus one call's usage. | usage: object | inputTokens: number, outputTokens: number, costUsd?: number, cachedInputTokens?: number |
| `createUsageAccumulator` | A running usage total for one turn. |  | UsageAccumulator |

### Usage note

`runTurnStages(design, handlers, state)` runs `design.stages` (`{ id, pauses? }`) in order. Each handler is `async (state) => proceedTurn() | finishTurn(result)`; it may change `state` for later stages. An error is rethrown unchanged; a turn no stage finishes throws `TurnSequencerError`. `checkTurn` lists the mismatches between design and handlers (run first), `turnPauses` the statuses where a turn may wait.

- `createUsageAccumulator()` and `addUsage(base, usage)` add the usage of a turn's model calls (cost and cached tokens appear once reported).
- No tracing, abort check or retry between stages: clean-up that must run on an error belongs inside the stage. Support in the four frameworks: missing.

## parts.turn_stages

The stage bodies of a chat turn that need only ports. Classify: a plan cancel or a clarifying question is recorded as an ordinary exchange, an approval waits, each way traces its execution mode. Trivial fast path. Draft: a batch list or a flat tool loop, run to completion or handed to the harness as a proposer (not for a trivial turn), or one streamed answer after optional competing explanations; a loop that stopped becomes the result. Tasks: goal thread, decomposition or the active plan, step descriptions, shared answer. Harness: one run and the result for paused, finished, escalated with questions, escalated, or the tool loop stopping for approval (the cleanup runs last). Notes the harness hands back are collected and drained by a proposer; unconsumed steering goes back to the caller's channel. A tool loop that stopped is approved at once under the skip switch or for the running step of a trust-approved plan, never for a batch confirmation. Resume stages for a staged action, clarification and plan approval. Delivery: sources recorded and stripped, a forged action record removed, the reply logged, an audit that may correct it once, next steps, spend and the closing trace.

- **Import:** `@buildaharness/runtime`: `routeInterpretation`, `runTrivialStage`, `runDraftStage`, `TurnNotes`, `takeSteeringNotes`, `returnUnconsumedSteering`, `runTasksStage`, `runHarnessStage`, `deliverTurnResult`, `resolveLoopStop`, `runResumeActionStage`, `runResumeClarificationStage`, `runResumePlanApprovalStage`
- **Types:** `TurnProposerKind`, `TurnStageTraceEvent`, `TurnPlainStageTraceEvent`, `TurnStageLog`, `TurnInterpretation`, `TurnInterpretationPorts`, `TurnClassifyOutcome`, `TurnLoopOutcome`, `DraftLoopPort`, `DraftPlainPort`, `DraftStageInputs`, `DraftState`, `TurnNoteWording`, `LiveMessageChannel`, `SteeringPort`, `TasksStageInputs`, `TasksStageResult`, `HarnessStageInputs`, `DeliverableResult`, `DeliveryAuditOutcome`, `DeliveryPorts`, `LoopStop`, `LoopStopPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the transcript, goal tree and spend, through the ports
- **Failure:** reports. Nothing is swallowed here: an error of a port goes out unchanged, except where the description says a failure gives a safe answer.
- **Limits:** The tool loop, the harness, the model, the result builders, the wording of notes and what is logged are the app's, reached through ports; the part holds order and conditions only. One turn at a time. Exports to a framework do not carry it (support is missing).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `runDraftStage` | The first draft of a turn. |  |  |
| `runHarnessStage` | One harness run and its result. |  |  |
| `deliverTurnResult` | What happens to a finished result. |  |  |

### Usage note

`routeInterpretation`, `runTrivialStage`, `runDraftStage`, `runTasksStage`, `runHarnessStage`, `resolveLoopStop`, `runResume*Stage` and `deliverTurnResult` hold the order and conditions of a chat turn's stages; the tool loop, harness, model and result builders are ports. `TurnNotes` collects the harness's callbacks; `takeSteeringNotes` and `returnUnconsumedSteering` handle steering. Errors of a port go out unchanged; `runHarnessStage` always runs its cleanup last.

## parts.ui_prefs

Small helpers every screen of an app needs: a remembered on/off preference, an id remembered for the device (made and kept the first time), a fresh id, whether the person has ever chosen how to reach a model (nothing persisted, nothing pinned by a build value), and whole seconds as m:ss. The store is a key-value port that may throw; none of these throw.

- **Import:** `@buildaharness/runtime`: `readFlagPref`, `writeFlagPref`, `rememberedId`, `newId`, `isFirstRun`, `formatElapsed`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A store that throws reads as off or as no saved value, and writes nothing.
- **Limits:** Which keys a screen uses, and what counts as chosen, are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `readFlagPref` | A remembered preference: on only when stored as 1. | key: string | boolean |
| `writeFlagPref` | Remember a preference as 1 or 0. | key: string, value: boolean | none |
| `rememberedId` | The id kept under a key, made and kept the first time. | key: string | string |
| `newId` | A fresh id. |  | string |
| `isFirstRun` | True when none of the chosen keys is persisted and none of the pinned keys is pinned. | persisted: any, pinned: any, chosenKeys: array<string>, pinnedKeys: array<string> | boolean |
| `formatElapsed` | Whole seconds as m:ss. | seconds: number | string |

### Usage note

```ts
writeFlagPref(localStorage, 'app.drawer.open', true)    // stored as '1'
readFlagPref(localStorage, 'app.drawer.open')           // true; a failing store reads as false
const id = rememberedId(localStorage, 'app.sessionId')  // made once, kept
isFirstRun(persisted, pinned, ['llmBackend', 'apiKey'], ['llmBackend', 'proxyUrl'])   // never chosen and nothing pinned
formatElapsed(65)                                        // '1:05'
```

- **Outputs:** a boolean, an id, a clock text.
- **Effects:** reads and writes the key-value store the app gives it.
- **Failure:** none reaches the caller; a failing store reads as off, or gives a fresh id each time.

## parts.undo_requests

Reads what an undo asks before anything is undone. `/undo-action` with no id lists the revertible effects, with an id stages a revert of that one through the ordinary approval. Before undoing the last turn, an empty transcript has nothing to undo, and a transcript whose last message is not the assistant's is a turn still waiting for approval.

- **Import:** `@buildaharness/runtime`: `parseUndoActionCommand`, `planUndo`
- **Types:** `UndoActionCommand`, `UndoRequestPlan`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Limits:** The notices shown for each outcome, and the undo itself (the change log), are the app's and the change_log part's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `parseUndoActionCommand` | List when there is no argument, stage the first argument otherwise. | args: array<string> | kind: string, id?: string |
| `planUndo` | Whether the last turn can be undone and whether it was still waiting for approval, from the transcript before the undo. | transcriptBefore: array<object> | nothingToUndo: boolean, wasPendingApproval?: boolean |

### Usage note

`parseUndoActionCommand(args)` gives `{ kind: 'list' }` with no argument and `{ kind: 'stage', id }` for the first one; the staged revert then goes through the ordinary approval. `planUndo(transcriptBefore)` says `{ nothingToUndo: true }` for an empty transcript and otherwise whether the turn was still waiting for approval (its last message is not the assistant's). The notices shown, and the undo itself, are the app's (see the change log).

## parts.url_provenance

Remembers which URLs the user typed, for a host that lets only those be fetched.

- **Import:** `@buildaharness/runtime/web`: `createUrlProvenance`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createUrlProvenance` | The memory. |  |  |
| `createUrlProvenance` | Note the URLs of the user's text. | userText: string |  |
| `createUrlProvenance` | Did the user type it? | url: string | boolean |

## parts.user_urls

The web addresses a person typed themselves, kept so that only these (and the ones a search returned) may be turned into a fetch capability through a signing proxy: the model cannot fetch an address it invented or lifted from untrusted page text. Remembers http and https addresses in a message without the sentence punctuation that trails them; keeps the newest 500.

- **Import:** `@buildaharness/runtime`: `createUserUrlRegistry`, `MAX_REMEMBERED_URLS`
- **Types:** `UserUrlRegistry`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Limits:** In memory, per registry; a restart forgets them. An address that does not parse is ignored.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createUserUrlRegistry` | A registry that keeps the newest `max` addresses. | max?: number | UserUrlRegistry |
| `createUserUrlRegistry` | Record every http(s) address found in a message the person typed. | text: string |  |
| `createUserUrlRegistry` | Whether this address, normalised, was typed by the person. | url: string | boolean |

### Usage note

`createUserUrlRegistry(max)` remembers the http and https addresses in what a person typed (`remember(text)`, without trailing sentence punctuation) and says whether one was typed by them (`has(url)`, after normalising). The newest `max` (500) are kept. Use it with `createProxyWebTools`, so the proxy grants only addresses the person typed.

## parts.version_change

What changed between two versions of a text, read from the words and the metadata of each: lines added and removed, the headings of the sections whose text changed, how many claims changed their shown status and how many sources were added, changed or removed. Short enough for one line of a history; the first version has nothing to compare with. No model.

- **Import:** `@buildaharness/runtime`: `summarizeVersionChange`, `compareClaimStatuses`, `compareSources`
- **Types:** `VersionChangeSide`, `VersionChangeSummary`, `ClaimStatusChange`, `SourceChange`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Pure: two versions in, a summary out.
- **Limits:** Sections are matched by heading, so a renamed section reads as one removed and one added. Claims are matched by their quote.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `summarizeVersionChange` | The change from one version to the next as counts and the headings of changed sections; the first version (no `from`) is marked first. | from?: any, to: any | first: boolean, added: number, removed: number, sections: array<string>, claims: number, sources: number |
| `compareClaimStatuses` | The factual claims whose shown status changed, appeared or went, by their quote. | from: any, to: any | array |
| `compareSources` | The sources added, changed (another fingerprint) or removed, by id. | from: any, to: any | array |

### Usage note

`summarizeVersionChange(from, to)` is what changed since the version before, short enough for one history line: `{ first, added, removed, sections, claims, sources }` (lines added and removed, headings of sections whose text changed, claims whose shown status changed, sources added, changed or removed). `from` is undefined for the first version. `compareClaimStatuses` and `compareSources` give the lists the counts come from. Sections are matched by heading, claims by their quote, sources by id. Pure; no model.

## parts.versioned_format

A stored format with a version number: reads a stored value, runs the app's upgrade steps in order up to the current version, refuses a version newer than the app knows with a reason that says to update, keeps fields it does not know, and never loads partly. Repairs that belong to one version run after the check and are safe to run again.

- **Import:** `@buildaharness/runtime`: `defineFormat`
- **Types:** `Format`, `FormatDefinition`, `FormatRead`, `FormatSchema`, `FormatMessages`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. read returns ok false with a code and a reason for something that is not an object, has no version, is newer than the app, fails the check, or whose step throws or is missing; it never throws on bad data and never returns part of a value. Statuses: `not_object`, `no_version`, `newer`, `damaged`, `step_failed`, `missing_step`.
- **Limits:** It reads one value; where the value is kept and how its folder or key is laid out is the app's. Exports to a framework do not carry stored formats.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `defineFormat` | Define a format: its name, the current version, the check, the upgrade steps and the repairs. | name: string, current: number, versionField?: string | Format |
| `defineFormat` | Read a stored value: the value, the version it had and whether it was upgraded, or a reason it was refused. | raw: any | ok: boolean, value?: any, from?: number, migrated?: boolean, reason?: string, code?: "not_object" \| "no_version" \| "newer" \| "damaged" \| "step_failed" \| "missing_step" |
| `defineFormat` | Plain JSON of a value, stamped with the current version. | value: any | none |

### Usage note

```ts
const articleFormat = defineFormat({ name: 'metadata file', current: 2, schema: MetaSchema, steps: { 1: (raw) => ({ ...raw, tags: [] }) }, settle: [repairIds] })
const read = articleFormat.read(JSON.parse(text))   // { ok: true, value, from, migrated } or { ok: false, code, reason }
const json = articleFormat.write(value)             // plain JSON stamped with the current version
```

- **Order:** steps run on the raw value, version by version (`steps[n]` turns n into n+1), then the schema checks it, then the `settle` repairs run. Repairs belong to the current version, must be safe to run again, and never change the version.
- **Refuses, never partial:** not an object, no version, a version newer than `current` ("Update the app to open it"), a failed check (names the field), a throwing or missing step. Nothing throws on bad data.
- **Unknown fields** are kept unless `keepUnknown: false` (an app whose stored form has always dropped them keeps that).
- `olderWithoutStep: 'accept'` reads an older version that has no step as it is, keeping its stored version; the default refuses it.
- `messages` replaces the wording of any refusal, so an app keeps the sentences its tests pin.

## parts.versions

Saved versions of a text (snapshots): add one under retention rules (a kind of snapshot and how many of the newest to keep; published ones are kept for ever), restore an older one after saving the present state first, rename, and the line, word and display diffs between texts. Restoring may wait for an approval (a feature, off by default) that shows the version and is bound to the text it will replace.

- **Import:** `@buildaharness/runtime`: `addSnapshot`, `restoreVersion`, `relabelSnapshot`, `freezeDeep`, `frozenCopy`, `stageRestore`, `restoreApproved`, `RESTORE_NEEDS_APPROVAL`, `diffLines`, `isLargeChange`, `inlineDiff`, `diffForDisplay`
- **Types:** `RetentionRule`, `RestoreResult`, `StagedRestore`, `DiffLine`, `InlinePart`, `DisplayLine`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** reports. A version that does not exist is a result with a reason; nothing throws.
- **Limits:** Pure: lists go in and come out; the app stores them and decides what a snapshot holds and what carries over on a restore. The approval of a restore is the app's, bound to the staged fingerprint; the feature RESTORE_NEEDS_APPROVAL is off unless the person turns it on.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `addSnapshot` | Add a snapshot, then drop for each rule the oldest matching ones beyond its maximum; a snapshot no rule matches is kept. |  | array |
| `restoreVersion` | Make an older snapshot the working state; the present state is added first as a snapshot the app made, under the same retention. | index: number | ok: boolean, working?: any, list?: array, from?: any, reason?: string |
| `relabelSnapshot` | Change a snapshot's label; empty removes it. | index: number, label: string | ok: boolean, list?: array, reason?: string |
| `stageRestore` | What an approval of a restore shows and signs: the version and a fingerprint bound to it and to the present text. | index: number, presentText: string | ok: boolean, staged?: object, reason?: string |
| `restoreApproved` | True only when the fingerprint is the one staged for this version and this present text. | index: number, presentText: string, fingerprint?: string | boolean |
| `diffLines` | Line diff of two texts by longest common subsequence. | before: string, after: string | array |
| `isLargeChange` | True when at least 5 lines changed and 40% of the longer text. | before: string, after: string | boolean |
| `inlineDiff` | The words of a line changed into the words of another, or nothing when they have too little in common. | before: string, after: string | array |

### Usage note

Saved versions of a text. `addSnapshot(list, snapshot, rules)` adds one and drops, for each `RetentionRule { match, max }`, the oldest matching ones beyond `max`; a snapshot no rule matches (a published one) is kept for ever. `restoreVersion(list, index, { present, rules, restore })` makes an older snapshot the working state: the app builds `present` (the state now, labelled by the app) and says in `restore` what carries over; `present` is added first under the same retention, nothing is rewritten, and an unknown index is `{ ok: false, reason: 'No version N.' }`. `relabelSnapshot`, `freezeDeep` and `frozenCopy` (a snapshot cannot change afterwards). `diffLines`, `isLargeChange` (5 changed lines and 40% of the longer text), `inlineDiff` and `diffForDisplay` are the text diffs. Restore approval: the feature `RESTORE_NEEDS_APPROVAL` (`restoreNeedsApproval`, default off); when the app turns it on, `stageRestore(list, index, presentText)` gives what to show and a fingerprint bound to the version and the text it will replace, and `restoreApproved(...)` is true only for that fingerprint. What a snapshot holds is the app's type. Stored form is the app's; Write keeps its `versions/NNNN.json`.

## parts.view_state

State a screen subscribes to: a store with `subscribe` and `getSnapshot` (the shape React and Ink take) that tells its listeners on every `set`, and the classing of a block of captured output as error, plan, assistant, tool or system from the prefixes the app gives.

- **Import:** `@buildaharness/runtime`: `SettableViewStore`, `createViewStore`, `classifyLogBlock`, `stripLeadingLabel`, `createThrottledSink`
- **Types:** `ViewStore`, `LineKind`, `LineClassRules`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Cannot fail on typed input; a listener that throws throws from `set`.
- **Limits:** The app's own state (which lines exist, when a turn starts) is its own; this is the store and the class rule.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createViewStore` | A store holding one value. |  | SettableViewStore |
| `createViewStore` | Replace the value and tell every listener. |  |  |
| `classifyLogBlock` | The kind of a merged output block: standard error is `error`; a plan marker `plan`; an open stream or the assistant label `assistant`; a tool prefix `tool`; else `system`. | mergedText: string, streamedReplyWasOpen: boolean, stream: "stdout" \| "stderr" | string |
| `stripLeadingLabel` | The text without a leading label, the blank line before it and the white space after it (one space only with `spaceAfter: "one"`). | text: string, label: string, spaceAfter?: "one" \| "all" | string |
| `createThrottledSink` | Shows the newest value of something that arrives faster than a screen should redraw (the words of a streaming answer, a draft as it grows) at most once per interval (default 80 ms): the first value starts a timer, later ones replace it (or, with `merge`, are added to it), and `show` gets the value as it is when the timer fires. `end` drops a pending show. Gives `push` and `end`. |  | none |

### Usage note

```ts
class StatusBridge extends SettableViewStore<string[]> { constructor() { super([]) } }
useSyncExternalStore(store.subscribe, store.getSnapshot)
const kind = classifyLogBlock(text, streamOpen, 'stdout', { planPrefix, assistantPrefix: 'Aielia>', toolPrefixes })
```

- **Rule:** `stderr` is `error`; then plan prefix, then an open stream or the assistant label, then a tool prefix, else `system`. `stripLeadingLabel` removes a label and the blank line before it.
- **Effects:** `set` tells every listener, once each. **Failure:** a listener that throws throws from `set`.

## parts.view_text

Text a screen draws: a local timestamp ("today 09:35", "yesterday", "6 Oct 2026"), markdown stripped from a snippet, a clip at a word boundary, a search snippet around the first query word, query words marked as segments, the liveness label ("Thinking…", "Working… 42s") and a file name with a safe timestamp.

- **Import:** `@buildaharness/runtime`: `formatTimestamp`, `stripMarkdown`, `clipAtWord`, `highlightSegments`, `searchSnippet`, `formatLivenessLabel`, `timestampedFileName`, `LIVENESS_COUNTER_AFTER_S`
- **Types:** `TextSegment`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input; a bad date is returned unchanged.
- **Limits:** Strings in, strings out; the wording of a surface (labels, names of roles) is its own. `formatTimestamp` uses the local time zone.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `formatTimestamp` | A local timestamp for a list row; a value that is not a date comes back unchanged. | iso: string | string |
| `stripMarkdown` | Plain text from markdown: table pipes, emphasis markers, backticks and heading hashes dropped, white space collapsed. | text: string | string |
| `clipAtWord` | The text cut at a word boundary within `max` characters, with an ellipsis when cut. | text: string, max: number | string |
| `highlightSegments` | The content split into segments, those that equal a query word (lowercase letters and digits) marked. | content: string, query: string | array |
| `searchSnippet` | A one-line snippet around the first query word of a long text. | content: string, query: string, maxLen?: number | string |
| `formatLivenessLabel` | The label of a running turn: "Thinking…" or "Working…" at first, "Working… 42s" once the wait passes three seconds. | elapsedMs: number, hasProgress: boolean | string |
| `timestampedFileName` | A file name `<prefix>-<time>.<extension>` with colons and dots of the time written as dashes. | prefix: string, extension: string | string |

### Usage note

```ts
formatTimestamp(message.date)                 // "today 09:35", "yesterday", "6 Oct 2026"; a bad value comes back unchanged
searchSnippet(hit.content, query)             // one line around the first query word
highlightSegments(hit.content, query)         // [{ text, match }]: draw the matches bold or marked
clipAtWord(stripMarkdown(text), 200)
formatLivenessLabel(Date.now() - since, hasProgress)   // "Thinking…", "Working… 42s"
timestampedFileName('transcript', 'md')       // "transcript-2026-10-07T12-34-56-789Z.md"
```

- **Effects:** none. **Failure:** none. `formatTimestamp` uses the local time zone.
- **Not covered:** the words of a surface (role names, labels) stay with the app.

## parts.web_address

Checks that a URL points to a public address.

- **Import:** `@buildaharness/runtime/web`: `assertPublicHttpUrl`, `isPrivateAddress`, `isLiteralIpAddress`, `isLoopbackName`, `stripBrackets`, `PrivateNetworkTargetError`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: DNS
- **Ports it needs:** `resolve` (DnsResolver, required): DNS.
- **Failure:** closed. Throws for a refused target. Throws: `PrivateNetworkTargetError`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `assertPublicHttpUrl` | Throw unless public. | url: string |  |
| `isPrivateAddress` | Is an IP address private? | ip: string | boolean |

## parts.web_html

HTML as markdown, and the title of a page.

- **Import:** `@buildaharness/runtime/web`: `htmlToMarkdown`, `htmlTitle`, `looksLikeHtml`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Outside text:** [{"field":"(value)","wrapped":false}]
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `htmlToMarkdown` | Convert. | html: string | string |
| `htmlTitle` | The title. | html: string | string |
| `looksLikeHtml` | Is it HTML? | text: string | boolean |

## parts.web_tools

Web search and page fetch as two tools, with the address check on every redirect and size and type limits.

- **Import:** `@buildaharness/runtime/web`: `createWebTools`, `braveSearch`, `fetchTextSafely`, `formatSearchResults`, `WEB_SEARCH_TOOL`, `FETCH_URL_TOOL`, `WEB_TOOLS`, `MAX_FETCH_CHARS`, `MAX_REDIRECTS`, `UnsupportedContentTypeError`, `UpstreamServerError`
- **Types:** `WebSearchResult`, `WebToolsOptions`, `BraveSearchOptions`, `FetchTextSafelyOptions`, `FetchTextSafelyResult`
- **Model calls:** 0. **Approval:** none. **Effects:** read; network: public http and https addresses on ports 80 and 443; api.search.brave.com for braveSearch
- **Ports it needs:** `resolve` (DnsResolver, required): DNS; nodes have no port for it.; `fetch` (fetch, optional): Transport; a Node host passes the pinned one.
- **Failure:** closed. A private or refused target, a wrong content type, an HTTP 5xx, a timeout and too many redirects all throw. A 4xx page is content. Throws: `PrivateNetworkTargetError`, `UnsupportedContentTypeError`, `UpstreamServerError`, `Error`.
- **Outside text:** [{"field":"(value)","wrapped":false}]
- **Limits:** Results are raw outside text: wrap before a model reads them. A query or URL sends data off the machine, which `read` does not say.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createWebTools` | The tools web_search and fetch_url. | userAgent?: string |  |
| `createWebTools` | Run one tool; the input holds `query` or `url`. | name: string, input: object | string |
| `braveSearch` | Search through the Brave API. | query: string, apiKey: string, maxResults?: number | array |
| `fetchTextSafely` | Fetch one page as text. | url: string, userAgent?: string, maxBytes?: number, maxChars?: number, maxRedirects?: number, allowedContentTypes?: array<string>, timeoutMs?: number | text?: string, finalUrl?: string, status?: number, truncated?: boolean |

## parts.work_progress

What to show while a job runs: a checklist, the running time and the newest results.

- **Import:** `@buildaharness/runtime`: `checklistAt`, `stageSentence`, `elapsedText`, `recentResults`
- **Types:** `WorkPlan`, `ChecklistItem`, `StepState`, `ResultLine`, `ResultTone`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `checklistAt` | The checklist. | plan: object, current: number | array |
| `stageSentence` | The current stage. | plan: object, current: number | string |
| `elapsedText` | A running time. | ms: number, after?: number | string |
| `recentResults` | The newest lines. | lines: array<object>, line: object, keep?: number | array |

### Usage note

```ts
const runner = createJobRunner({ spend: meter, activity: createActivityLog(store, 'app:activity'), pending: { store, key: 'app:pending' } })
const job = runner.start('verify', async (ctx) => {
  for (const [i, claim] of claims.entries()) {
    ctx.checkpoint()
    ctx.progress({ kind: 'count', label: 'Checking', done: i, total: claims.length })
    await check(claim, ctx.signal)
  }
}, { label: 'Check claims' })
job.subscribe(render)
job.stop('soft')                   // or 'hard'
const outcome = await job.done     // 'done' | 'stopped' | 'failed', with ms, usd, calls; never rejects
```

- **Stop:** `soft` ends at the next `checkpoint`. `hard` also aborts `signal` and ends the wait at once; the work may still finish, its reports are dropped and its next `checkpoint` throws. With `onHardStop: 'wait'` a hard stop aborts the signal but waits for the work.
- **Done despite a stop:** `stopRequested` is true.
- **Records:** kind, end, time and cost only; never the label or an error. `job.recorded` resolves when written. A failed write never fails the job.
- **Interrupted:** `interrupted()` names a job that never ended; `clearInterrupted()` once told. Another open window's running job looks interrupted. The marker holds the label.
- **Cost:** the difference of two spend readings, so jobs running together count each other's calls.
- **Also:** `summarizeActivity`, `activityReport`, `typicalMs`, `usuallyText`, `checklistAt`, `stageSentence`, `elapsedText`, `recentResults`. Resuming work is not covered.

## parts.workspace_path

Keeps a path inside a workspace folder, as text and after following links.

- **Import:** `@buildaharness/runtime`: `resolveInWorkspace`, `assertRealPathInWorkspace`, `PathOutsideWorkspaceError`, `workspaceRelative`
- **Model calls:** 0. **Approval:** none. **Effects:** read; stores: file system paths
- **Ports it needs:** `backend` (FsBackend, optional): For the link check.
- **Failure:** closed. Throws on a path outside the root or one that cannot be followed. The link check does nothing on a backend without realpath. Throws: `PathOutsideWorkspaceError`.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `workspaceRelative` | A path in one comparable form: relative to the root, no leading ./ or /. | workspaceRoot: string, requestedPath: string | string |
| `resolveInWorkspace` | Resolve against the root. | workspaceRoot: string, requestedPath: string | string |
| `assertRealPathInWorkspace` | Check where links lead. | workspaceRoot: string, resolvedPath: string |  |

## parts.wrap_untrusted

Marks outside text as data for a model: tags around it, tags inside it neutralised, and a warning in front of flagged text.

- **Import:** `@buildaharness/runtime`: `wrapUntrusted`, `defangUntrustedTags`, `withInjectionWarning`, `warnedText`, `UNTRUSTED_TAG`, `UNTRUSTED_CONTENT_PROMPT`
- **Types:** `InjectionDetection`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. No failure of its own.
- **Outside text:** [{"field":"(value)","wrapped":true}]
- **Limits:** Only wrapUntrusted wraps; the other two return unwrapped text. The wrapper does nothing unless the system prompt explains the tags, and is no guarantee.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `wrapUntrusted` | Wrap text. | text: string | string |
| `defangUntrustedTags` | Only neutralise tags inside the text. | text: string | string |
| `withInjectionWarning` | Prefix a warning when flagged. | text: string, detection: object | string |

### Usage note

```ts
const injection = await judgeInjection(page, client, { onUnusable: { failOpen: () => ({ flagged: false }) } })
const forModel = wrapUntrusted(withInjectionWarning(page, injection))
```

- `wrapUntrusted(text)` puts the text between `<untrusted_external_content>` tags and neutralises any such tag inside it. `defangUntrustedTags(text)` does only the second. Cannot fail.
- Tell the model what the tags mean: put `UNTRUSTED_CONTENT_PROMPT`, or your own wording, in its system prompt. The wrapper alone does nothing, and neither is a guarantee: an effect proposed after reading outside text still needs its own check.
- `judgeInjection(text, client, { onUnusable, model?, onUsage?, signal? })` is one model call. No word lists. An answer without a boolean `flagged` is unusable. It reports only.
- `withInjectionWarning(text, detection)` prefixes a warning to flagged text; the text is kept.

###### May a model read this

```ts
const input = buildModelInput(
  message,
  (m) => (allowed(m) ? { ok: true } : { ok: false, reason: 'excluded' }),
  (m) => `Subject: ${m.subject}\n\n${m.body}`,
)
if (input.ok) prompt.push(input.text)   // already wrapped
```

A refused item is never rendered and yields no text. A gate or renderer that throws propagates. The gate is synchronous: load stored settings first. The part guards only what goes through it; an app that wants a single choke point enforces that itself (Aielia Email does, with a source-scan test).

## parts.write_article_actions

The small actions of the Write screen that are a sequence over ports: make an article with a heading of its own name and open it, rename it with the current name offered, choose a folder and say how many files it holds, add one of its files as a source and place it, detach a repository, add a comment or a source (a link, or the passage itself) to the selected text, add a source (reading a web page) and place it (tied to the selected text, else the claims it may bear on are proposed), open a saved version to view or compare, read the style from the text and say what was filled, and grow, shrink and double-click the selection by text units (pure steps over the stack of earlier selections).

- **Import:** `@buildaharness/runtime`: `createArticleNamed`, `createArticleFlow`, `renameArticleFlow`, `pickFolderFlow`, `useFolderFileFlow`, `removeRepoFlow`, `addNoteFlow`, `placeSourceFlow`, `addSourceAndPlaceFlow`, `openVersionFlow`, `deriveStyleFlow`, `growSelectionStep`, `shrinkSelectionStep`, `doubleClickSelectionStep`
- **Types:** `PlaceSourcePorts`, `CreateArticlePorts`, `FolderPick`, `ArticleNoteKind`, `GrowthEntry`, `ExpandSelection`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the ports write: the article, its sources and versions, the chat and the banner
- **Failure:** never. A port that fails passes its failure on; each action that needs an open article says so in the chat.
- **Limits:** The React state, the dialogs, the text box and the JSX are the screen's; the article service behind the ports is the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

Small sequences of the Write screen over ports. `createArticleNamed` / `createArticleFlow` (a heading of the article's own name, opened), `renameArticleFlow`, `pickFolderFlow`, `useFolderFileFlow`, `removeRepoFlow`, `addNoteFlow` (a comment, a link as a web source, or the passage), `addSourceAndPlaceFlow` / `placeSourceFlow` (read a web source, then tie it to the selection or propose the claims it bears on), `openVersionFlow` (view, or compare after saving the draft), `deriveStyleFlow`. The selection steps are pure: `growSelectionStep(expand, text, now, stack)` (`whole` when the whole article is selected, else the new range and unit with the old range pushed), `shrinkSelectionStep(stack)` and `doubleClickSelectionStep(expand, text, at, pressedFrom, stack)` (the sentence, then larger units up to just below the whole article, then the sentence again). The caller keeps the stack and applies the returned selection.

## parts.write_article_jobs

The article jobs the Write chat starts, over ports for the screen's setters and the article service: verify the claims (web or only the attached repositories) with the chat's model, check the claims against their sources, fill in the style sheet and links from the text, publish a frozen snapshot (reading sources and the folder again when the writer allows it) and export the article (the host's save, else a download). Each says what came of it in the chat, tells a stop from a failure, and asks for an open article first.

- **Import:** `@buildaharness/runtime`: `verifyFromChatFlow`, `checkFromChatFlow`, `prepareFromText`, `prepareFromChatFlow`, `publishFlow`, `exportArticleFlow`
- **Types:** `ArticleJobStep`, `ArticleJobScreen`, `VerifyChatPorts`, `VerifyReportShape`, `CheckChatPorts`, `CheckOutcomeShape`, `PrepareTextPorts`, `PrepareChatPorts`, `PrepareMetaShape`, `PublishPorts`, `ExportPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the ports write: the article, its versions, the sources and the chat
- **Failure:** never. A failure inside a chat job is said in the chat; a stop passes through as TurnAbortedError.
- **Limits:** The React state, the dialogs, the download link and the JSX are the screen's; the article service behind the ports, the report wording that names this app's claim types and the failure hints are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

What the Write chat starts, over ports (the screen's setters and the article service); the order of calls and what is said are here.

- `verifyFromChatFlow(ports, repoOnly, said)`: says the writer's line (none for `null`), asks for an open article, runs the verification with the chat's model as a `verify` job, puts a stopped-early note before the report, and sets the refreshed article.
- `checkFromChatFlow(ports, announce)`: saves the text, analyzes when the save changed no section, and says the `checkResultText` sentence.
- `prepareFromText(ports, id, model, step, at)` and `prepareFromChatFlow(ports)`: a style sheet and links drawn from the text, summed up by `prepareSummary`.
- `publishFlow(ports)`: asks for a label, reads sources and the folder again when allowed, publishes and says `publishNotice`. `exportArticleFlow(ports)`: the host's save, else `download`.
- In all of them a stop is rethrown and any other failure is a line in the chat through `failureText`.

## parts.write_chat_turn

The effect sequencing behind the Write screen's chat and file actions, over ports for setters, refs and services: a job's life (announce, start, progress, held lines, usage line, end), one chat message (read what it asks for, read pages it points to, then edit, draft, suggest or answer, each with its undo), resending the last message (undoing its change first), checking claims against a repository or a folder, dropped files (an article is made first when none is open) and importing an article or a web page.

- **Import:** `@buildaharness/runtime`: `runWriteJob`, `sendChatTurn`, `resendLastTurn`, `verifyInRepoFlow`, `pickRepoFolderFlow`, `dropFilesFlow`, `importArticleWork`, `openPageWork`
- **Types:** `JobTrace`, `RunJobPorts`, `TurnStep`, `TurnLine`, `TurnBundle`, `ChatDraftOutcome`, `EditOutcome`, `ChatHistory`, `WriterReading`, `ChatTurnService`, `ChatTurnModels`, `ChatTurnPorts`, `ChatTurnState`, `ChatTurnInput`, `ResendLine`, `ResendPorts`, `RepoCheckPorts`, `DropPorts`, `ImportPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: whatever the ports write: the article, its versions, the chat and the activity record
- **Failure:** never. A port's failure in a chat turn is said in the chat as a model failure; a stop passes through as TurnAbortedError; a failed job is said by `runWriteJob`.
- **Limits:** The React state, the refs, the timers' display, the dialogs and the JSX are the screen's; the services behind the ports (article service, models, repository readers) are the app's.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

### Usage note

The effect sequencing of the Write screen over ports. `runWriteJob(ports, label, work, { announce, doneNote, kind, saysDone })` is a job's life: the writer's line, progress, the job, what it says when done, stopped or failed, lines held until the model was called, the usage line. `sendChatTurn(ports, state, input)` is one chat message: read what it asks for (Auto), read pages it points to, then edit, draft, suggest or answer, with the undo each change carries. `resendLastTurn` undoes the last reply's change and sends the message again. `verifyInRepoFlow` and `pickRepoFolderFlow` attach a repository or folder and check the claims against it. `dropFilesFlow` adds dropped files (making the article first when none is open). `importArticleWork` and `openPageWork` are the work of an import. The screen holds state and JSX and passes setters, refs and services as ports.

```ts
await sendChatTurn(ports, { draft, chatInput, chat, mode, view, activeId }, { override, nameOpen, nameClose })
verifyInRepoFlow(repoPorts, 'github.com/owner/repo')
```

## parts.write_connection

What a writing page holds about its connection to a model: the model for the chat and the one for automatic checks (saved, with defaults and the way back to them), the GitHub token when the page keeps it itself, the spend meter and cap that every model call goes through (a new cap applies at once), the model's last error and the wiping of all of it. Any app with such a connection can use it: its spend totals can have keys of their own, and calls can be counted by type. Also the sentence a chat turn says when it did not finish: the model's own error, else the turn's reason, else that none was given, then the hint for the backend.

- **Import:** `@buildaharness/runtime`: `createWriteConnection`, `unansweredReply`, `writeChatTurn`, `writeRecordTurn`
- **Types:** `WriteConnection`, `WriteConnectionOptions`, `WriteTurnPorts`
- **Model calls:** 0. **Approval:** none. **Effects:** reversible; stores: the saved models and token, and the spend record
- **Failure:** reports. A model call over the cap fails with the cap message; a store that fails throws. Throws: `Error`.
- **Limits:** The article service, the chat and the assistant built over this state are the app's; so is what a permission record holds beyond the cap.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `createWriteConnection` | The connection state over the settings store and the model client. | backend: string, defaults: object, suggestions: array<string>, githubToken?: string, keepGithubToken?: boolean | WriteConnection |
| `unansweredReply` | What a turn that did not finish says. | modelError?: string, reason?: string, hint: string | string |
| `writeChatTurn` | One chat turn about the open article: the reply and the model, Stopped for a cancelled turn, the reason for one that did not finish. | message: string, activeArticleId?: string | reply: string, model: string, stopped?: boolean |
| `writeRecordTurn` | Only the recording half of a chat turn (what the writer says is kept, no reply is written); a stop is honoured at once. | message: string, activeArticleId?: string | model: string, recorded: boolean, stopped?: boolean |

### Usage note

`createWriteConnection(options)` is the state under a writing page's model calls: `models` (`chat()`, `auto()`, `setChat`, `setAuto`, `suggestions`; a saved choice wins over the default and an empty one is ignored), `githubToken()` and `setGithubToken` (only when `keepGithubToken`: the writer's saved token wins over the host's), `permissions` (the cap in `spendCapUsd` applies at once), `llm` (every call through the cap, remembering the last error: `modelError()`, `clearModelError()`), `spend`, `spendByType()` and `reset()` (nothing spent, no cap, default models, the host's token). `onUsage` hears each counted call; `onChatModel` hears the chat model change. `unansweredReply({ modelError, reason, hint })` is the sentence for a turn that did not finish. `writeChatTurn(ports, message, articleId, live)` is one chat turn about the open article (Stopped for a cancelled turn, else the reply or why there was none) and `writeRecordTurn(ports, ...)` only the recording half, which a stop ends at once.

Despite the name it serves any app with a chat model and a cheaper automatic one. `keys.githubToken` is needed only with `keepGithubToken`. Two apps over one settings store each give their own `keys.spend` (`{ total, byType }`), else they share one spend total. `spendByType()` stays empty unless `callTypes` is given (`{}` is enough for calls named with `withCallType`; `classify` and `cachedTypes` as in `createCappedClient`). With `parts.own_connection` (the app's own key in storage, turned into config keys) this is a whole second app's model connection; the neutral example is `write-connection.neutral.test.ts`.

## parts.write_job_wording

What the Write chat says and decides around a job: the lines after a job ends (done, stopped, failed), what a request used, the conversation handed to the model, the kind of work a message becomes, and the wording of a draft, an edit, a suggestion, a style and link summary, a verification, a check, a publish, a dropped file, a folder file and a read page.

- **Import:** `@buildaharness/runtime`: `jobEndLines`, `spendDelta`, `attachUsageToLastReply`, `shouldShowHeldLines`, `modelConversation`, `lastOwnMessageIndex`, `chatWorkKind`, `chatWorkLabel`, `needsDraft`, `unreadPagesNote`, `NO_BEARING_MESSAGE`, `draftResultText`, `editResultText`, `suggestResultText`, `NOT_RECORDED_TAIL`, `prepareSummary`, `verifyReportText`, `stoppedEarlyNote`, `checkResultText`, `publishNotice`, `offeredFileLine`, `unreadableFileLine`, `emptyFileLine`, `unsupportedFileLine`, `filesAddedText`, `folderFileNotice`, `sourceReadNotice`, `sourcePlacedNotice`, `articleNameFromFile`, `exportFileName`, `titleBase`, `busyTitle`, `doneTitle`
- **Types:** `JobEndInput`, `JobSpendSnapshot`, `ChatHow`, `ChatScope`, `EditPart`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** The jobs, the chat pane and the services behind them are the surface's; the app's wording of a section change is passed in.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `suggestResultText` | What Aielia says after turning a request into suggestions. | failed: boolean, added: number | string |
| `stoppedEarlyNote` | The line before the report of a check that was stopped early. | checked: number, leftOver: number | string |
| `articleNameFromFile` | The name of a new article made from a dropped file: the file name without its extension. | fileName: string | string |
| `chatWorkLabel` | The status label of a chat job: Editing, Asking for edits or Thinking. | how: string | string |

### Usage note

The sentences and small decisions around a Write job: `jobEndLines`, `spendDelta`, `attachUsageToLastReply`, `modelConversation`, `chatWorkKind`, and the wording of a draft, edit, suggestion, style summary, verification, check, publish and file notices. The app's own wording of a section change is passed in.

## parts.write_preview

What a person is shown before a file write is approved: the lines that change, numbered and signed, with three lines of context, or the first lines of a new file.

- **Import:** `@buildaharness/runtime`: `formatWriteDiff`, `previewContent`, `renderDiffEntries`, `DIFF_INDENT`
- **Types:** `DiffEntry`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** closed. Pure: it never throws for text. Lines are compared whole, with their end of line, so a lost final newline shows as a changed line.
- **Limits:** A line-by-line comparison; a block that moved shows as removed and added. At most 20 lines are shown by default.
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `formatWriteDiff` | The preview of a write against the text it replaces (undefined: nothing to diff, so the new text is previewed). | oldContent?: string, newContent: string, maxLines?: number | string |
| `previewContent` | The first lines of a text, with a mark where the rest was cut. | content: string, maxLines?: number | string |
| `renderDiffEntries` | The same preview from the changed and context lines a diff engine of the app found (line number, sign, text): for an app that must keep its engine's choice among equal diffs. No entries is "(no changes)". | entries: array<object>, maxLines?: number | string |

## parts.write_view

The Write screens' view logic: a fingerprint of a text, the usage line, the tool-step line, the failure line, the saved section under the cursor, claim status wording, sources grouped by file with the claims they back, the lines of a code source, how a version change reads, and comments written as free text.

- **Import:** `@buildaharness/runtime`: `textFingerprint`, `usageText`, `stepText`, `failureTextWith`, `CLAIM_STATUS_LABEL`, `NOTE_STATUS_LABEL`, `sectionUnderCursor`, `describeVersionChange`, `clipWithEllipsis`, `SOURCE_KIND_LABEL`, `SOURCE_FRESHNESS_LABEL`, `sourceName`, `splitAddress`, `groupSources`, `codeLinesOf`, `commentsToText`, `commentChanges`
- **Types:** `CommentChanges`, `SourceView`, `ClaimView`, `LinkView`, `SourceMapping`, `SourceGroup`
- **Model calls:** 0. **Approval:** none. **Effects:** none
- **Failure:** never. Total on typed input.
- **Limits:** The panels are the surface's. The advice for a failed model call is the app's (`failureTextWith` takes it).
- **Support:** langgraph: missing, crewai: missing, mastra: missing, microsoft_agent_framework: missing

| Operation | What it does | Input | Output |
|---|---|---|---|
| `describeVersionChange` | The one-line wording of a Write change: first version, or how many lines were added and removed. | change?: object | string |
| `textFingerprint` | A short value to tell later whether a text changed (not for security). | text: string | string |
| `splitAddress` | An address split into its name and the path before it. | address: string | name: string, dir: string |
| `commentChanges` | What changed between the open comments and the text the writer left: reworded, new, taken out. | value: string | none |

### Usage note

```ts
usageText(ms, usage); stepText(step); failureTextWith(modelFailureHint, 'The check could not finish', err, backend)
groupSources(meta); codeLinesOf(source); splitAddress(address); describeChange(summary)
commentChanges(openComments, editedText); sectionUnderCursor(sections, markdown, selection)
```

- **Rule:** an empty model call reads "no model call"; a source of one file is one group; context lines around a found code passage are cut when the note says where the lines are; comments are paragraphs paired with the open ones in order.
- **Not here:** the panels. The hint for a failed model call is the app's (`failureTextWith` takes it).
