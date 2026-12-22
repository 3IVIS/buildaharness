# Spike: compile and run a generated app in the page (option B)

Question (platform plan, section 13, Phase 3): can a page take a design, generate the app, compile it and run it, with no server? Measured 2026-12-16 in headless Chromium, files served locally, one run, a development machine. Source: `docs/platform/spikes/in-browser-compile/`.

**Answer: yes.** The Document Intelligence design went from design file to 14 of 14 cases passing, all in the page.

| Step | Time |
|---|---|
| Generate the browser target (40 files; `@buildaharness/app-generator/browser`) | 20 ms |
| Start esbuild-wasm (local file, in a worker) | 59 ms |
| Bundle the generated app from memory | 255 ms |
| Import the bundle and run the 14 cases | 78 ms |

How: the generator runs in the page with the part catalogue passed in. esbuild-wasm bundles `src/browser-cases.ts` from an in-memory map of the generated files; the four library modules (`@buildaharness/runtime`, `/browser`, `/testkit`, `zod`) are marked external and point to a pre-built vendor bundle served with the Studio. The output is imported from a blob URL.

**Cost to download** (first visit; cacheable): esbuild.wasm 11.7 MB (3.2 MB compressed), the vendor bundle 1.1 MB (0.37 MB compressed), the page script with the generator 1.1 MB (0.31 MB compressed). About 3.9 MB compressed in all, loaded only when someone edits a design and presses Run, not for a shipped template.

**Not shown by the spike, still to do before Phase 3 builds on it:**
- Running the compiled code in a sandbox (a worker or an iframe without network except the provider) rather than in the page. The spike imports it into the page itself, which is acceptable only because the code is generated from a validated design with no hand-written code.
- Designs with hand-written code (`custom_actions`) compile code a person wrote: the sandbox review must come first.
- The same compile in Firefox and WebKit, and a cold-cache timing on a slow connection.
- Keeping the vendor bundle in step with the installed libraries (the Studio build should produce it).

**Update 2026-12-17.** The owner confirmed option B. The compiled code now runs in a worker, not in the page (`src/studio/sandbox.ts`): no DOM or page storage, network functions (fetch, XMLHttpRequest, WebSocket and the like) replaced with refusals once the shipped libraries have loaded, and a time limit that stops a runaway. `scripts/sandbox-check.mjs` runs hostile code against it in a real browser (it is in the Studio's CI workflow). It is a guard, not a proof of containment: the design still has to be free of hand-written steps, and the cases use a scripted model. Still open: hand-written steps (a review first), Firefox and WebKit runs, cold-cache timing.

**Decision input for the owner (answered: B confirmed):** option B is feasible and cheap at run time; the open cost is the sandbox review and the 4 MB download. Recommended: go ahead with B, for designs without hand-written code first.

**Update 2026-12-18 (sandbox hardened).** `scripts/sandbox-check.mjs` was extended to count the requests hostile code actually makes, and it showed that function replacements alone did not stop a worker started from inside the worker or a dynamic `import()` of an address. The sandbox is now a worker inside a sandboxed iframe with a Content-Security-Policy that allows no network, no remote scripts and no eval, and the shipped libraries are bundled into each compiled app instead of loaded by address. `docs/platform/sandbox-review.md` is the package for a reviewer who did not write it. Checked in Chromium and Firefox; not in WebKit.
