# Mastra: a tool that suspends

The tool stages the action and calls `suspend()` with the preview and fingerprint. The app resumes the run with that fingerprint, and the tool runs only if it still matches.

This uses `suspend()` rather than `requireApproval`, because the preview has to be computed before the person decides. A refused run is finished: start again to show the new state.

**No API key, no real model call:** `MockLanguageModelV3` from `ai/test`, driving a real `Agent` with `generate` / `resumeGenerate`.

## Run

```bash
npm install && npm start
```

## Output

From a clean install (Node 22.16.0):

```
> start
> node index.mjs

1. Action held
   shown: Delete p1 (1 file(s))
   p1 exists: true
2. Approval applies it once
   result: applied | p1 exists: false
   same approval again: refused unknown
3. A changed state is refused
   shown: Delete p2 (1 file(s))
   meanwhile draft.md -> final.md
   result: refused changed | p2 exists: true
```

On Node below 22.22 `npm install` prints an `EBADENGINE` warning for `posthog-node`, a dependency of `@mastra/core`. The example ran anyway on 22.16.

## What this does not protect against

- Do not enable `autoResumeSuspendedTools`, or anything else that lets the model fill in the resume data. It would then be approving its own action.
- Whoever can resume the run can approve it, including through Mastra server routes if you expose them.
- After a refusal the staged record stays pending until you `reject` or `sweep` it.
- The fingerprint covers `kind`, `payload` and `basis` only, **not** the preview text. Any outside state that must not change belongs in `basis`. State you leave out can change without the approval being refused. (This describes 0.5.1, which the example pins; the next runtime release also covers the preview text.)
- There is a gap between the last check and the write. If other writers exist, make the write itself conditional (a version column, `If-Match`) and throw `NotAppliedError` when it fails.
- Everything here is in memory. After a restart, held actions are gone. `fileStore` keeps them on disk.
- Nothing checks who is approving. Authentication and authorisation are yours.
- A tool that is not routed through an approval kind is not held at all.
