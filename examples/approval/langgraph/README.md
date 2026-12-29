# LangGraph.js: approval and undo

A graph stages a change, pauses with `interrupt()`, and applies it only with the fingerprint of what was shown. If the record changed meanwhile, it pauses again with a new preview. The write goes through a change log, so it can be undone.

Staging is in its own node because a node containing `interrupt()` runs again from the top on resume.

**No API key, no real model call:** the graph has no model node. A plain node stands in for "the agent decided to change this", and the graph is invoked as your code would invoke it.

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
   shown: c1: email old@example.com -> new@example.com
   email still: old@example.com
2. Approval applies it once
   result: applied | email now: new@example.com
   same approval again: refused unknown
3. Undo the applied change
   restored: c1 | email now: old@example.com | plan kept: free
4. A changed state is refused
   shown: c2: email second@example.com -> third@example.com
   meanwhile plan -> enterprise (the summary would read the same)
   result: refused changed | email still: second@example.com
   the graph is paused again with a new fingerprint: true
   person says no: rejected
```

## What this does not protect against

- Whoever can resume the thread can approve. Do not let a model build the resume value.
- With a durable checkpointer you also need a durable approval store, or a resumed thread finds nothing and is refused as `unknown`.
- Undo does not overwrite an item that changed after the action: it reports a conflict and leaves it. It is not a transaction, and the log works within one process.
- The fingerprint covers `kind`, `payload` and `basis` only, **not** the preview text. Any outside state that must not change belongs in `basis`. State you leave out can change without the approval being refused. (This describes 0.5.1, which the example pins; the next runtime release also covers the preview text.)
- There is a gap between the last check and the write. If other writers exist, make the write itself conditional (a version column, `If-Match`) and throw `NotAppliedError` when it fails.
- Everything here is in memory. After a restart, held actions are gone. `fileStore` keeps them on disk.
- Nothing checks who is approving. Authentication and authorisation are yours.
- A tool that is not routed through an approval kind is not held at all.
