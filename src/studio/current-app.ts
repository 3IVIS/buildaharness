/**
 * Which ready-made app is on the canvas, and the one controller for running it. The canvas shows the app's design; the Run popup and the
 * notice above the canvas ("not set up yet: model key, documents") both read the same controller, so what a person sets up in the popup
 * is what the notice reflects. A design opened from a file, or described in words, is not a ready-made app: nothing is set up for it here.
 */
import { createRunController, type RunController, type RunTemplate } from '../app-screen/run-controller'
import { studioKey } from './session-key'

let current: string | undefined
let pending: string | undefined
const listeners = new Set<() => void>()
const emit = (): void => listeners.forEach((l) => l())

export const currentApp = { get: (): string | undefined => current, subscribe: (l: () => void): (() => void) => { listeners.add(l); return () => void listeners.delete(l) } }

/** Say which app the next design handed to the canvas belongs to; the canvas adopts it when it really loads the design (a person may decline to discard unsaved work). */
export function chooseApp(id: string | undefined): void { pending = id }

/** Called by the canvas after a design was loaded: the app it came from, or none. */
export function adoptChosenApp(): void { current = pending; pending = undefined; emit() }

/** The first page opens with this app on the canvas. */
export function startedWith(id: string | undefined): void { if (current === undefined) { current = id; emit() } }

const controllers = new WeakMap<RunTemplate, RunController>()
export function sharedController(template: RunTemplate): RunController {
  let c = controllers.get(template)
  if (!c) {
    c = createRunController(template, { keys: studioKey })
    controllers.set(template, c)
    // a key given in the Model key popup (or any other screen) is the key this app runs with
    const made = c
    studioKey.subscribe(() => void made.refreshKey())
  }
  return c
}
