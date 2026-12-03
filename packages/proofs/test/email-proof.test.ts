// @vitest-environment node
// G6 proof for Email (queue item 17, completion criterion 3): the triage, catch-up, junk-move-with-restore and send area is generated from
// a design (fixtures/email-proof/email-proof.app.json) and run on the SAME scripted scenarios as Aielia's hand-written Email code (the corpus
// and model answers behind w6d-pins.golden.json and mail-golden.test.ts). Both sides read an identical FakeEmailProvider mailbox and the same
// scripted model answers; what each side asked the model, wrote, staged and changed is compared.
//
// Hand-written side: `OfflineEmailSession` (catch-up, spam proposal, the organise session and its approval kinds) and, for sending, the same
// wiring `OfflineEmailSession.runReply` uses (`SendCoordinator` + `sendKind`) behind a `GuardedProvider` as a connected account has it.
// Generated side: the project written from the design, loaded from its source (`src/app.ts`), driven through its session.
//
// | aspect                                                         | result                                                                                               |
// |----------------------------------------------------------------|------------------------------------------------------------------------------------------------------|
// | the project typechecks, builds, passes its own 7 cases         | SAME                                                                                                 |
// | triage prompt text (design `system`)                           | SAME text and nothing appended since wave 8 (D1 closed: judgement `own_untrusted_notice`)             |
// | threads asked about, batch sizes and order (20 per call)       | SAME when nothing is withheld (20 + 5); with threads withheld DIFFERENT batching (D11, runtime)      |
// | what a request shows of a thread (subject, sender, date, body) | SAME facts; layout differs: one wrapper per thread vs per message, no To line/names/each message's   |
// |                                                                | own subject (D2, runtime): CLOSED in wave 8, the request text is now identical                       |
// | privacy: excluded sender, domain and folder never reach model  | SAME (same threads withheld, text in no request); exclusions are design options, not account fields  |
// | read setting off: no model call, no record                     | SAME                                                                                                 |
// | records of the shared fields                                   | SAME (threadId, category, needsReply, priority, urgency, reason)                                     |
// | records: triagedAt, userOverridden, waitingOn, dueDate form    | SAME since wave 8 (D3 closed): whole record equal, incl. triagedAt, userOverridden, waitingOn, dueDate|
// | answer for a thread that was not asked about                   | SAME (the entry is ignored, no record)                                                               |
// | running again judges nothing new                               | SAME                                                                                                 |
// | a new message arrives in a judged thread                       | DIFFERENT, intended: generated judges it again (shared part keeps a basis); hand-written never does  |
// | a failed model call                                            | SAME (no record written, same number of calls)                                                       |
// | a record the person corrected, then "again"                    | SAME since wave 8 (D4 closed: judgement `pin`): the corrected record survives "again"                 |
// | which folders catch-up reads                                   | DIFFERENT, runtime R1 open (D5): design `all_folders_except` and generator done, need `exceptKinds`  |
// | junk-move approval: summary, details, choices, reversible      | SAME                                                                                                 |
// | junk-move approval fingerprint                                 | SAME (decision names chosen as Aielia's approval kinds: email_move_to_junk, email_send)              |
// | approval id                                                    | DIFFERENT, intended: a random id each time on both sides                                             |
// | junk-move applied: messages in the junk folder, status, action | SAME                                                                                                 |
// | junk-move applied: the words of the result                     | SAME since wave 8 (D12 closed): "mail_move changed 6 message(s) (action act-1). The user can undo it."|
// | stored change-log record                                       | NOT COMPARED (D6: design `change_log: exposed` + generator done, need runtime R4 `changes()`); restore is the |
// |                                                                | proxy: SAME messages put back in the same folders                                                    |
// | restore asks for a yes                                         | DIFFERENT, runtime R2 open (D7): design `undo: immediate` and generator done, need `immediateRestore`|
// | send approval: summary, details, warnings, fingerprint         | SAME (with thread_id and bcc declared as action inputs)                                              |
// | send with the switch off                                       | SAME (refused, nothing in Sent)                                                                      |
// | send with the switch on                                        | SAME (the message in Sent has the same recipients, subject and text)                                 |
// | feature organise-without-asking                                | SAME default (off); D8: design `apply_without_asking` + generator done, need runtime R3 to consume it |
// | spend cap optional                                             | SAME since wave 8 (D9 closed: `model.cap: optional`, no default, no cap until the owner sets one)     |
//
// Differences, by kind (design gap = the design language cannot say it; generator = a fault or choice in the generator; intended = both are right):
// D1 generator: CLOSED (wave 8): the design says `own_untrusted_notice: true` on the judgement when its `system` text already carries the
//    outside-content wording (the validator wants the `<untrusted_external_content>` tag in it); the generator then appends nothing.
// D2 runtime: `mailJudgeParts.render` (runtime/src/mail/mail-judge.ts) shows `Thread: <id>`, `Subject`, then `From`/`Date`/body per message,
//    all inside one wrapper; Aielia shows `Thread "<id>" (N message(s), oldest first):` and each message through `buildMailModelInput` (its own
//    wrapper, From with the name, To, Date, Subject, body), at most 5 messages, newest last. CLOSED (wave 8): `mailJudgeParts` now has the
//    `layout: 'messages'` default, which is Aielia's text; the old one stays as `layout: 'thread'`. Pinned in packages/proofs/test/mail-wording-pins.test.ts.
// D3 design: CLOSED (wave 8): judgement `record_fields` (`{clock: true}` or `{value}`), `normalise` (`iso_instant`) and a nested flat object in the
//    entry (`waitingOn: {address, name?}`). The clock is a parameter of the judgement function (default the real time). The project's own case
//    01 no longer lists the records exactly, since `triagedAt` is the real time there; this proof compares the records instead.
// D4 design: CLOSED (wave 8): judgement `pin: {field, equals}` becomes `adapterRecordStore(..., { pinned })`.
// D5 design: DESIGN AND GENERATOR DONE, RUNTIME OPEN (R1): mailbox port `all_folders_except: [sent|drafts|trash|junk]` makes `mailboxes.ts` pass
//    `exceptKinds` to `mailThreadSource`, which has no such option yet. Not in the proof fixture until it has (the generated project would not
//    typecheck). Text pinned in packages/app-generator/test/mail-gaps.test.ts.
// D6 generator: DESIGN AND GENERATOR DONE, RUNTIME OPEN (R4): restore `change_log: exposed` makes the app expose `changeLog()`
//    (`mail.changes()`, which `MailDecisions` does not have yet). Persisting the log is not designed (needs a runtime store option).
// D7 design: DESIGN AND GENERATOR DONE, RUNTIME OPEN (R2): restore `undo: immediate` passes `immediateRestore: true` and the restore action
//    reports `applied` (a result `{ applied: true, count }` of `MailDecisions.restore`, not there yet).
// D8 design: DESIGN AND GENERATOR DONE, RUNTIME OPEN (R3): organise `apply_without_asking: {feature}` passes `applyWithoutAsking: () =>
//    features.on(id)` to `createMailDecisions`. The proof design now has the `organise` decision (action `organise-mail`, approval as before).
//    Other limits met writing the design: the send action's `thread_id` and `bcc` had to be declared as inputs for the approval to match; the
//    judgement's record cannot hold the model's `reason` as "one sentence" (a length limit only), so the entry has none.
// D9 design: CLOSED (wave 8): `model.cap: 'optional'` (the setting has no default; the validator refuses a default). It is refused by exports.
// D11 runtime: `runCatchUp` cuts the listing into chunks of 20 and only then drops the threads the privacy gate withholds (16 asked, then 4);
//    `judgeBatchFrom` lists only readable threads and batches those (one call of 20 here). Same threads asked, fewer calls: intended.
//    Runtime side DONE (wave 8): `judgeBatchFrom(..., { chunkBeforeRender: true })` plus `mailThreadSource(source, { listWithheld: true })` give
//    Aielia's 16 + 4 (pinned in mail-wording-pins.test.ts). STILL OPEN in the generator: emit-mailbox.ts must pass `listWithheld: true` to
//    `mailThreadSource` and flow.ts must pass `chunkBeforeRender: true` to `judgeBatchFrom` for a mail judgement; then flip the D11 assertion below.
// D12 runtime: CLOSED (wave 8): `createMailDecisions` now words the applied result as Aielia does (`assistantAppliedText`); the option
//    `appliedText` replaces it (`plainAppliedText` is the earlier wording). A move to the archive folder reads `mail_move` (the tool name
//    cannot be told from the change alone).
// D10 design: CLOSED (wave 8): `restore.of` may be a list; one restore covers organise and junk_move, as Aielia's one undo does.
//
// Runtime changes the generator now waits for (list for the runtime owner; names are what the generated code uses):
// R1 `mailThreadSource(source, { folderId?, exceptKinds?: readonly ('sent'|'drafts'|'trash'|'junk')[] })`: with `exceptKinds` and no `folderId`,
//    list the threads of every folder whose kind is not named, each thread once, one page token over the merge.
// R2 `createMailDecisions(..., { immediateRestore?: boolean })` and `MailStageResult` gaining `{ applied: true; count: number }`: `restore()` puts
//    the newest unrestored (or the named) change back at once and returns it; today it only stages.
// R3 `createMailDecisions(..., { applyWithoutAsking?: () => Promise<boolean> })`: while true, `organise` for ONE message applies at once (logged,
//    restorable) and returns `{ applied: true, count: 1 }`; bulk and changes proposed after reading outside mail still stage.
// R4 `MailDecisions.changes(): Promise<MailAction[]>` (the change log, newest first: `log.list()`).
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createApprovals, createAppSession, createMemorySettingsStore, memoryStore } from '@buildaharness/runtime'
import { fakeFs, scriptedModel } from '@buildaharness/runtime/testkit'
import { GuardedProvider } from '@buildaharness/runtime/mail'
import { generateFromFile, writeProject } from '../../app-generator/src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'
import { generateLabelledCorpus } from '../../aielia/src/email/labelled-corpus.js'
import { FakeEmailProvider } from '../../aielia/src/email/fake-provider.js'
import { OfflineEmailSession } from '../../aielia/src/email/offline-session.js'
import { resultOf, SEND_KIND, sendKind } from '../../aielia/src/email/app.js'
import { SendCoordinator } from '../../aielia/src/email/send.js'
import { syncAccount } from '../../aielia/src/email/sync.js'
import { TRIAGE_SYSTEM_PROMPT, overrideTriage } from '../../aielia/src/email/triage.js'
import { DEFAULT_MAIL_PERMISSIONS } from '../../aielia/src/email/mail-data.js'
import type { SyntheticMailbox } from '../../aielia/src/email/synthetic-mailbox.js'

vi.setConfig({ testTimeout: 120_000, hookTimeout: 120_000 })
const FIXTURE = join(REPO, 'packages/proofs/fixtures/email-proof/email-proof.app.json')
const problem = libraryProblem()
const NOW = '2026-11-18T00:00:00.000Z'

let dir = ''
let gen: { createApp: (config: unknown, platform: unknown) => any; settings: { resolve(v: unknown): { config: any } } }
let design: any
beforeAll(async () => {
  if (problem) return
  dir = join(await mkdtemp(join(tmpdir(), 'bah-emailproof-')), 'project')
  const { files } = await generateFromFile(FIXTURE)
  await writeProject(files, dir)
  await linkWorkspaceLibraries(dir)
  const load = async (file: string) => import(/* @vite-ignore */ pathToFileURL(join(dir, file)).href)
  gen = { createApp: (await load('src/app.ts')).createApp, settings: (await load('src/settings.ts')).settings }
  design = JSON.parse(await readFile(FIXTURE, 'utf8'))
})
afterAll(async () => {
  if (dir) await rm(dirname(dir), { recursive: true, force: true })
})

// ---------- the scenario: one mailbox, the same exclusions on both sides ----------

const SENDER_EXCLUDED = ['@lumentravel.example.net', 'dmitri.lindqvist@example.com']
const FOLDER_EXCLUDED = ['Projects']

interface Scenario {
  mailbox: SyntheticMailbox
  /** Threads the privacy settings withhold, by why. */
  withheld: { domain: string[]; address: string[]; folder: string[] }
  /** A thread moved to a folder the design does not read (D5). */
  archived: string
}

/**
 * The labelled corpus (seed 4, as in w6d-pins). `withhold` puts threads where the exclusions apply (a sender, a domain, a folder); without it
 * those senders are changed so that nothing is withheld. `archive` moves one thread to a folder the design does not read (D5).
 */
function scenario(o: { withhold: boolean; archive: boolean }): Scenario {
  const mailbox = structuredClone(generateLabelledCorpus({ seed: 4 }).mailbox)
  const inbox = mailbox.threads.filter((t) => t.folderIds.length === 1 && t.folderIds[0] === 'fld-inbox')
  const move = (threadId: string, folder: string): void => {
    for (const m of mailbox.messages) if (m.threadId === threadId) m.folderIds = [folder]
    mailbox.threads.find((t) => t.id === threadId)!.folderIds = [folder]
  }
  const sentBy = (t: { id: string }, match: (address: string) => boolean) => mailbox.messages.some((m) => m.threadId === t.id && match(m.from.address))
  const fromDomain = inbox.filter((t) => sentBy(t, (a) => a.endsWith(SENDER_EXCLUDED[0]!.slice(1))))
  const fromAddress = inbox.filter((t) => sentBy(t, (a) => a === SENDER_EXCLUDED[1]))
  if (!o.withhold) {
    for (const m of mailbox.messages) {
      if (m.from.address.endsWith(SENDER_EXCLUDED[0]!.slice(1)) || m.from.address === SENDER_EXCLUDED[1]) m.from = { ...m.from, address: `x${m.id}@elsewhere.example` }
    }
  }
  const rest = inbox.filter((t) => ![...fromDomain, ...fromAddress].includes(t))
  const folderOne = rest[0]!.id
  const archived = rest[1]!.id
  if (o.withhold) move(folderOne, 'fld-projects')
  if (o.archive) move(archived, 'fld-archive')
  return o.withhold
    ? { mailbox, withheld: { domain: fromDomain.map((t) => t.id), address: fromAddress.map((t) => t.id), folder: [folderOne] }, archived }
    : { mailbox, withheld: { domain: [], address: [], folder: [] }, archived }
}

const idsOf = (user: string): string[] => [...user.matchAll(/^Thread:? ("(?:[^"\\]|\\.)*"|\S+)/gm)].map((m) => (m[1]!.startsWith('"') ? (JSON.parse(m[1]!) as string) : m[1]!))
const reply = (allIds: string[], ids: string[], extra: unknown[] = []): string =>
  JSON.stringify({
    triage: [
      ...ids.map((id) => {
        const i = allIds.indexOf(id)
        return {
          threadId: id,
          category: ['person', 'newsletter', 'receipt'][i % 3],
          needsReply: i % 3 === 0,
          priority: i % 2 ? 'low' : 'high',
          urgency: ['now', 'soon', 'later', 'none'][i % 4],
          reason: `reason ${i}`,
          ...(i % 5 === 0 ? { dueDate: '2026-11-25' } : {}),
          ...(i % 7 === 0 ? { waitingOn: { address: 'w@example.com' } } : {}),
        }
      }),
      ...extra,
    ],
  })
const GHOST = { threadId: 'ghost', category: 'other', needsReply: false, priority: 'low', urgency: 'none', reason: 'not asked' }

interface Sides {
  hw: OfflineEmailSession
  hwCalls: Array<{ system: string; user: string; ids: string[] }>
  hwBoxes: { provider: FakeEmailProvider }
  app: any
  client: ReturnType<typeof scriptedModel>
  provider: FakeEmailProvider
  config: any
  allIds: string[]
  s: Scenario
  genCalls(): Array<{ system: string; user: string; ids: string[]; temperature?: number; maxTokens?: number }>
}

interface SideOptions { mayRead?: boolean; send?: boolean; extra?: unknown[]; failWith?: string; withhold?: boolean; archive?: boolean }

function sides(o: SideOptions = {}): Sides {
  const s = scenario({ withhold: o.withhold === true, archive: o.archive === true })
  const allIds = s.mailbox.threads.map((t) => t.id)
  const hwCalls: Sides['hwCalls'] = []
  const hw = new OfflineEmailSession({
    mailbox: structuredClone(s.mailbox),
    now: () => NOW,
    triageModel: async (system, user) => {
      const ids = idsOf(user)
      hwCalls.push({ system, user, ids })
      if (o.failWith) throw new Error(o.failWith)
      return reply(allIds, ids, o.extra)
    },
  })
  hw.provider.account.excludedSenders = [...SENDER_EXCLUDED]
  hw.provider.account.excludedFolders = [...FOLDER_EXCLUDED]
  hw.provider.account.aieliaMayRead = o.mayRead !== false
  const client = scriptedModel((call) => {
    if (o.failWith) return { fail: o.failWith }
    return { json: JSON.parse(reply(allIds, idsOf(call.user), o.extra)) }
  })
  const provider = new FakeEmailProvider(structuredClone(s.mailbox))
  const { config } = gen.settings.resolve({ mayReadMail: o.mayRead !== false, sendMail: o.send === true })
  const app = gen.createApp(config, { fs: fakeFs(), dataDir: '/data', settings: createMemorySettingsStore(), client, mailbox: { provider: () => provider } })
  return {
    hw, hwCalls, hwBoxes: { provider: hw.provider }, app, client, provider, config, allIds, s,
    genCalls: () => client.calls.map((c) => ({ system: c.system, user: c.user, ids: idsOf(c.user), ...(c.temperature !== undefined ? { temperature: c.temperature } : {}), ...(c.maxTokens !== undefined ? { maxTokens: c.maxTokens } : {}) })),
  }
}

/** What the hand-written session keeps private: its triage store, mail cache and organise session. */
const inner = (hw: OfflineEmailSession) => hw as unknown as { store: any; cache: any; session: { list(): Array<{ messageIds: string[] }> } }
const hwRecords = async (x: Sides): Promise<Record<string, any>> => {
  const out: Record<string, any> = {}
  for (const id of [...x.allIds, 'ghost']) {
    const r = await inner(x.hw).store.get(id)
    if (r) out[id] = r
  }
  return out
}
const genRecords = async (x: Sides): Promise<Record<string, any>> => {
  const out: Record<string, any> = {}
  for (const id of [...x.allIds, 'ghost']) {
    const r = await x.app.triageStore.get(id)
    if (r) out[id] = r.record
  }
  return out
}
const runHw = async (x: Sides, again = false): Promise<unknown> => (again ? resultOf(x.hw.app.start('review')) : resultOf(x.hw.app.start('catchUp', { window: 'all' })))
const runGen = async (x: Sides, input: unknown = {}): Promise<any> => {
  const out = await x.app.session.start('catch-up', input).done
  if (out.status !== 'done') throw new Error(JSON.stringify(out))
  return out.result
}
const SHARED = ['threadId', 'category', 'needsReply', 'priority', 'urgency', 'reason'] as const
const pick = (r: any): Record<string, unknown> => Object.fromEntries(SHARED.map((k) => [k, r[k]]))

// ---------- the generated project's own checks ----------

describe('the generated project', () => {
  it.skipIf(problem)('typechecks, builds and passes its own cases', async () => {
    expect(await tsc(dir, ['--noEmit'])).toEqual({ code: 0, out: '' })
    expect(await tsc(dir, ['-p', 'tsconfig.build.json'])).toEqual({ code: 0, out: '' })
    const ran = await vitest(dir)
    expect(ran.code, ran.out).toBe(0)
    expect(ran.out).toContain('cases.test.ts  (7 tests)')
  })

  it.skipIf(problem)('says its triage prompt in the words Aielia uses, with the decisions named as Aielia names its approval kinds', () => {
    expect(design.judgements.triage.system).toBe(TRIAGE_SYSTEM_PROMPT)
    expect(Object.keys(design.decisions)).toEqual(['email_send', 'email_move_to_junk', 'email_organise', 'email_restore'])
    expect(design.ports.inbox.exclude_senders).toEqual(SENDER_EXCLUDED)
    expect(design.ports.inbox.exclude_folders).toEqual(FOLDER_EXCLUDED)
  })
})

// ---------- triage and catch-up ----------

describe('triage and catch-up on the same mailbox and answers', () => {
  it.skipIf(problem)('asks about the same threads in the same batches; the request is the same prompt plus one generic paragraph (D1) and the same facts in another layout (D2)', async () => {
    const x = sides({ extra: [GHOST] })
    await runHw(x)
    await runGen(x)
    const g = x.genCalls()
    expect(x.hwCalls.map((c) => c.ids)).toEqual(g.map((c) => c.ids))
    expect(x.hwCalls.map((c) => c.ids.length)).toEqual([20, 5])
    // D1
    for (const [i, c] of x.hwCalls.entries()) {
      expect(c.system).toBe(TRIAGE_SYSTEM_PROMPT)
      // D1 closed (wave 8): the design says `own_untrusted_notice`, so the generator adds no paragraph
      expect(g[i]!.system).toBe(c.system)
    }
    // D2: every fact a hand-written request shows of a thread is in the generated one
    const msgs = x.s.mailbox.messages
    for (const [i, c] of x.hwCalls.entries()) {
      for (const id of c.ids) {
        const thread = x.s.mailbox.threads.find((t) => t.id === id)!
        for (const m of msgs.filter((m) => m.threadId === id)) {
          for (const fact of [thread.subject, m.from.address, m.date, m.textBody]) {
            expect(c.user, `hand-written ${id}`).toContain(fact)
            expect(g[i]!.user, `generated ${id}`).toContain(fact)
          }
          // the subject of each message is shown by Aielia only; a reply with its own subject shows it there and not in the generated request
          expect(c.user).toContain(m.subject)
        }
      }
      // D2 closed (wave 8): the generated request is the same text, byte for byte
      expect(g[i]!.user).toBe(c.user)
      expect(c.user).toContain('(1 message(s), oldest first)')
    }
    // the options the design gives the call
    expect(g.every((c) => c.temperature === 0 && c.maxTokens === 1024)).toBe(true)
  })

  it.skipIf(problem)('keeps excluded senders, domains and folders out of every request, and withholds the same threads; the hand-written code batches before it drops them, the generated app after (D11)', async () => {
    const x = sides({ withhold: true })
    await runHw(x)
    await runGen(x)
    const withheld = [...x.s.withheld.domain, ...x.s.withheld.address, ...x.s.withheld.folder]
    expect(x.s.withheld.domain.length).toBeGreaterThan(0)
    expect(x.s.withheld.address.length).toBeGreaterThan(0)
    expect(x.s.withheld.folder).toHaveLength(1)
    // text that only a withheld thread holds (several threads share subjects and bodies)
    const textsOf = (ids: string[]) => x.s.mailbox.messages.filter((m) => ids.includes(m.threadId)).flatMap((m) => [m.subject, m.textBody])
    const shown = new Set(textsOf(x.allIds.filter((id) => !withheld.includes(id))))
    const secrets = textsOf(withheld).filter((t) => !shown.has(t))
    expect(secrets.length).toBeGreaterThan(0)
    const asked = (calls: Array<{ ids: string[] }>) => calls.flatMap((c) => c.ids)
    for (const id of withheld) {
      expect(asked(x.hwCalls)).not.toContain(id)
      expect(asked(x.genCalls())).not.toContain(id)
    }
    for (const text of secrets) {
      expect(x.hwCalls.some((c) => c.user.includes(text))).toBe(false)
      expect(x.genCalls().some((c) => c.user.includes(text))).toBe(false)
    }
    expect(asked(x.genCalls()).sort()).toEqual(asked(x.hwCalls).sort())
    const hwHas = Object.keys(await hwRecords(x)).sort()
    const genHas = Object.keys(await genRecords(x)).sort()
    expect(genHas).toEqual(hwHas)
    for (const id of withheld) expect(hwHas).not.toContain(id)
    // D11: Aielia cuts the listing into 20 and then drops what is withheld (16 + 4 asked); the shared batch part lists only readable threads (one call of 19)
    expect(x.hwCalls.map((c) => c.ids.length)).toEqual([16, 4])
    expect(x.genCalls().map((c) => c.ids.length)).toEqual([asked(x.hwCalls).length])
  })

  it.skipIf(problem)('makes no model call and keeps no record while the read setting is off', async () => {
    const x = sides({ mayRead: false })
    await runHw(x)
    await runGen(x)
    expect(x.hwCalls).toEqual([])
    expect(x.genCalls()).toEqual([])
    expect(await hwRecords(x)).toEqual({})
    expect(await genRecords(x)).toEqual({})
  })

  it.skipIf(problem)('writes the same shared fields; differs in triagedAt, userOverridden, waitingOn and the form of dueDate (D3); an unasked answer writes nothing on both', async () => {
    const x = sides({ extra: [GHOST] })
    await runHw(x)
    // the generated clock field reads the real time unless told otherwise: fix it to the hand-written side's time
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(NOW))
    let result: any
    try {
      result = await runGen(x)
    } finally {
      vi.useRealTimers()
    }
    const hw = await hwRecords(x)
    const g = await genRecords(x)
    const ids = Object.keys(hw)
    expect(ids.length).toBeGreaterThan(5)
    for (const id of ids) {
      expect(pick(g[id]), id).toEqual(pick(hw[id]))
      expect(hw[id].userOverridden).toBe(false)
      expect(hw[id].triagedAt).toBe(NOW)
      // D3 closed (wave 8): the whole record is the same, field for field
      expect(g[id], id).toEqual(hw[id])
    }
    const withWaiting = ids.filter((id) => hw[id].waitingOn)
    const withDue = ids.filter((id) => hw[id].dueDate)
    expect(withWaiting.length).toBeGreaterThan(0)
    expect(withDue.length).toBeGreaterThan(0)
    for (const id of withWaiting) expect(g[id].waitingOn).toEqual(hw[id].waitingOn)
    for (const id of withDue) {
      expect(hw[id].dueDate).toBe('2026-11-25T00:00:00.000Z')
      expect(g[id].dueDate).toBe('2026-11-25T00:00:00.000Z')
    }
    expect(hw.ghost).toBeUndefined()
    expect(g.ghost).toBeUndefined()
    expect(result.notAsked).toEqual([])
  })

  it.skipIf(problem)('judges nothing the second time', async () => {
    const x = sides()
    await runHw(x)
    await runGen(x)
    const before = [x.hwCalls.length, x.genCalls().length]
    await runHw(x)
    const again = await runGen(x)
    expect([x.hwCalls.length, x.genCalls().length]).toEqual(before)
    expect(again.written).toEqual([])
    expect(again.alreadyDone.length).toBe(Object.keys(await hwRecords(x)).length)
  })

  it.skipIf(problem)('a new message in a judged thread: the generated app judges it again, Aielia does not (intended: the shared part keeps a basis)', async () => {
    const x = sides()
    await runHw(x)
    await runGen(x)
    const readable = Object.keys(await genRecords(x))[0]!
    const msg = { from: { address: 'ann@example.test' }, subject: 'Re: more', textBody: 'One more thing.', threadId: readable }
    x.hw.provider.deliver(msg)
    x.provider.deliver(msg)
    await syncAccount(x.hw.provider, inner(x.hw).cache)
    const hwBefore = x.hwCalls.length
    const genBefore = x.genCalls().length
    await runHw(x)
    const r = await runGen(x)
    expect(x.hwCalls.length).toBe(hwBefore)
    expect(x.genCalls().length).toBe(genBefore + 1)
    expect(x.genCalls().at(-1)!.ids).toEqual([readable])
    expect(r.written.map((w: any) => w.threadId)).toEqual([readable])
  })

  it.skipIf(problem)('a failed model call writes no record and makes the same number of calls', async () => {
    const x = sides({ failWith: 'overloaded' })
    await runHw(x)
    const r = await runGen(x)
    expect(await hwRecords(x)).toEqual({})
    expect(await genRecords(x)).toEqual({})
    expect(x.genCalls().length).toBe(x.hwCalls.length)
    expect(r.failed.length).toBeGreaterThan(0)
  })

  it.skipIf(problem)('a corrected record survives "again" in Aielia and is overwritten by the generated app (D4)', async () => {
    const x = sides()
    await runHw(x)
    await runGen(x)
    const id = Object.keys(await genRecords(x))[0]!
    const first = (await hwRecords(x))[id]
    const wanted = first.priority === 'low' ? 'high' : 'low'
    await overrideTriage(inner(x.hw).store, id, { priority: wanted }, () => NOW)
    const stored = await x.app.triageStore.get(id)
    await x.app.triageStore.put(id, { ...stored.record, priority: wanted, userOverridden: true }, stored.basis)
    await runHw(x, true)
    await runGen(x, { again: true })
    expect((await hwRecords(x))[id].priority).toBe(wanted)
    // D4 closed (wave 8): the design's `pin` leaves the corrected record alone
    expect((await genRecords(x))[id].priority).toBe(wanted)
  })

  it.skipIf(problem)('reads one folder where Aielia reads every folder but sent, drafts, trash and junk (D5)', async () => {
    const x = sides({ archive: true })
    await runHw(x)
    await runGen(x)
    expect(x.hwCalls.flatMap((c) => c.ids)).toContain(x.s.archived)
    expect(x.genCalls().flatMap((c) => c.ids)).not.toContain(x.s.archived)
  })
})

// ---------- junk move and restore ----------

describe('the junk move, approved, then put back', () => {
  async function junkSides() {
    const x = sides()
    await x.hw.review()
    const r: any = await resultOf(x.hw.app.start('spam'))
    const pending = inner(x.hw).session.list()
    const ids: string[] = pending[0]!.messageIds
    const job = x.app.session.start('junk-mail', { message_ids: ids.join(',') })
    const events: any[] = []
    job.subscribe((e: any) => events.push(e))
    const staged = await job.done
    return { x, hwDecision: r.move.decision, genDecision: events.find((e) => e.kind === 'decision').request, ids, staged }
  }
  const folderOf = async (p: FakeEmailProvider, ids: string[]) => Object.fromEntries(await Promise.all(ids.map(async (id) => [id, (await p.getMessage(id)).folderIds] as const)))

  it.skipIf(problem)('shows the same summary, details, choices, reversibility and fingerprint (the id is random on both sides)', async () => {
    const { hwDecision, genDecision, ids, staged } = await junkSides()
    expect(ids.length).toBeGreaterThan(3)
    expect(staged).toMatchObject({ status: 'done', result: { staged: true, count: ids.length } })
    const { id: a, ...hw } = hwDecision
    const { id: b, ...g } = genDecision
    expect(g).toEqual(hw)
    expect(a).not.toBe(b)
    expect(hw.summary).toBe(`Move ${ids.length} message(s) to Junk`)
    expect(hw.reversible).toBe(true)
    expect(typeof hw.fingerprint).toBe('string')
  })

  it.skipIf(problem)('moves the same messages to junk on a yes, changes nothing before it, and puts the same ones back', async () => {
    const { x, hwDecision, genDecision, ids } = await junkSides()
    const original = await folderOf(x.hwBoxes.provider, ids)
    expect(await folderOf(x.provider, ids)).toEqual(original)
    // staged only: nothing moved yet
    // approve
    const hwDone: any = await resultOf(x.hw.app.resolve(hwDecision.id, { choice: 'approve', fingerprint: hwDecision.fingerprint }))
    const genJob = x.app.session.resolve(genDecision.id, { choice: 'approve', fingerprint: genDecision.fingerprint })
    const genDone: any = await genJob.done
    expect(genDone.status).toBe('done')
    // the wording of the result differs (D12 runtime: mail-decisions.ts words it for a person, organise-tools.ts for a model); the facts are the same
    expect({ status: genDone.result.status, actionId: genDone.result.actionId }).toEqual({ status: hwDone.status, actionId: hwDone.actionId })
    // D12 closed (wave 8): the same words ("mail_move changed 6 message(s) (action act-1). The user can undo it.")
    expect(hwDone.text).toContain(`changed ${ids.length} message(s)`)
    expect(genDone.result.text).toBe(hwDone.text)
    expect(genDone.result.moved).toEqual(ids)
    const moved = await folderOf(x.hwBoxes.provider, ids)
    expect(await folderOf(x.provider, ids)).toEqual(moved)
    expect(Object.values(moved).every((f) => f.length === 1 && f[0] === 'fld-junk')).toBe(true)
    // put back: Aielia applies at once, the generated app asks first (D7)
    const undo: any = await resultOf(x.hw.app.start('undoChange', {}))
    expect(undo.length).toBeGreaterThan(0)
    const restoreJob = x.app.session.start('restore-mail', {})
    const events: any[] = []
    restoreJob.subscribe((e: any) => events.push(e))
    expect(await restoreJob.done).toMatchObject({ status: 'done', result: { staged: true } })
    expect(await folderOf(x.provider, ids)).toEqual(moved) // not yet put back
    const decision = events.find((e) => e.kind === 'decision').request
    const back: any = await x.app.session.resolve(decision.id, { choice: 'approve', fingerprint: decision.fingerprint }).done
    expect(back.result.restored.sort()).toEqual([...ids].sort())
    expect(await folderOf(x.hwBoxes.provider, ids)).toEqual(original)
    expect(await folderOf(x.provider, ids)).toEqual(original)
  })

  it.skipIf(problem)('one restore decision covers both an organise change and a junk move (D10 closed in wave 8)', async () => {
    expect(design.decisions.email_restore.of).toEqual(['email_move_to_junk', 'email_organise'])
    const { x, genDecision, ids } = await junkSides()
    const one = x.s.mailbox.messages.map((m) => m.id).find((id) => !ids.includes(id))!
    // junk move approved
    await x.app.session.resolve(genDecision.id, { choice: 'approve', fingerprint: genDecision.fingerprint }).done
    // organise: star one other message, approved
    const job = x.app.session.start('organise-mail', { message_ids: one, change: 'star' })
    const events: any[] = []
    job.subscribe((e: any) => events.push(e))
    expect(await job.done).toMatchObject({ status: 'done', result: { staged: true, count: 1 } })
    const organise = events.find((e) => e.kind === 'decision').request
    await x.app.session.resolve(organise.id, { choice: 'approve', fingerprint: organise.fingerprint }).done
    expect((await x.provider.getMessage(one)).flags.starred).toBe(true)
    // the same restore puts back the newest of them (the star), then the junk move
    for (const check of [async () => expect((await x.provider.getMessage(one)).flags.starred).toBe(false), async () => expect((await x.provider.getMessage(ids[0]!)).folderIds).not.toEqual(['fld-junk'])]) {
      const restore = x.app.session.start('restore-mail', {})
      const ev: any[] = []
      restore.subscribe((e: any) => ev.push(e))
      expect(await restore.done).toMatchObject({ status: 'done', result: { staged: true } })
      const d = ev.find((e) => e.kind === 'decision').request
      await x.app.session.resolve(d.id, { choice: 'approve', fingerprint: d.fingerprint }).done
      await check()
    }
  })

  it.skipIf(problem)('moves nothing when the person declines', async () => {
    const { x, genDecision, ids } = await junkSides()
    const original = await folderOf(x.provider, ids)
    const done: any = await x.app.session.resolve(genDecision.id, { choice: 'decline', fingerprint: genDecision.fingerprint }).done
    expect(done.result.declined).toBe(true)
    expect(await folderOf(x.provider, ids)).toEqual(original)
  })
})

// ---------- send ----------

describe('the send decision behind its switch', () => {
  const OFF_THREAD = { to: 'stranger@example.org', cc: 'c@x.org', bcc: 'b@x.org', subject: 'Re: lunch', body: 'See you at one.' }

  /** Aielia's wiring for sending (OfflineEmailSession.runReply), behind a GuardedProvider as a connected account has it. */
  function handWrittenSend(provider: FakeEmailProvider, send: boolean) {
    const guarded = new GuardedProvider(provider, () => ({ move: true, send, delete: false }))
    const sender = new SendCoordinator(guarded)
    const staged: any[] = []
    const session = createAppSession({
      name: 'email-send',
      approvals: createApprovals({ store: memoryStore(), kinds: { [SEND_KIND]: sendKind(sender) } }),
      actions: {
        send: {
          input: z.object({ threadId: z.string().optional(), to: z.string(), cc: z.string(), bcc: z.string(), subject: z.string(), body: z.string() }),
          stop: 'none',
          takesMessages: false,
          async run(i: any, ctx: any) {
            const list = (v: string) => v.split(',').map((a) => ({ address: a.trim() }))
            const s = await sender.stage({ ...(i.threadId ? { threadId: i.threadId } : {}), to: list(i.to), cc: list(i.cc), bcc: list(i.bcc), subject: i.subject, textBody: i.body })
            staged.push(s)
            return { staged: s, decision: await ctx.stage(SEND_KIND, { stagedId: s.id }) }
          },
        },
      },
    })
    return { session, staged }
  }

  async function sendSides(send: boolean) {
    const x = sides({ send })
    const threadId = x.s.mailbox.threads.find((t) => t.folderIds.includes('fld-inbox'))!.id
    const hwSend = handWrittenSend(x.hwBoxes.provider, send)
    const hwJob: any = await resultOf(hwSend.session.start('send', { ...OFF_THREAD, threadId }))
    const events: any[] = []
    const job = x.app.session.start('send-mail', { to: OFF_THREAD.to, cc: OFF_THREAD.cc, bcc: OFF_THREAD.bcc, subject: OFF_THREAD.subject, body: OFF_THREAD.body, thread_id: threadId })
    job.subscribe((e: any) => events.push(e))
    const staged = await job.done
    return { x, hwSend, hwDecision: hwJob.decision, genDecision: events.find((e) => e.kind === 'decision').request, staged, threadId }
  }
  const sent = async (p: FakeEmailProvider) => (await p.listMessages('fld-sent', { limit: 500 })).items.map((m) => ({ to: m.to.map((a) => a.address).sort(), cc: m.cc.map((a) => a.address), subject: m.subject, text: m.textBody }))

  it.skipIf(problem)('shows the same approval: summary, details (the whole message), warnings and fingerprint', async () => {
    const { hwDecision, genDecision, staged, hwSend } = await sendSides(false)
    expect(staged).toMatchObject({ status: 'done', result: { staged: true, count: 1 } })
    const { id: a, ...hw } = hwDecision
    const { id: b, ...g } = genDecision
    expect(g).toEqual(hw)
    expect(a).not.toBe(b)
    expect(hw.warnings).toEqual(['stranger@example.org was not on this thread', 'c@x.org was not on this thread', 'b@x.org was not on this thread'])
    expect(hw.details).toBe(hwSend.staged[0].approvalText)
  })

  it.skipIf(problem)('sends nothing on a yes while the switch is off, on both sides', async () => {
    const { x, hwSend, hwDecision, genDecision } = await sendSides(false)
    const before = await sent(x.provider)
    const hwDone: any = await hwSend.session.resolve(hwDecision.id, { choice: 'approve', fingerprint: hwDecision.fingerprint }).done
    const genDone: any = await x.app.session.resolve(genDecision.id, { choice: 'approve', fingerprint: genDecision.fingerprint }).done
    expect(hwDone.status).toBe('failed')
    expect(genDone.status).toBe('failed')
    expect(await sent(x.provider)).toEqual(before)
    expect(await sent(x.hwBoxes.provider)).toEqual(before)
  })

  it.skipIf(problem)('sends the same message on a yes once the switch is on', async () => {
    const { x, hwSend, hwDecision, genDecision } = await sendSides(true)
    const before = (await sent(x.provider)).length
    const hwDone: any = await hwSend.session.resolve(hwDecision.id, { choice: 'approve', fingerprint: hwDecision.fingerprint }).done
    const genDone: any = await x.app.session.resolve(genDecision.id, { choice: 'approve', fingerprint: genDecision.fingerprint }).done
    expect(hwDone.status).toBe('done')
    expect(genDone.status).toBe('done')
    expect(hwDone.result.status).toBe('sent')
    expect(genDone.result.status).toBe('sent')
    const a = await sent(x.hwBoxes.provider)
    const b = await sent(x.provider)
    expect(a.length).toBe(before + 1)
    expect(b).toEqual(a)
    expect(a.find((m) => m.subject === 'Re: lunch')).toMatchObject({ to: ['stranger@example.org'], cc: ['c@x.org'], text: 'See you at one.' })
  })
})

// ---------- features and the spend cap ----------

describe('features and the spend cap', () => {
  it.skipIf(problem)('organise-without-asking is off by default on both sides, and nothing in the generated app reads it (D8)', async () => {
    const x = sides()
    const states = await x.app.features.states()
    expect(states.map((s: any) => [s.id, s.value])).toEqual([['organise-without-asking', false]])
    expect(DEFAULT_MAIL_PERMISSIONS.organiseWithoutAsking).toBe(false)
    expect(design.decisions).not.toHaveProperty('organise')
  })

  it.skipIf(problem)('the generated app always has a spend cap; Aielia has none until the owner sets one (D9)', () => {
    const { config } = gen.settings.resolve({})
    // D9 closed (wave 8): `model.cap: optional`, the setting has no default
    expect(config.budgetUsd).toBeUndefined()
    expect(DEFAULT_MAIL_PERMISSIONS).not.toHaveProperty('spendCapUsd')
  })
})
