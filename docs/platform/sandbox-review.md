# The in-tab sandbox: a package for a reviewer

Written 2026-12-18 by the person who wrote the sandbox, for someone who did not. Nothing here is a claim that the sandbox is safe; it says what it is meant to do, how to check that, and where its authors are least sure. The owner has decided that compiled designs stay **case-only in the tab** (no network, no key, a scripted model) until a review like this has been done; a chat view over a compiled app, or compiled code that reaches a model provider from the tab, is not built and waits for that review and a new owner decision.

## What runs in it

When a person presses "Run the cases on this design" (or compares two versions), the Studio compiles the design in the page: the app generator writes TypeScript from a **checked design**, `esbuild-wasm` bundles it from memory together with the shipped libraries, and the bundle runs the design's cases against a **scripted model** and in-memory files. Designs with hand-written steps (`custom_actions`) are refused in the tab (`whyNotInThePage`, `src/studio/compile.ts`). So the code in the sandbox is code our generator wrote, not code a person wrote. The design's values (prompts, names, file names) reach the code as string data.

## The layers, outermost first

1. **No hand-written code, scripted model.** The main guarantee. Everything below is a second line.
2. **A sandboxed iframe** (`sandbox="allow-scripts"`, no `allow-same-origin`): an opaque origin, so no cookies, no `localStorage`, no IndexedDB of the page's origin, no access to `parent.document`. The frame is created per run and removed afterwards.
3. **A Content-Security-Policy** in the frame (`<meta http-equiv>` in its `srcdoc`): `default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; connect-src 'none'`. A worker made from a blob inherits it, so the browser refuses `fetch`, XHR, WebSocket, EventSource, a dynamic `import()` of an address, and any script that is not a blob; there is no `unsafe-eval`, so `eval` and `new Function` are refused. The bundle contains the shipped libraries; it loads nothing else.
4. **A worker** inside the frame runs the bundle. Before the bundle's code runs, the worker replaces `fetch`, `XMLHttpRequest`, `WebSocket`, `EventSource`, `WebTransport`, `importScripts`, `indexedDB`, `caches`, `Worker` and `SharedWorker` with functions that throw. This is defence in depth: the CSP is the enforcement, the replacements give a plain message instead of a CSP error.
5. **A time limit** (60 seconds by default): the frame is removed, which ends the worker.

`src/studio/sandbox.ts` (about 150 lines) holds layers 2 to 5. `src/studio/compile.ts` builds the bundle and fetches the shipped library files from the page's own server (the sandbox cannot, having no origin and no network).

## Things the sandbox has to supply because a sandboxed frame is not a secure context

The browser hides `crypto.randomUUID` and `crypto.subtle` there, and the compiled app uses both (ids; a SHA-256 of each file to tell a changed file from an unchanged one). The worker installs a `randomUUID` built on `getRandomValues`, and a `crypto.subtle.digest` that answers **only** `SHA-256` with a small JavaScript implementation (`SHA256_SOURCE`, checked against the published test vectors and against the platform's own digest at lengths around the block boundary, in `sandbox.test.ts`). That is new code in the sandbox that a reviewer should read.

## How to check it

- `node scripts/sandbox-check.mjs` (Chromium; `BROWSER=firefox` or `webkit` where the browser runs): runs deliberately hostile code in the sandbox and counts the requests that reach a server. Seven checks: cannot see the page, `fetch` refused, XHR and WebSocket refused, a worker started from inside cannot reach the network, a dynamic `import()` of an address cannot, an endless loop is stopped, honest code runs.
- `node scripts/studio-evidence.mjs <built Studio>` (Studio-only build): compiles and runs real designs through the sandbox and checks no network request leaves the page except the model provider's.
- CI runs both in `studio-e2e.yml` (Chromium only). Firefox was run by hand.

## What was found while preparing this review (and fixed)

The first version relied only on the replacements in layer 4. Hostile code that started a worker from inside the worker, or used a dynamic `import()` of an address, **did reach the network** (the check was extended to count server hits; both failed). Replacements cannot stop either. The fix is layers 2 and 3. A second consequence: the shipped libraries could no longer be loaded by address from the opaque origin (it needs CORS headers our static hosting does not send), so they are now bundled into each compiled app.

## Where the authors are least sure (please look here first)

- **Browsers.** The CSP-in-`srcdoc` plus blob worker design was built in Chromium. Checked since in **Firefox** (the seven hostile-code checks pass, and a real design compiles and runs all 14 of its cases through the sandbox in about a second). **Not checked in WebKit**: it could not be run where this was built (it needs system libraries that need root, and the Mac was unreachable). If a browser ignores the policy, only layer 4 remains.
- **The frame talks to the page with `postMessage(…, '*')`** (an opaque origin has no other target). The page accepts only messages whose `source` is its own frame window. The message carries the cases in and the results out.
- **Resource exhaustion.** The time limit ends a loop; it does not bound memory. Code that allocates without limit may crash the tab before 60 seconds.
- **`'unsafe-inline'`** is in `script-src` for the frame's own small inline script. The frame's script is a constant in `sandbox.ts`; nothing from a design is placed in it.
- **Hand-written code is out of scope on purpose.** If the owner later wants hand-written steps in the tab, this review would need to be redone with that code treated as hostile.
- **Side channels** (timing, the size of a result) are not addressed.

## Questions for the reviewer

1. Is there any way for code in the worker to make a request, read the page's storage, or message the page other than through the one result message?
2. Is the policy string right and complete for the browsers we ship to, and is `<meta>` in `srcdoc` the right place for it?
3. Is the bundle-in-the-libraries change safe (the libraries are fetched from the page's own origin and bundled; is there an integrity concern we should pin with a hash)?
4. Is the JavaScript SHA-256 and the `randomUUID` built on `getRandomValues` acceptable, or should the sandbox ask the page to do the hashing?
5. What would you need to see before a compiled app could be allowed to reach a model provider from the tab (the owner's later question)?
