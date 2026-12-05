# Mail parts added in wave 17

All browser-safe (no `node:*`, no DOM), exported from `@buildaharness/runtime/mail`.

- **`mailJudgeParts(items, { header: 'plain', maxMessages: 3, maxBodyChars: 1200 })`** shows a thread as Aielia's junk request does:
  `Thread "<id>":` then each shown message, joined by `---`. The default header stays `Thread "<id>" (N message(s), oldest first):`.
  Design key: judgement `thread_view: { header, messages, body_chars }` (mailbox judgements only; refused by exports).
- **`classifyMailJunk(items, options)`** runs `classifyJunk` over the threads of a mail source behind the privacy gate and keeps the verdicts in a
  `RecordStore`. Signals are learned from the mailbox (`signals: 'learned'`, the default, or `'none'` or given), a sender with a kind in the
  `profiles` store is decided without the model, `replyGuard` reads the review records (a thread with none, or one that needs a reply, is never
  spam), one question goes out per sender, a verdict with `userOverridden` is never changed, and a thread judged since its last mail is left alone
  unless `again`. The result has a judgement's shape (`written`, `settled`, `alreadyDone`, `skipped`, `unanswered`, `failedCalls`).
  Design key: judgement `junk: { signals, learn, profiles: {records}, reply_guard: {records} }` (mailbox judgements only; refused by exports). The
  review hook (`review`) is a parameter of the function; the design does not wire it, so a spam call on an unreviewed thread is `unsure`.
- **`parseEmailCommand`, `formatEmailCommand`, `emailUsageLines`, `EMAIL_SUBCOMMANDS`** (`mail-command.ts`): the `/email` line for every surface.
- **`localAccountId`, `loadLocalAccounts`, `saveLocalAccounts`, `removeLocalAccountList`, `loadLocalPrivacy`, `windowFor`**
  (`mail-account-settings.ts`) and **`createMailAccountsApp`** (`mail-accounts-app.ts`): what the Email screens keep about accounts, and the
  connect-and-settings app. The surface gives the settings store and a `platform()` (an `ImapPlatform`) that reaches an IMAP account.
- **`pendingSuggestions`, `suggestionPreview`, `stagedFromDraft`** (`mail-reply-compose.ts`), structural over a draft's own record.
- **`nextMailFirstRunStep`** (`mail-first-run.ts`): account, then the AI, then ready.
