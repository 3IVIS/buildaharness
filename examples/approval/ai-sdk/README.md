# Vercel AI SDK 7: approval and spending cap

A tool with `toolApproval: 'user-approval'`. When the SDK returns the approval request, the app stages the action and keeps `toolCallId -> {id, fingerprint}` on the server. `execute` approves only what is kept there, so a replayed approval, or one arriving after a restart, does nothing. The input run is the one that was staged, not the one in the messages sent back. A small model middleware refuses to start a model call once the spending cap is reached.

Stage where you show the request, not inside a `toolApproval` function: the SDK calls that function again when the answer comes back.

**No API key, no real model call:** `MockLanguageModelV4` from `ai/test`, driving the real `generateText` approval flow.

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
   shown: Refund 10 on o1 (already refunded: 0)
   refunded so far: 0
2. Approval applies it once
   result: applied | refunded: 10
   same approval replayed: unknown | refunded: 10
3. A changed state is refused
   shown: Refund 10 on o2 (already refunded: 0)
   meanwhile refunded elsewhere: 85
   result: refused changed | refunded: 85
4. Spending cap
   spent about $0.0225 in 5 mock calls
   refused: SpendCapReachedError | model calls made: 0
```

## What this does not protect against

- The approval response comes from your message history. Whoever can send it can approve. Do not accept it from untrusted clients without authentication.
- The cap is checked before a call starts, so it can be passed by the calls already running. The dollar figure is an estimate from a built-in price table, not your bill.
- The middleware wraps `generateText` only. `streamText` needs `wrapStream` as well.
- Only models wrapped with the middleware are counted. The meter here is in memory, so the total resets on restart.
- The fingerprint covers `kind`, `payload` and `basis` only, **not** the preview text. Any outside state that must not change belongs in `basis`. State you leave out can change without the approval being refused. (This describes 0.5.1, which the example pins; the next runtime release also covers the preview text.)
- There is a gap between the last check and the write. If other writers exist, make the write itself conditional (a version column, `If-Match`) and throw `NotAppliedError` when it fails.
- Everything here is in memory. After a restart, held actions are gone. `fileStore` keeps them on disk.
- Nothing checks who is approving. Authentication and authorisation are yours.
- A tool that is not routed through an approval kind is not held at all.
