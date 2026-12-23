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
}

/** The folder of `aielia routines`: it must be the command line's, and the one capabilities/routines.json allows. */
export const routinesDir = (home: string): string =>
  `${home.replace(/[\\/]+$/, '')}/.buildaharness/${AIELIA_IDENTITY.legacy?.dataDirName ?? AIELIA_IDENTITY.id}/routines`

export function desktopRoutinesServices(config: AssistantConfig, kit: RoutinesKit): RoutinesServices {
  const dir = routinesDir(kit.home)
  // no process id and no liveness check in the webview: a lock left behind is taken over by its age
  const { store, lock, flows, state, saveNote } = createRoutineFiles({ files: kit.files, dir })
  const model = { client: kit.llm, pricing: { backend: config.llmBackend, model: config.model } }
  const { web, mail } = kit
  return createRoutinesServices(
    { store, flows, state, log: kit.local('aielia-routine-changes'), chat: kit.local('aielia-routine-chat') },
    {
      lock,
      model: () => model,
      chat: () => routinesChat(config, kit.llm, DESKTOP_FEATURES),
      canSend: mail.canSend,
      steps: {
        ...(web.dns && { web: { resolve: web.dns, ...(web.fetchImpl && { fetch: web.fetchImpl }) } }),
        ...(config.enableWeb && config.braveApiKey && { search: web.search }),
        // the message is in the run record; system notifications are not built yet
        notify: async () => {},
        saveNote: async (note) => { await saveNote(note) },
        ...(mail.mailRead && { mailRead: mail.mailRead }),
        ...(mail.mailSend && { mailSend: mail.mailSend }),
      },
    },
  )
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
  }
}
