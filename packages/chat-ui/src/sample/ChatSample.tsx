import { useEffect, useRef, useState } from 'react'
import { InMemoryAdapter, InMemoryReminderStore, type ReminderStore } from '@buildaharness/runtime'
import { ApprovalCard } from '../components/ApprovalCard'
import { ChatMessageBubble } from '../components/ChatMessageBubble'
import { useReminders } from '../components/Reminders'
import recording from './chat-sample-recording.json'
import './chat-sample.css'

interface Props {
  /** Opens the key setup. Absent for someone who already has a key, who only goes back to the chat. */
  onAddKey?: () => void
  onClose: () => void
}

const recordedOn = new Date(recording.recordedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })

/** The card's list, made from the reminders the recorded run set (the recording is older than the list): each one's text, weekday and time. */
const recordedActions = recording.reminders.map((r) => {
  const due = new Date(r.dueAt)
  return { kind: 'reminder' as const, text: `${r.rawText}, ${due.toLocaleDateString('en-GB', { weekday: 'long' })} at ${due.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}` }
})

/** The sample's reminders live only as long as it is shown. A recording never becomes due, however long after it is watched. */
function sampleStore(): ReminderStore {
  const store = new InMemoryReminderStore(new InMemoryAdapter({ scope: 'thread', namespace: `chat-sample-${crypto.randomUUID()}` }))
  store.listDue = async () => []
  return store
}

/**
 * A recorded run to click through, for someone with no key: a request, the approval prompt, what it did, and Undo. The approval card, the
 * messages and the reminder bar are the chat's own. No model is called and nothing is read from or written to this browser.
 */
function Run({ onDone }: { onDone: () => void }): React.JSX.Element {
  const [store] = useState(sampleStore)
  const [answer, setAnswer] = useState<'approved' | 'denied'>()
  const [left, setLeft] = useState(recording.reminders.length)
  const reminders = useReminders(() => store, undefined, undefined, false)
  const end = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (answer) end.current?.scrollIntoView?.({ block: 'nearest' })
  }, [answer])

  async function approve(): Promise<void> {
    setAnswer('approved')
    // The bar announces what appears after its first look.
    await reminders.refresh()
    for (const r of recording.reminders) await store.create(r.rawText, new Date(r.dueAt).toISOString())
    const remove = store.remove!.bind(store)
    store.remove = async (id) => { await remove(id); setLeft((await store.list()).length) }
    await reminders.refresh()
  }

  const next = !answer ? 'Nothing has been done yet. Press Approve or Deny.'
    : answer === 'denied' ? 'Denied: no reminder was set.'
      : left === recording.reminders.length ? 'Done. Changed your mind? Press Undo on a reminder.'
        : left === 0 ? 'Undone: no reminders are left.'
          : `Undone. ${left} reminder${left === 1 ? ' is' : 's are'} left.`

  return (
    <>
      {reminders.bar}
      <div className="chat-sample__chat">
        <div className="write__line write__line--you"><ChatMessageBubble role="user" content={recording.message} /></div>
        <ApprovalCard
          pendingMessage=""
          reason={recording.approval.reason}
          riskLevel={recording.approval.riskLevel}
          plannedActions={recordedActions}
          plannedNote="Listed here from the reminders this run set. In your own chat, the list is what Aielia intends to do, shown before anything runs."
          resolution={answer}
          onApprove={() => void approve()}
          onDeny={() => setAnswer('denied')}
        />
        {answer === 'approved' && <div className="write__line"><ChatMessageBubble role="assistant" content={recording.reply} /></div>}
        <div ref={end} />
      </div>
      <div className="chat-sample__next">
        <p role="status">{next}</p>
        {answer && <button type="button" className="write__link" onClick={onDone}>Start over</button>}
      </div>
    </>
  )
}

export function ChatSample({ onAddKey, onClose }: Props): React.JSX.Element {
  const [run, setRun] = useState(0)
  return (
    <main className="chat-sample">
      <header className="chat-sample__head">
        <span className="chat-sample__name">Aielia Chat</span>
        <span className="chat-sample__badge">Sample</span>
        {onAddKey
          ? <button type="button" className="chat-sample__key" onClick={onAddKey}>Add your key</button>
          : <button type="button" className="chat-sample__key" onClick={onClose}>Back to your chat</button>}
      </header>
      <div className="chat-sample__intro">
        <h1>It asks before it acts</h1>
        <p>Recorded on {recordedOn} from a real run with Claude, on invented data. No model is called now, and nothing is saved. The list on the approval card was added from that run’s reminders.</p>
      </div>
      <Run key={run} onDone={() => setRun((n) => n + 1)} />
    </main>
  )
}
