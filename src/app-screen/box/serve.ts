// The box's side: builds the app of the design with the design reader, and reaches files and the model only by asking the page.
import { readDesign, type ReaderApp } from '@buildaharness/app-generator/reader'
import partsFile from '@buildaharness/nodes/parts.json'
import { SpendCapReachedError, type FsBackend, type ILLMClient } from '@buildaharness/runtime'
import type { FromBox, Port, ToBox, WireError } from './protocol'

const errorOf = (e: WireError): Error => {
  if (!e.cap) return new Error(e.message)
  const error = new SpendCapReachedError(e.cap.capUsd, e.cap.spentUsd)
  error.message = e.message
  return error
}

export function serveBox(port: Port): void {
  const waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>()
  let next = 0
  let app: ReaderApp | undefined
  const send = (m: FromBox): void => port.post(m)
  const ask = (method: string, args: unknown[]): Promise<any> =>
    new Promise((resolve, reject) => {
      const id = ++next
      waiting.set(id, { resolve, reject })
      send({ t: 'call', id, method, args })
    })

  const client: ILLMClient = {
    callChatSync: (messages, options) => ask('model', [messages, { maxTokens: options?.maxTokens, temperature: options?.temperature }]),
    callChat: () => { throw new Error('A shared app cannot stream from the model.') },
    callChatStructured: () => { throw new Error('A shared app cannot give the model tools.') },
  }

  const run = (job: number, made: () => { subscribe(l: (e: unknown) => void): unknown; done: Promise<unknown> }): void => {
    try {
      const running = made()
      // in order, each decision with the moves it would make: the page shows those and allows no others
      let sent: Promise<unknown> = Promise.resolve()
      running.subscribe((raw) => {
        sent = sent.then(async () => {
          const event = raw as { kind?: string; request?: { id: string } }
          if (event.kind !== 'decision' || !event.request) return send({ t: 'event', job, event })
          const moves = await app!.proposed(event.request.id).catch(() => [])
          send({ t: 'event', job, event: { ...event, request: { ...event.request, moves } } })
        })
      })
      void running.done.then((outcome) => sent.then(() => send({ t: 'done', job, outcome })))
    } catch (e) {
      send({ t: 'done', job, outcome: { status: 'failed', message: e instanceof Error ? e.message : String(e), retryable: false, partial: false, unread: [] } })
    }
  }

  port.listen((raw) => {
    const m = raw as ToBox
    if (m.t === 'reply') {
      const call = waiting.get(m.id)
      waiting.delete(m.id)
      return m.ok ? call?.resolve(m.value) : call?.reject(errorOf(m.error))
    }
    if (m.t === 'init') {
      try {
        const fs = Object.fromEntries(m.fs.map((name) => [name, (...args: unknown[]) => ask(`fs.${name}`, args)])) as unknown as FsBackend
        app = readDesign(m.design, partsFile as never, { fs, folders: m.folders, dataDir: m.dataDir, client: async () => client })
        return send({ t: 'ready' })
      } catch (e) {
        return send({ t: 'refused', message: e instanceof Error ? e.message : String(e) })
      }
    }
    if (!app) return
    const session = app.session
    if (m.t === 'start') run(m.job, () => session.start(m.action, m.input))
    else if (m.t === 'resolve') run(m.job, () => session.resolve(m.id, m.answer as never))
    else if (m.t === 'records') {
      void app.records().then(
        (records) => send({ t: 'done', job: m.job, outcome: records }),
        () => send({ t: 'done', job: m.job, outcome: {} }),
      )
    }
  })
}
