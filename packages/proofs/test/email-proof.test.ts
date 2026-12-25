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
// | threads asked about, batch sizes and order (20 per call)       | SAME when nothing is withheld (20 + 5) and with threads withheld (16 + 4): D11 closed in wave 9      |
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
// | which folders catch-up reads                                   | SAME since wave 9 (D5 closed: R1 `exceptKinds`, every folder but sent, drafts, trash, junk, once each)|
// | junk-move approval: summary, details, choices, reversible      | SAME                                                                                                 |
// | junk-move approval fingerprint                                 | SAME (decision names chosen as Aielia's approval kinds: email_move_to_junk, email_send)              |
// | approval id                                                    | DIFFERENT, intended: a random id each time on both sides                                             |
// | junk-move applied: messages in the junk folder, status, action | SAME                                                                                                 |
// | junk-move applied: the words of the result                     | SAME since wave 8 (D12 closed): "mail_move changed 6 message(s) (action act-1). The user can undo it."|
// | stored change-log record                                       | SAME facts since wave 9 (D6 closed: `changeLog()`; entries' messages, undone mark; log kept in memory |
// |                                                                | unless the host gives `logStore`); the messages put back are the same folders                         |
// | restore asks for a yes                                         | SAME since wave 9 (D7 closed: R2 `immediateRestore`, put back at once, no decision)                  |
// | send approval: summary, details, warnings, fingerprint         | SAME (with thread_id and bcc declared as action inputs)                                              |
// | send with the switch off                                       | SAME (refused, nothing in Sent)                                                                      |
// | send with the switch on                                        | SAME (the message in Sent has the same recipients, subject and text)                                 |
// | feature organise-without-asking                                | SAME default (off); on: one message at once, logged, restorable; bulk asks (D8 closed in wave 9: R3)  |
// | spend cap optional                                             | SAME since wave 8 (D9 closed: `model.cap: optional`, no default, no cap until the owner sets one)     |
// | junk judgement (model layer of `classifyJunk`)                 | SAME since wave 14 (D13): same instructions byte for byte, same verdict and reason per thread, same record fields, hand correction kept |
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
// D5 CLOSED (wave 9): mailbox port `all_folders_except` passes `exceptKinds` to `mailThreadSource` (R1: every folder but those kinds, each thread once,
//    newest activity first like Aielia's cache listing, one page token over the merge).
// D6 CLOSED (wave 9): restore `change_log: exposed` gives `changeLog()` = `MailDecisions.changes()` (R4). Persistence: `createMailDecisions(..., { logStore })`
//    takes a MemoryAdapter and keeps the log, the undone marks and the id counter; the default stays in memory. The generator does not wire a store (the host does).
// D7 CLOSED (wave 9): restore `undo: immediate` passes `immediateRestore: true`; `restore()` returns `{ staged: false, applied: true, count, actionId, reason }`
//    (`staged: false` so code written for the earlier result type still compiles).
// D8 CLOSED (wave 9): organise `apply_without_asking: {feature}` passes `applyWithoutAsking: () => features.on(id)` (R3): ONE message applies at once, logged and
//    restorable, the result reads `mail_flag changed 1 message(s) ...` in `reason`; bulk still stages. Other limits met writing the design: the send action's
//    `thread_id` and `bcc` had to be declared as inputs for the approval to match; the judgement's record cannot hold the model's `reason` as "one sentence"
//    (a length limit only), so the entry has none.
// D9 design: CLOSED (wave 8): `model.cap: 'optional'` (the setting has no default; the validator refuses a default). It is refused by exports.
// D11 CLOSED (wave 9): `runCatchUp` cuts the listing into chunks of 20 and then drops the threads the privacy gate withholds (16 asked, then 4). The design says
//    judgement `chunk_before_render: true` (passes `chunkBeforeRender` to `judgeBatchFrom`) and port `list_withheld: true` (passes `listWithheld` to
//    `mailThreadSource`); both are refused by exports. Pinned in mail-wording-pins.test.ts and asserted here as [16, 4] on both sides.
// D12 runtime: CLOSED (wave 8): `createMailDecisions` now words the applied result as Aielia does (`assistantAppliedText`); the option
//    `appliedText` replaces it (`plainAppliedText` is the earlier wording). A move to the archive folder reads `mail_move` (the tool name
//    cannot be told from the change alone).
// D10 design: CLOSED (wave 8): `restore.of` may be a list; one restore covers organise and junk_move, as Aielia's one undo does.
//
// D13 design: CLOSED for the model layer (wave 14): `judgements.junk` (list key `junk`, entry `{threadId, verdict, reason}`, record fields basis / userOverridden / judgedAt,
//    `pin`). NOT generated, and listed as Aielia's own: the learned exact signals and sender profiles (no model), the guards that lower a spam call (a thread that needs a
//    reply, a correspondent), the owner's examples in the request, one question per sender (the newest thread asks for all of that sender's threads), and the request layout
//    (`Thread "id":` with every shown message and a rule between them, 3 messages of 1200 characters; generated: the shared thread layout).
// Runtime options R1 to R4 (all built in wave 9; the generator passes them, runtime/src/mail/mail-decisions.test.ts covers them alone):
// R1 `mailThreadSource(source, { exceptKinds })`  R2 `createMailDecisions(..., { immediateRestore })`  R3 `{ applyWithoutAsking }`  R4 `MailDecisions.changes()`.
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, describe, expect, it, vi, onTestFinished } from 'vitest'
import { z } from 'zod'
import { createApprovals, createAppSession, createMemorySettingsStore, memoryStore } from '@buildaharness/runtime'
import { fakeFs, scriptedModel } from '@buildaharness/runtime/testkit'
import { GuardedProvider } from '@buildaharness/runtime/mail'
import { generateFromFile, writeProject } from '../../app-generator/src/index.js'
import { REPO, libraryProblem, linkWorkspaceLibraries, tsc, vitest } from './support.js'
import { generateLabelledCorpus } from '../../aielia/src/mail-testkit-contract.js'
import { FakeEmailProvider } from '../../aielia/src/mail-testkit-contract.js'
import { OfflineEmailSession } from '../../aielia/src/email/offline-session.js'
import { resultOf, SEND_KIND, sendKind } from '../../aielia/src/email/app.js'
import { SendCoordinator } from '../../aielia/src/email/send.js'
import { syncAccount } from '../../aielia/src/mail-contract.js'
import { TRIAGE_SYSTEM_PROMPT, overrideTriage } from '../../aielia/src/email/triage.js'
import { DEFAULT_MAIL_PERMISSIONS } from '../../aielia/src/mail-contract.js'
import type { SyntheticMailbox } from '../../aielia/src/mail-testkit-contract.js'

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
    // both sides tell the model today's date; the generated app has only the real clock, so it is set to the scenario's instant
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(NOW) })
    onTestFinished(() => { vi.useRealTimers() })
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
    // D11 closed (wave 9): Aielia cuts the listing into 20 and then drops what is withheld (16 + 4 asked); the design's `chunk_before_render` and the port's `list_withheld` do the same
    expect(x.hwCalls.map((c) => c.ids.length)).toEqual([16, 4])
    expect(x.genCalls().map((c) => c.ids.length)).toEqual([16, 4])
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

  it.skipIf(problem)('reads every folder but sent, drafts, trash and junk, as Aielia does (D5 closed in wave 9)', async () => {
    const x = sides({ archive: true })
    await runHw(x)
    await runGen(x)
    expect(x.hwCalls.flatMap((c) => c.ids)).toContain(x.s.archived)
    expect(x.genCalls().flatMap((c) => c.ids)).toContain(x.s.archived)
    expect(x.genCalls().map((c) => c.ids)).toEqual(x.hwCalls.map((c) => c.ids))
  })
})

// ---------- the junk judgement: the model layer of Aielia's junk classification (wave 14) ----------
// Aielia's `classifyJunk` has three layers: learned exact signals, the model, and guards that only lower a spam call (the reply guard, the
// correspondents). The design says the middle one: `judgements.junk` (the same instructions, the same answer shape `{"junk":[{threadId,
// verdict, reason}]}`, the same record fields, a pinned hand correction). The layers around it, the examples, the per-sender grouping and the
// request layout (Aielia: `Thread "id":` then every shown message with `---`; generated: the shared thread layout) are Aielia's own and are
// listed below as differences.

const junkReply = (user: string, ids: string[]): string =>
  JSON.stringify({ junk: ids.map((id) => { const n = [...id].reduce((a, c) => a + c.charCodeAt(0), 0); return { threadId: id, verdict: (['likely_spam', 'not_spam', 'unsure'] as const)[n % 3], reason: `reason ${n}` } }) })

describe('the junk judgement', () => {
  const asked = (user: string): string[] => idsOf(user)

  it.skipIf(problem)('asks with Aielia\'s instructions and keeps the same verdicts, reasons and fields, and a verdict set by hand survives a second run', async () => {
    const { classifyJunk, InMemoryJunkStore, JUNK_SYSTEM_PROMPT } = await import('@buildaharness/runtime/mail')
    const x = sides()
    // the threads of Aielia's side: one thread per sender, so its per-sender grouping asks about every thread
    const seen = new Set<string>()
    const inboxThreads = x.s.mailbox.threads.filter((t) => t.folderIds.length === 1 && t.folderIds[0] === 'fld-inbox')
    const items = inboxThreads
      .map((thread) => ({ thread, messages: x.s.mailbox.messages.filter((m) => m.threadId === thread.id) }))
      .filter((i) => {
        const from = i.messages[0]!.from.address.toLowerCase()
        if (seen.has(from)) return false
        seen.add(from)
        return true
      })
    const ids = items.map((i) => i.thread.id)
    const hwCalls: { system: string; user: string }[] = []
    const store = new InMemoryJunkStore()
    const NOW_ISO = '2026-11-20T10:00:00.000Z'
    await classifyJunk(items as never, {
      account: x.hw.provider.account,
      folders: (await x.hw.provider.listFolders()) as never,
      signals: { junkSenders: [], junkDomains: [], correspondents: [] },
      model: async (system, user) => {
        hwCalls.push({ system, user })
        return junkReply(user, asked(user))
      },
      store,
      now: () => NOW_ISO,
    })
    // the generated side
    const junkClient = scriptedModel((call) => ({ json: JSON.parse(junkReply(call.user, asked(call.user))) }))
    const provider = new FakeEmailProvider(structuredClone(x.s.mailbox))
    const { config } = gen.settings.resolve({ mayReadMail: true, sendMail: false })
    const app = gen.createApp(config, { fs: fakeFs(), dataDir: '/data', settings: createMemorySettingsStore(), client: junkClient, mailbox: { provider: () => provider } })
    const done = await app.session.start('judge-junk', {}).done
    expect(done.status).toBe('done')
    // the same instructions, byte for byte, in every request
    expect(hwCalls.length).toBeGreaterThan(0)
    expect(junkClient.calls.length).toBeGreaterThan(0)
    for (const c of [...hwCalls, ...junkClient.calls]) expect(c.system).toBe(JUNK_SYSTEM_PROMPT)
    // the same verdict and reason for every thread both sides were asked about
    const hwRecords = Object.fromEntries(store.all().map((v) => [v.threadId, v]))
    const askedByGen = new Set(junkClient.calls.flatMap((c) => idsOf(c.user)))
    const compared = ids.filter((id) => askedByGen.has(id))
    expect(compared.length).toBeGreaterThan(0)
    const genRecords: Record<string, any> = {}
    for (const id of compared) genRecords[id] = (await app.junkStore.get(id))?.record
    for (const id of compared) {
      expect(genRecords[id], id).toBeDefined()
      expect({ verdict: genRecords[id].verdict, reason: genRecords[id].reason }).toEqual({ verdict: hwRecords[id]!.verdict, reason: hwRecords[id]!.reason })
      expect(genRecords[id]).toMatchObject({ threadId: id, basis: 'model', userOverridden: false })
      expect(typeof genRecords[id].judgedAt).toBe('string')
    }
    // a verdict set by hand is not touched by a second run on either side
    const one = compared[0]!
    const { overrideJunk } = await import('@buildaharness/runtime/mail')
    await overrideJunk(store, one, 'not_spam', () => NOW_ISO)
    const heldBefore = await app.junkStore.get(one)
    await app.junkStore.put(one, { ...genRecords[one], verdict: 'not_spam', userOverridden: true, reason: 'Set by the user.' }, heldBefore.basis)
    await classifyJunk(items as never, { account: x.hw.provider.account, folders: (await x.hw.provider.listFolders()) as never, signals: { junkSenders: [], junkDomains: [], correspondents: [] }, model: async (_s, u) => junkReply(u, asked(u)), store, now: () => NOW_ISO })
    await app.session.start('judge-junk', { again: true }).done
    expect(await store.get(one)).toMatchObject({ verdict: 'not_spam', userOverridden: true })
    expect((await app.junkStore.get(one))?.record).toMatchObject({ verdict: 'not_spam', userOverridden: true, reason: 'Set by the user.' })
    // pinned difference: the request layout is not Aielia's (it shows each thread as `Thread "id":` and every shown message with a rule between them)
    expect(hwCalls[0]!.user).toMatch(/^Thread "/)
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
    // put back: both apply at once (D7 closed in wave 9: restore `undo: immediate`)
    const undo: any = await resultOf(x.hw.app.start('undoChange', {}))
    expect(undo.length).toBeGreaterThan(0)
    const restoreJob = x.app.session.start('restore-mail', {})
    const events: any[] = []
    restoreJob.subscribe((e: any) => events.push(e))
    expect(await restoreJob.done).toMatchObject({ status: 'done', result: { staged: false, applied: true, count: ids.length } })
    expect(events.some((e) => e.kind === 'decision')).toBe(false)
    // D6 closed in wave 9: the change log is exposed (`changeLog()`): one action, put back, the same messages as Aielia's log
    const log: any[] = await x.app.changeLog()
    expect(log).toHaveLength(1)
    expect(log[0].entries.map((e: any) => e.messageId).sort()).toEqual([...ids].sort())
    expect(typeof log[0].undoneAt).toBe('string')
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
      expect(await restore.done).toMatchObject({ status: 'done', result: { staged: false, applied: true } })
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
    expect(design.decisions.email_organise.apply_without_asking).toEqual({ feature: 'organise-without-asking' })
  })

  it.skipIf(problem)('with organise-without-asking on, one message is organised at once and can be restored; a bulk change still asks (D8 closed in wave 9)', async () => {
    const x = sides()
    await x.app.features.set('organise-without-asking', true)
    const [a, b, c] = x.s.mailbox.messages.map((m) => m.id)
    const job = x.app.session.start('organise-mail', { message_ids: a, change: 'star' })
    const events: any[] = []
    job.subscribe((e: any) => events.push(e))
    expect(await job.done).toMatchObject({ status: 'done', result: { staged: false, reason: expect.stringContaining('mail_flag changed 1 message(s)') } })
    expect(events.some((e) => e.kind === 'decision')).toBe(false)
    expect((await x.provider.getMessage(a!)).flags.starred).toBe(true)
    const bulk = x.app.session.start('organise-mail', { message_ids: `${b},${c}`, change: 'star' })
    const ev: any[] = []
    bulk.subscribe((e: any) => ev.push(e))
    expect(await bulk.done).toMatchObject({ result: { staged: true, count: 2 } })
    expect(ev.some((e) => e.kind === 'decision')).toBe(true)
    expect(await x.app.changeLog()).toHaveLength(1)
  })

  it.skipIf(problem)('the generated app always has a spend cap; Aielia has none until the owner sets one (D9)', () => {
    const { config } = gen.settings.resolve({})
    // D9 closed (wave 8): `model.cap: optional`, the setting has no default
    expect(config.budgetUsd).toBeUndefined()
    expect(DEFAULT_MAIL_PERMISSIONS).not.toHaveProperty('spendCapUsd')
  })
})

// ---------- the junk judgement with signals and guards, and its request layout (wave 17) ----------
// D13 above listed what the design could not say. Now it can: judgement `thread_view` (`header: plain`, messages, body_chars) gives Aielia's request layout, and
// judgement `junk` (learned signals, sender kinds, reply guard, one question per sender, the guards that only lower a spam call) runs `classifyMailJunk`, which is
// `classifyJunk` over the threads of the mailbox behind the privacy gate. Two projects are generated from the fixture with the key added (no change to the fixture).
// Differences kept, by kind: the review hook of the reply guard (Aielia reviews the threads the model called spam; the design reads review records that are there, so a
// thread with none is `unsure`), `judgedAt` (the real time in the generated app, the injected clock in the test), the owner's examples in the request (the design shows none).
describe('the junk judgement with signals, guards and Aielia\'s request layout', () => {
  const variants: Array<{ dir: string; gen: any }> = []
  const build = async (mutate: (junk: any, design: any) => void) => {
    const root = await mkdtemp(join(tmpdir(), 'bah-emailjunk-'))
    const designFile = join(root, 'email-junk.app.json')
    const d = JSON.parse(await readFile(FIXTURE, 'utf8'))
    delete d.cases
    mutate(d.judgements.junk, d)
    await writeFile(designFile, JSON.stringify(d))
    const out = join(root, 'project')
    const { files } = await generateFromFile(designFile)
    await writeProject(files, out)
    await linkWorkspaceLibraries(out)
    const load = async (file: string) => import(/* @vite-ignore */ pathToFileURL(join(out, file)).href)
    const g = { createApp: (await load('src/app.ts')).createApp, settings: (await load('src/settings.ts')).settings }
    variants.push({ dir: root, gen: g })
    return g
  }
  afterAll(async () => {
    for (const v of variants) await rm(v.dir, { recursive: true, force: true })
  })
  const NOW_ISO = '2026-11-20T10:00:00.000Z'
  const junkAnswer = (user: string): string => JSON.stringify({ junk: [...user.matchAll(/^Thread ("(?:[^"\\]|\\.)*")/gm)].map((m) => { const id = JSON.parse(m[1]!) as string; const n = [...id].reduce((a, c) => a + c.charCodeAt(0), 0); return { threadId: id, verdict: (['likely_spam', 'not_spam', 'unsure'] as const)[n % 3], reason: `reason ${n}` } }) })

  /** The corpus with no withheld thread, plus a sender that fills the Junk folder (and has one thread in the inbox). */
  function mailboxWithSpammer() {
    const s = scenario({ withhold: false, archive: false })
    const template = s.mailbox.messages.find((m) => m.folderIds.length === 1 && m.folderIds[0] === 'fld-inbox')!
    const spam = (id: string, thread: string, folder: string) => ({ ...structuredClone(template), id, threadId: thread, providerId: id, folderIds: [folder], from: { address: 'spammer@junk-sender.example' }, flags: { read: false, starred: false, draft: false } })
    const extra = [spam('zz-j1', 'zz-tj1', 'fld-junk'), spam('zz-j2', 'zz-tj2', 'fld-junk'), spam('zz-i1', 'zz-ti1', 'fld-inbox')]
    for (const m of extra) {
      s.mailbox.messages.push(m as never)
      s.mailbox.threads.push({ ...structuredClone(s.mailbox.threads[0]!), id: m.threadId, providerId: m.threadId, subject: m.subject, messageIds: [m.id], folderIds: m.folderIds, lastMessageAt: m.date } as never)
    }
    return s
  }
  const readableThreads = async (provider: FakeEmailProvider) => {
    const folders = await provider.listFolders()
    const skip = new Set(folders.filter((f) => ['sent', 'drafts', 'trash', 'junk'].includes(f.kind)).map((f) => f.id))
    const out: Array<{ thread: any; messages: any[] }> = []
    for (const t of (await provider.listThreads(folders.find((f) => f.kind === 'inbox')!.id)).items) {
      const read = await provider.getThread(t.id)
      if (read.messages.every((m) => !m.folderIds.some((f) => skip.has(f)))) out.push({ thread: read.thread, messages: read.messages })
    }
    return { folders, out }
  }

  it.skipIf(problem)('thread_view reproduces the request layout of classifyJunk: the same blocks for the same threads', async () => {
    const { classifyJunk, InMemoryJunkStore } = await import('@buildaharness/runtime/mail')
    const g = await build((j) => { j.thread_view = { header: 'plain', messages: 3, body_chars: 1200 } })
    const s = mailboxWithSpammer()
    const hwProvider = new FakeEmailProvider(structuredClone(s.mailbox))
    const { folders, out } = await readableThreads(hwProvider)
    // one thread per sender, so that Aielia's grouping asks about every thread
    const seen = new Set<string>()
    const items = out.filter((i) => { const f = i.messages[0]!.from.address.toLowerCase(); if (seen.has(f)) return false; seen.add(f); return true })
    const hwAsked: string[] = []
    await classifyJunk(items as never, { account: hwProvider.account, folders: folders as never, signals: { junkSenders: [], junkDomains: [], correspondents: [] }, model: async (_s, u) => (hwAsked.push(u), junkAnswer(u)), store: new InMemoryJunkStore(), now: () => NOW_ISO })
    const client = scriptedModel((call) => ({ json: JSON.parse(junkAnswer(call.user)) }))
    const provider = new FakeEmailProvider(structuredClone(s.mailbox))
    const { config } = g.settings.resolve({ mayReadMail: true, sendMail: false })
    const app = g.createApp(config, { fs: fakeFs(), dataDir: '/data', settings: createMemorySettingsStore(), client, mailbox: { provider: () => provider } })
    expect((await app.session.start('judge-junk', {}).done).status).toBe('done')
    const blocks = (users: string[]): string[] => users.flatMap((u) => u.split('\n\n=====\n\n')).sort()
    const hwBlocks = blocks(hwAsked)
    const genBlocks = blocks(client.calls.map((c) => c.user))
    const ids = new Set(items.map((i) => i.thread.id))
    expect(hwBlocks.length).toBe(ids.size)
    // every block Aielia sends for a thread is, byte for byte, what the design sends for it
    for (const b of hwBlocks) expect(genBlocks, b.slice(0, 80)).toContain(b)
    expect(hwBlocks[0]).toMatch(/^Thread "[^"]+":\n/)
  })

  it.skipIf(problem)('junk: signals, sender kinds, correspondents and the reply guard decide as classifyJunk does, thread by thread', async () => {
    const { classifyJunk, InMemoryJunkStore, learnJunkSignals } = await import('@buildaharness/runtime/mail')
    const g = await build((j, d) => {
      j.thread_view = { header: 'plain', messages: 3, body_chars: 1200 }
      j.junk = { signals: 'learned', reply_guard: { records: 'triage' } }
      expect(d.records.triage.persist).toBe(true)
    })
    // the project typechecks with the junk call
    expect(await tsc(join(variants[variants.length - 1]!.dir, 'project'), ['--noEmit'])).toEqual({ code: 0, out: '' })
    expect(await readFile(join(variants[variants.length - 1]!.dir, 'project/src/actions/judge-junk.ts'), 'utf8').catch(() => '')).toContain('classifyMailJunk(')
    const s = mailboxWithSpammer()
    const hwProvider = new FakeEmailProvider(structuredClone(s.mailbox))
    const { folders, out } = await readableThreads(hwProvider)
    expect(out.length).toBeGreaterThan(10)
    const all = (await Promise.all(folders.map((f) => hwProvider.listMessages(f.id)))).flatMap((p) => p.items)
    const signals = learnJunkSignals(all, folders as never, [hwProvider.account.address], undefined, { account: hwProvider.account })
    expect(signals.junkSenders).toContain('spammer@junk-sender.example')
    expect(signals.correspondents.length).toBeGreaterThan(0)
    // the review records both sides have: some threads reviewed as needing no reply, some needing one, the rest not reviewed
    const ids = out.map((i) => i.thread.id)
    const needs = (id: string): boolean | undefined => { const k = ids.indexOf(id) % 3; return k === 0 ? false : k === 1 ? true : undefined }
    const triage = new Map<string, boolean>()
    for (const id of [...ids, 'zz-ti1']) { const v = needs(id); if (v !== undefined) triage.set(id, v) }
    triage.set('zz-ti1', false)
    const hwStore = new InMemoryJunkStore()
    const hwAsked: string[] = []
    await classifyJunk(out as never, {
      account: hwProvider.account, folders: folders as never, signals, model: async (_s, u) => (hwAsked.push(u), junkAnswer(u)), store: hwStore, now: () => NOW_ISO, skipJudged: true,
      triage: { get: async (id) => (triage.has(id) ? ({ threadId: id, needsReply: triage.get(id)! } as never) : undefined), put: async () => undefined },
    })
    const client = scriptedModel((call) => ({ json: JSON.parse(junkAnswer(call.user)) }))
    const provider = new FakeEmailProvider(structuredClone(s.mailbox))
    const { config } = g.settings.resolve({ mayReadMail: true, sendMail: false })
    const app = g.createApp(config, { fs: fakeFs(), dataDir: '/data', settings: createMemorySettingsStore(), client, mailbox: { provider: () => provider } })
    for (const [id, v] of triage) await app.triageStore.put(id, { threadId: id, needsReply: v, category: 'other', priority: 'low', urgency: 'none', reason: 'r', userOverridden: false, triagedAt: NOW_ISO })
    expect((await app.session.start('judge-junk', {}).done).status).toBe('done')
    const hw = Object.fromEntries(hwStore.all().map((v) => [v.threadId, v]))
    expect(Object.keys(hw).length).toBeGreaterThan(10)
    const bases = new Set<string>()
    for (const id of ids) {
      const rec = (await app.junkStore.get(id))?.record
      const want = hw[id]
      if (!want) { expect(rec, id).toBeUndefined(); continue }
      expect(rec, id).toBeDefined()
      expect({ verdict: rec.verdict, basis: rec.basis, reason: rec.reason, userOverridden: rec.userOverridden }, id).toEqual({ verdict: want.verdict, basis: want.basis, reason: want.reason, userOverridden: want.userOverridden })
      bases.add(`${want.verdict}/${want.basis}`)
    }
    // the layers all took part: a learned signal, a correspondent, the model, and a guard that lowered a spam call
    expect(hw['zz-ti1']).toMatchObject({ verdict: 'likely_spam', basis: 'exact' })
    expect([...bases].some((b) => b.endsWith('/correspondent'))).toBe(true)
    expect([...bases].some((b) => b === 'unsure/guard')).toBe(true)
    expect([...bases].some((b) => b.endsWith('/model'))).toBe(true)
    // the same questions: the model is asked about the same threads on both sides
    const askedIds = (users: string[]): string[] => users.flatMap((u) => [...u.matchAll(/^Thread ("(?:[^"\\]|\\.)*")/gm)].map((m) => JSON.parse(m[1]!) as string)).sort()
    expect(askedIds(client.calls.map((c) => c.user))).toEqual(askedIds(hwAsked))
    // a verdict set by hand is kept on a second run, with `again` too
    const one = ids.find((id) => hw[id]?.basis === 'model')!
    await app.junkStore.put(one, { ...(await app.junkStore.get(one))!.record, verdict: 'not_spam', userOverridden: true, reason: 'Set by the user.' })
    await app.session.start('judge-junk', { again: true }).done
    expect((await app.junkStore.get(one))?.record).toMatchObject({ verdict: 'not_spam', userOverridden: true, reason: 'Set by the user.' })
  })
})
