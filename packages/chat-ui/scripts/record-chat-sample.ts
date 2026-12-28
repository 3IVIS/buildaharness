/**
 * Records the sample a visitor with no key sees in Aielia Chat (src/sample/chat-sample-recording.json).
 *
 * Runs one request on invented data through the real assistant, set up as the web build sets it up (same features, reminder tools only, no
 * files, commands or email), with the local Claude CLI as the model: first without approval (the gate), then approved (the reminders are set).
 * The page replays it with no model call. Run it again to refresh the sample:
 *
 *   cd packages/chat-ui && npx vite-node scripts/record-chat-sample.ts
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PersonalAssistant, WEB_FEATURES, buildAssistantOptions, localDateTime } from '@buildaharness/aielia'
import { FileSystemAdapter, InMemoryReminderStore, type ILLMClient } from '@buildaharness/runtime'
// eslint-disable-next-line layers/direction -- a recording script run by hand, not part of the app
import { nodeFsBackend } from '@buildaharness/app-node'
// Node-only, so not in the package's browser exports.
import { ClaudeCliLLMClient } from '../../aielia/src/claude-cli-llm-client'
import { toAssistantConfig } from '../src/shared-ui/connection'

const MODEL = process.env.SAMPLE_MODEL ?? 'sonnet'
const MAX_CALLS = 15
const MESSAGE = 'Set three reminders for me: water the office ferns Monday at 9:00, send Priya the workshop agenda Wednesday at 14:00, and ring the print shop about the posters Friday at 10:00.'
const OUT = fileURLToPath(new URL('../src/sample/chat-sample-recording.json', import.meta.url))

const dir = mkdtempSync(join(tmpdir(), 'chat-sample-'))
const backend = nodeFsBackend()
const reminders = new InMemoryReminderStore(new FileSystemAdapter({ backend, baseDir: dir, namespace: 'reminders' }))
// The CLI model runs its tools in a subprocess that writes to the same reminders file. Its file tools only reach this empty folder.
const cli = new ClaudeCliLLMClient({ model: MODEL, fileTools: { workspaceRoot: dir }, remindersFile: join(dir, 'reminders', 'reminders.json') })

let calls = 0
const counted = (): void => { if (++calls > MAX_CALLS) throw new Error(`more than ${MAX_CALLS} model calls`) }
const llm: ILLMClient = {
  nativeToolCalls: false,
  callChat: (m, o) => { counted(); return cli.callChat(m, o) },
  callChatSync: (m, o) => { counted(); return cli.callChatSync(m, o) },
  callChatStructured: (m, t, o) => { counted(); return cli.callChatStructured(m, t, o) },
}

const config = { ...toAssistantConfig(undefined, {}), llmBackend: 'claude-cli' as const, model: MODEL }
const assistant = await PersonalAssistant.create({
  ...buildAssistantOptions(config, { llmClient: llm, features: WEB_FEATURES, reminderStore: reminders }),
  offerReminderTools: true,
  reminderClock: () => new Date(),
})

const gate = await assistant.turn(MESSAGE, { sessionId: 'sample', approved: false })
console.log('gate:', gate.status, 'riskLevel' in gate ? gate.riskLevel : '', 'reason' in gate ? gate.reason : '', `(${calls} calls)`)
if (gate.status !== 'needs_approval') throw new Error('the request did not wait for approval')
if ((await reminders.list()).length !== 0) throw new Error('something was done before approval')

const done = await assistant.turn(MESSAGE, { sessionId: 'sample', approved: true })
if (done.status !== 'ok') throw new Error(`approved turn ended ${done.status}`)
// The time is kept as the wall-clock time that was asked for, without a zone, so a visitor anywhere sees the time the reply names.
const set = (await reminders.list()).map((r) => ({ rawText: r.rawText, dueAt: r.dueAt && `${localDateTime(new Date(r.dueAt))}:00` }))
console.log('reply:', done.reply, '\nreminders:', set, `\n${calls} model calls`)
if (set.length === 0) throw new Error('no reminder was set')

writeFileSync(OUT, `${JSON.stringify({
  recordedAt: new Date().toISOString(),
  model: MODEL,
  message: MESSAGE,
  approval: { reason: gate.reason, riskLevel: gate.riskLevel },
  reply: done.reply,
  reminders: set,
}, null, 2)}\n`)
rmSync(dir, { recursive: true, force: true })
process.exit(0)
