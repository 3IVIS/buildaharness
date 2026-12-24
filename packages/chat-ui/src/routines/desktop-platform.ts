import { AIELIA_IDENTITY, createLlmClient, createRoutineFiles, DESKTOP_FEATURES, type AssistantConfig } from '@buildaharness/aielia'
import { IndexedDBAdapter, type ILLMClient, type LockFiles, type MemoryAdapter } from '@buildaharness/runtime'
import { createWebTools } from '../web-context'
import { desktopRoutineMail, type RoutineMail } from './desktop-mail'
import { routinesChat } from './routines-chat'
import { createRoutinesServices, type RoutinesServices } from './routines-services'

/** What the screen needs from the desktop app. A test passes its own. */
export interface RoutinesKit {
  files: LockFiles
  /** The user's home folder. */
  home: string
  llm: ILLMClient
  web: Awaited<ReturnType<typeof createWebTools>>
  mail: RoutineMail
  /** Where the chat's undo log and memory are kept. Not shared with the command line. */
  local: (namespace: string) => MemoryAdapter
  /** A system notification. Absent in a test that does not look. */
  notify?: (title: string, body: string) => Promise<void>
  /** A person turned a routine on or off on the screen. */
  switched?: () => Promise<void>
}

/** The folder of `aielia routines`: it must be the command line's, and the one capabilities/routines.json allows. */
export const routinesDir = (home: string): string =>
  `${home.replace(/[\\/]+$/, '')}/.buildaharness/${AIELIA_IDENTITY.legacy?.dataDirName ?? AIELIA_IDENTITY.id}/routines`

/** Whether the app has anything to stay running for. Reads the files only: no model, mail account or keychain. */
export async function anyRoutineOn(files: LockFiles, home: string): Promise<boolean> {
  const { store } = createRoutineFiles({ files, dir: routinesDir(home) })
  return (await store.list()).items.some((r) => r.on)
}

export function desktopRoutinesServices(config: AssistantConfig, kit: RoutinesKit): RoutinesServices {
  const dir = routinesDir(kit.home)
  // no process id and no liveness check in the webview: a lock left behind is taken over by its age
  const { store, lock, flows, state, saveNote } = createRoutineFiles({ files: kit.files, dir })
  const model = { client: kit.llm, pricing: { backend: config.llmBackend, model: config.model } }
  const { web, mail } = kit
  const services = createRoutinesServices(
    { store, flows, state, log: kit.local('aielia-routine-changes'), chat: kit.local('aielia-routine-chat') },
    {
      lock,
      model: () => model,
      chat: (counted) => routinesChat(config, counted(kit.llm), DESKTOP_FEATURES),
      canSend: mail.canSend,
      ...(mail.address && { ownAddress: mail.address }),
      emailMeFailed: async (reason) => { await kit.notify?.('Aielia could not email you', reason).catch(() => {}) },
      steps: {
        ...(web.dns && { web: { resolve: web.dns, ...(web.fetchImpl && { fetch: web.fetchImpl }) } }),
        ...(config.enableWeb && config.braveApiKey && { search: web.search }),
        // the message is in the run record too, so a notification that cannot be shown does not fail the step
        notify: async ({ message, text }) => { await kit.notify?.(message, text ?? '').catch(() => {}) },
        saveNote: async (note) => { await saveNote(note) },
        ...(mail.mailRead && { mailRead: mail.mailRead }),
        ...(mail.mailSend && { mailSend: mail.mailSend }),
      },
      switchedOff: async (routine, reason) => { await kit.notify?.(routine.name, `This routine was ${reason}.`).catch(() => {}) },
    },
  )
  if (!kit.switched) return services
  return { ...services, setOn: async (id, on) => { await services.setOn(id, on); await kit.switched?.() } }
}

/** The real kit. The Tauri modules are imported when this runs, so a plain browser build never loads them. */
export async function desktopRoutinesKit(config: AssistantConfig): Promise<RoutinesKit> {
  const [{ TauriClaudeCliLLMClient }, { createTauriFetch }, { createTauriRoutineFiles }, core, path, { localStorageSettings }] = await Promise.all([
    import('../tauri-claude-cli-llm-client'), import('../tauri-http'), import('./tauri-routine-files'), import('@tauri-apps/api/core'), import('@tauri-apps/api/path'), import('../email/email-settings-store'),
  ])
  return {
    files: createTauriRoutineFiles(),
    home: await path.homeDir(),
    llm: createLlmClient(config, { fetchImpl: createTauriFetch({ modelEndpoint: true }), claudeCli: () => new TauriClaudeCliLLMClient() }),
    web: await createWebTools(config, true),
    mail: await desktopRoutineMail(core.invoke, localStorageSettings()),
    local: (namespace) => new IndexedDBAdapter({ namespace }),
    notify: (title, body) => core.invoke('routines_notify', { title, body }),
    switched: async () => {
      const on = await anyRoutineOn(createTauriRoutineFiles(), await path.homeDir())
      await core.invoke('routines_set_active', { active: on })
    },
  }
}
