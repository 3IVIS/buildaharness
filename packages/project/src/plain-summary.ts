// A plain-language view of an app for people who do not read designs: what it can do, what it asks you first, what it reads, and
// what it sends out. Built from the manifest's structure only (action names and descriptions as the design gives them, the decision
// each action stops at, the folders, the model backends): no word of any text is matched against anything.
import type { AppManifest } from './app-manifest.js'

export interface PlainSummary {
  /** One line per action: its name and what the design says it does. */
  canDo: string[]
  /** The actions that stop for your approval before they change anything. */
  asksFirst: string[]
  /** What it reads: the folders, with the kinds of file. */
  reads: string[]
  /** What leaves this machine: text to the model provider, when the app uses a model. */
  sends: string[]
  /** What it never does by itself. */
  never: string[]
}

export function plainSummary(m: AppManifest): PlainSummary {
  const canDo = m.actions.map((a) => (a.description ? `${a.name}: ${a.description}` : a.name))
  const asksFirst = m.actions.filter((a) => a.decision).map((a) => `${a.name}: it shows what it would change and waits for your yes or no${a.stop ? ` (it stops at "${a.stop}")` : ''}`)
  const reads = m.folders.map((f) => `${f.name}${f.extensions.length ? ` (${f.extensions.join(', ')} files)` : ''}${f.maxFiles ? `, up to ${f.maxFiles} files` : ''}`)
  const sends = m.model ? [`the text of the documents it reads goes to the model provider you choose (${m.model.backends.join(', ')}), with your own key`] : ['nothing: it does not call a model']
  const never: string[] = ['change a file without showing you first and asking']
  if (m.model?.capSetting) never.push('spend more than the cap you set')
  return { canDo, asksFirst, reads, sends, never }
}
