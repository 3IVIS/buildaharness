// Keeps the desktop app's routines on time while it runs: src-tauri/src/background.rs sends the tick, this runs what is due.
// The model, the pages and the mail account are only connected once a routine is on.
import type { AssistantConfig } from '@buildaharness/aielia'
import type { LockFiles } from '@buildaharness/runtime'
import { announceRoutinesChanged } from './changes'
import { anyRoutineOn, desktopRoutinesKit, desktopRoutinesServices, type RoutinesKit } from './desktop-platform'
import type { RoutinesServices } from './routines-services'

export const TICK_EVENT = 'routines://tick'

export interface BackgroundHost {
  files: LockFiles
  home: string
  kit: () => Promise<RoutinesKit>
  /** Calls `onTick` for each tick, until the returned function is called. */
  listen: (onTick: () => void) => Promise<() => void>
  setActive: (active: boolean) => Promise<void>
  notify: (title: string, body: string) => Promise<void>
  onError?: (error: unknown) => void
}

/** Returns the function that stops it. */
export async function startRoutinesBackground(config: AssistantConfig, host: BackgroundHost): Promise<() => void> {
  let services: Promise<RoutinesServices> | undefined
  let busy = false
  let stopped = false

  const tick = async (): Promise<void> => {
    // a tick can take longer than the gap between two
    if (busy || stopped) return
    busy = true
    try {
      const on = await anyRoutineOn(host.files, host.home)
      await host.setActive(on)
      if (!on) return
      services ??= host.kit().then((kit) => desktopRoutinesServices(config, kit))
      // a kit that could not be made is tried again at the next tick
      services.catch(() => { services = undefined })
      const { runner, store } = await services
      const { runs, errors } = await runner().tick()
      for (const run of runs) {
        if (run.state !== 'waiting_for_approval' && run.state !== 'failed') continue
        const found = await store.get(run.routineId)
        const name = found.status === 'ok' ? found.value.name : 'A routine'
        await host.notify(name, run.state === 'failed' ? `It failed: ${run.reason ?? 'see the run record'}` : 'It waits for your yes in Routines.').catch(() => {})
      }
      for (const e of errors) host.onError?.(new Error(e.reason))
      // the runner may have just turned the last routine off
      await host.setActive(await anyRoutineOn(host.files, host.home))
    } catch (error) {
      host.onError?.(error)
    } finally {
      busy = false
      // runs made here, and changes the command line made since the last tick
      announceRoutinesChanged()
    }
  }

  const unlisten = await host.listen(() => { void tick() })
  void tick()
  return () => { stopped = true; unlisten() }
}

/** The real host. Only the desktop app calls it, so a browser build never loads the Tauri modules. */
export async function startDesktopRoutinesBackground(config: AssistantConfig): Promise<() => void> {
  const [core, events, path, { createTauriRoutineFiles }] = await Promise.all([
    import('@tauri-apps/api/core'), import('@tauri-apps/api/event'), import('@tauri-apps/api/path'), import('./tauri-routine-files'),
  ])
  return startRoutinesBackground(config, {
    files: createTauriRoutineFiles(),
    home: await path.homeDir(),
    kit: () => desktopRoutinesKit(config),
    listen: (onTick) => events.listen(TICK_EVENT, onTick),
    setActive: (active) => core.invoke('routines_set_active', { active }),
    notify: (title, body) => core.invoke('routines_notify', { title, body }),
    onError: (error) => console.error('routines:', error),
  })
}
