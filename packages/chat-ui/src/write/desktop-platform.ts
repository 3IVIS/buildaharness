import { invoke } from '@tauri-apps/api/core'
import { createLlmClient, folderFromListing, type ArticleStore, type AssistantConfig, type FolderReader } from '@buildaharness/aielia'
import { isStoredSecret, storedSecret } from '../stored-secret'
import type { Invoke } from '../email/desktop-platform'
import { createWebTools, pageReader } from '../web-context'
import { indexedDbArticleStore, type WritePlatform } from './write-services'

/**
 * Write inside the desktop app: what the Tauri shell can do that a browser tab cannot. The model client is the app's (the Claude CLI session, or a
 * key); pages, search and GitHub are fetched from Rust (tauri-http.ts: no CORS, and the only way past the webview's content-security
 * policy), which also adds the saved keys, the GitHub token among them; a repository or source folder is any folder the writer picks, read through the workspace commands with that folder as the root, so
 * Write can only look inside it and never writes to it. Articles stay in the webview's IndexedDB, as in a browser tab.
 *
 * The Tauri modules are imported when this runs, so a plain browser build never loads them.
 */
export async function desktopWritePlatform(config: AssistantConfig): Promise<WritePlatform> {
  const [{ TauriClaudeCliLLMClient }, { createTauriWorkspaceFsBackend }, { createTauriFetch }] = await Promise.all([import('../tauri-claude-cli-llm-client'), import('../tauri-workspace-fs-backend'), import('../tauri-http')])
  // The same web plumbing as the chat: the Tauri fetch (a request made from Rust), the DNS guard and Brave search.
  const web = await createWebTools(config, true)
  const tauriFetch = web.fetchImpl as typeof fetch
  return {
    store: keychainGithubToken(indexedDbArticleStore(), invoke as Invoke),
    // No file or shell tools for Write's own model calls, whatever the chat has switched on.
    llm: createLlmClient(config, { fetchImpl: createTauriFetch({ modelEndpoint: true }), claudeCli: () => new TauriClaudeCliLLMClient() }),
    fetchWeb: pageReader(web),
    searchWeb: config.braveApiKey ? web.search : undefined,
    // The webview's content-security policy blocks its own fetch to GitHub; the request is made from Rust instead.
    githubFetch: tauriFetch,
    pickFolder: () => pickDesktopFolder((root) => createTauriWorkspaceFsBackend(root)),
    keepGithubToken: true,
    saveFile: (name, data) => saveWithDialog(name, data),
    hostName: 'app',
  }
}

/**
 * Saves an export where the writer picks, with the system dialog (the webview does not do anything with a download link). The dialog gives
 * the app leave to write that one file. `false` when the writer cancels.
 */
export async function saveWithDialog(name: string, data: string | Uint8Array): Promise<boolean> {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]
  const path = await invoke<string | null>('plugin:dialog|save', { options: { defaultPath: name, filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : [] } })
  if (!path) return false
  const { writeFile } = await import('@tauri-apps/plugin-fs')
  await writeFile(path, typeof data === 'string' ? new TextEncoder().encode(data) : data)
  return true
}

const GITHUB_TOKEN_SETTING = 'writer:github-token'

/**
 * Write's store with the GitHub token kept in the OS keychain: reading it gives a placeholder, and the Rust side adds the
 * token to requests for api.github.com. A token saved in the store by an earlier version is moved over the first time it is
 * read; if the keychain refuses it, it stays in the store and is used from there, as before.
 */
export function keychainGithubToken(store: ArticleStore, invoke: Invoke): ArticleStore {
  const name = 'githubToken'
  const keep = async (token: string): Promise<boolean> => {
    try {
      await invoke('keychain_set_secret', { name, secret: token })
      return true
    } catch (err) {
      console.warn('Could not keep the GitHub token in the OS keychain; it stays in the app storage.', err)
      return false
    }
  }
  return {
    ...store,
    async getSetting(key) {
      const kept = await store.getSetting(key)
      if (key !== GITHUB_TOKEN_SETTING) return kept
      if (typeof kept === 'string' && kept.trim() && !isStoredSecret(kept)) {
        if (!(await keep(kept.trim()))) return kept
        await store.setSetting(key, '')
        return storedSecret(name)
      }
      const has = await Promise.resolve(invoke<boolean>('keychain_has_secret', { name })).catch(() => false)
      return has ? storedSecret(name) : ''
    },
    async setSetting(key, value) {
      if (key !== GITHUB_TOKEN_SETTING) return store.setSetting(key, value)
      const token = typeof value === 'string' ? value.trim() : ''
      if (isStoredSecret(token)) return
      if (!token) await Promise.resolve(invoke('keychain_delete_secret', { name })).catch((err) => console.warn('Could not remove the GitHub token from the OS keychain.', err))
      return store.setSetting(key, token && !(await keep(token)) ? token : '')
    },
  }
}

/** Asks for a folder with the system dialog. Cancelling gives undefined. The folder is the root of everything read from it. */
export async function pickDesktopFolder(backendFor: (root: string) => { readTextFile(path: string): Promise<string | undefined>; listDir(path: string): Promise<{ name: string; directory: boolean }[]> }): Promise<FolderReader | undefined> {
  const picked = await invoke<string | null>('pick_workspace_directory')
  if (!picked) return undefined
  const root = picked.replace(/[\\/]+$/, '') || picked
  const name = root.split(/[\\/]/).pop() || root
  return folderFromListing(backendFor(root), root, name)
}
