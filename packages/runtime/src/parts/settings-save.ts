// A Save click on a chat screen, after the form has prepared its patch, over ports: while a turn runs the patch waits (merged with earlier ones) and is applied
// the moment the turn ends; otherwise it is stored, read back, resolved against what the build pins, shown, checked for an unusable limit, and the assistant is
// rebuilt on it. Also what the screen does when the host (the desktop shell) allows less than the settings ask for. The screen holds the state and passes setters
// and the assistant builder as ports.
import { mergeQueuedSettings, settingsSaveTiming } from './chat-app-state'

export interface SettingsStoreLike<Config extends object, Persisted> {
  save(patch: Partial<Config>): Promise<void>
  load(): Promise<Persisted>
}

export interface SaveSettingsPorts<Config extends object, Persisted, Resolved extends { config: Config }, Assistant> {
  store(): SettingsStoreLike<Config, Persisted> | null
  turnRunning(): boolean
  busy(): boolean
  queued(): Partial<Config> | null
  setQueued(patch: Partial<Config>): void
  resolve(persisted: Persisted): Resolved
  /** The resolved settings are shown (config, pins, layer switches). Before the rebuild, so a hook wired at build time sees the new choice. */
  apply(resolved: Resolved): void
  /** The message for a saved limit that cannot be used, or nothing; the screen keeps it for a turn that finds no assistant. */
  configProblem(config: Config): string | undefined
  showProblem(message: string): void
  buildAssistant(config: Config): Promise<Assistant>
  setAssistant(assistant: Assistant | null): void
  setNeedsSetup(on: boolean): void
  showChat(): void
}

export async function saveChatSettings<Config extends object, Persisted, Resolved extends { config: Config }, Assistant>(
  p: SaveSettingsPorts<Config, Persisted, Resolved, Assistant>,
  patch: Partial<Config>,
): Promise<void> {
  const store = p.store()
  if (!store) return
  if (settingsSaveTiming({ turnRunning: p.turnRunning(), busy: p.busy() }) === 'queue') {
    p.setQueued(mergeQueuedSettings(p.queued(), patch))
    p.showChat()
    return
  }
  await store.save(patch)
  const resolved = p.resolve(await store.load())
  p.apply(resolved)
  const problem = p.configProblem(resolved.config)
  if (problem) p.showProblem(problem)
  p.setAssistant(problem ? null : await p.buildAssistant(resolved.config))
  p.setNeedsSetup(false)
  p.showChat()
}

/** Shows what the host allows; a declined shell request also turns the setting off, so it is not asked again at every start. */
export function applyHostAnswer<Workspace>(p: { setWorkspace(w: Workspace): void; switchShellOff(): void }, host: { workspace: Workspace; shellDeclined: boolean }): void {
  p.setWorkspace(host.workspace)
  if (host.shellDeclined) p.switchShellOff()
}
