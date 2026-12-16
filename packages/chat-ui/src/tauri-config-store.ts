import { invoke } from '@tauri-apps/api/core'
import type { AssistantConfig, ConfigStore } from '@buildaharness/aielia'
import { FileSystemAdapter, type FsBackend } from '@buildaharness/runtime'
import { isStoredSecret, storedSecret } from './stored-secret'

const CONFIG_KEY = 'settings'

/** The keys that live in the OS keychain, not in the settings file. `apiKey` has its own commands; the others share one set. */
const SECRET_KEYS = ['apiKey', 'authToken', 'braveApiKey'] as const
type SecretKey = (typeof SECRET_KEYS)[number]
type Stored = Partial<AssistantConfig>

const keychain = {
  set: (name: SecretKey, secret: string) => (name === 'apiKey' ? invoke('keychain_set_api_key', { secret }) : invoke('keychain_set_secret', { name, secret })),
  has: (name: SecretKey) => (name === 'apiKey' ? invoke<boolean>('keychain_has_api_key') : invoke<boolean>('keychain_has_secret', { name })),
  remove: (name: SecretKey) => (name === 'apiKey' ? invoke('keychain_delete_api_key') : invoke('keychain_delete_secret', { name })),
}

/**
 * Tauri-fs-backed ConfigStore for the desktop build. Reuses FileSystemAdapter — already
 * wired for transcripts/experience/checkpoints in App.tsx's createTauriBackedAssistant() —
 * under a new "config" namespace, rather than introducing a second persistence mechanism.
 * FileSystemAdapter.set() replaces the stored value wholesale (its default 'upsert' mode is
 * not a merge), so save() does its own read-merge-write, the same contract NodeConfigStore
 * and BrowserConfigStore both provide.
 *
 * The keys (`apiKey`, the proxy's `authToken`, `braveApiKey`) never reach the page once saved: they are in the OS keychain,
 * and load() answers a placeholder for each one that exists (stored-secret.ts). The Rust side puts the key into a request,
 * so the page only learns whether there is one.
 */
export class TauriConfigStore implements ConfigStore {
  private readonly adapter: FileSystemAdapter
  private migrationNoticePending = false

  constructor(opts: { backend: FsBackend; baseDir: string }) {
    this.adapter = new FileSystemAdapter({ backend: opts.backend, baseDir: opts.baseDir, namespace: 'config' })
  }

  private async read(): Promise<Stored> {
    return ((await this.adapter.get(CONFIG_KEY)) as Stored | undefined) ?? {}
  }

  /**
   * A key still written in the settings file (from an earlier version) is moved into the keychain, once, on the first load
   * after the upgrade. If the keychain refuses it the file keeps it, so it is never lost: for the model key the error also
   * reaches the caller, and for the other two the app goes on using the value in the file, as it did before.
   */
  private async migrate(): Promise<Stored> {
    let value = await this.read()
    for (const name of SECRET_KEYS) {
      const plaintext = value[name]
      // An empty value is not a key.
      if (!plaintext || isStoredSecret(plaintext)) continue
      try {
        await keychain.set(name, plaintext)
      } catch (err) {
        if (name === 'apiKey') throw err
        console.warn(`Could not move ${name} into the OS keychain; it stays in the settings file.`, err)
        continue
      }
      const { [name]: _moved, ...rest } = value
      value = rest
      await this.adapter.set(CONFIG_KEY, value)
      if (name === 'apiKey') this.migrationNoticePending = true
    }
    return value
  }

  async load(): Promise<Partial<AssistantConfig>> {
    const value: Stored = { ...(await this.migrate()) }
    for (const name of SECRET_KEYS) {
      if (value[name]) continue
      // A missing/locked keychain (e.g. no libsecret on Linux) must not make the whole config, and so the
      // whole app, unloadable: every other setting is still readable. Writes still fail loudly (save()).
      try {
        if (await keychain.has(name)) value[name] = storedSecret(name)
      } catch (err) {
        console.warn(`Could not read ${name} from the OS keychain; continuing without it.`, err)
        if (name === 'apiKey') value.apiKey = undefined
      }
    }
    return value
  }

  async save(patch: Partial<AssistantConfig>): Promise<void> {
    const existing = await this.migrate()
    const next: Stored = { ...existing, ...patch }
    // Only touch the keychain for a key this patch actually mentions: an unrelated settings change
    // (e.g. toggling enableWeb) must never re-write or clear one.
    const changes: (() => Promise<unknown>)[] = []
    for (const name of SECRET_KEYS) {
      if (!(name in patch)) continue
      const secret = patch[name]
      delete next[name]
      // The placeholder means "the key already saved".
      if (isStoredSecret(secret)) continue
      if (!secret) {
        changes.push(() => keychain.remove(name))
        continue
      }
      changes.push(async () => {
        try {
          await keychain.set(name, secret)
        } catch (err) {
          // The model key is never written to the file. The other two were before, so they still can be.
          if (name === 'apiKey') throw err
          console.warn(`Could not save ${name} in the OS keychain; it is kept in the settings file.`, err)
          await this.adapter.set(CONFIG_KEY, { ...(await this.read()), [name]: secret })
        }
      })
    }
    await this.adapter.set(CONFIG_KEY, next)
    for (const change of changes) await change()
  }

  /**
   * One-time signal for the caller (App.tsx) to show a "your API key moved to the OS
   * keychain" notice — true only immediately after a load() that just performed the
   * migration above. Reading it clears it, so it's never shown twice for the same migration.
   */
  consumeMigrationNotice(): boolean {
    const pending = this.migrationNoticePending
    this.migrationNoticePending = false
    return pending
  }
}
