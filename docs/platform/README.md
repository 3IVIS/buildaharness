# Platform documents

The browser-first platform (Studio, portable projects, the local runtime `bah`): what exists and how it was checked.

| Document | What it covers |
|---|---|
| [project-format.md](project-format.md) | The portable project: a folder, also one `.bah` file; safety levels as data |
| [capabilities.md](capabilities.md) | What each part can do in the browser, locally and remotely, and why |
| [browser-run-spike.md](browser-run-spike.md) | The spike that showed a generated app runs in a tab |
| [in-browser-compile-spike.md](in-browser-compile-spike.md) | The spike that showed a design can be compiled and its cases run in the tab (option B) |
| [bah.md](bah.md) | `bah`: inspect, test, run, compare, pack, unpack, doctor, gateway |
| [gateway.md](gateway.md) | The gateway for an agent you did not build: policy, approval, spending cap, audit; HTTP, MCP and Python |
| [evidence/](evidence/) | Screenshots from the real-browser runs of the Studio |

The Studio itself is the root app (`npm run dev`, then `#run`, `#build`, `#design`). Real-browser checks: `node scripts/studio-evidence.mjs <built dist>` (`BROWSER=firefox` or `webkit` for the other engines); it is also a CI workflow (`studio-e2e`).

### Suggested cases (Phase 4)

In the design view, "Suggest cases" asks a model (the person's own key, held for the tab only) for scenarios: files, scripted model answers and steps, with the expectation left empty. The design is compiled in the tab and run on each scenario with a pretend model, and what it did is written out in plain words. A case the person keeps records what the design does now. That catches a later change; it does not say today's behaviour is right, and the view says so. Checked live through `claude -p` (valid scenarios first time, one call) and in Chromium (the kept cases pass in the tab).

### Third template: Support Triage

`packages/app-generator/examples/support-triage` is the first template the platform made with its own parts: the design was drafted by the architect from one sentence (reads support emails from a folder, says whether each is urgent, never changes a file), checked by the design validator and read by a person; its five cases were proposed by a model, run on the app, and the recorded behaviour read and kept. Its cases say what the app does today, not that it is right. Checked in Chromium: it opens and all its cases pass in the tab.
