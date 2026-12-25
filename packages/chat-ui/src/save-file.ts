import { invoke, isTauri } from '@tauri-apps/api/core'
import { downloadBlob } from './download-blob'

/**
 * Saves an export where the person picks, with the system dialog (the desktop webview does not do anything with a download link). The
 * dialog gives the app leave to write that one file. `false` when the person cancels.
 */
export async function saveWithDialog(name: string, data: string | Uint8Array): Promise<boolean> {
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1]
  const path = await invoke<string | null>('plugin:dialog|save', { options: { defaultPath: name, filters: extension ? [{ name: extension.toUpperCase(), extensions: [extension] }] : [] } })
  if (!path) return false
  const { writeFile } = await import('@tauri-apps/plugin-fs')
  await writeFile(path, typeof data === 'string' ? new TextEncoder().encode(data) : data)
  return true
}

/** The one way a screen hands the person a file: the system dialog in the desktop app, a download in a browser. `false` when cancelled. */
export async function saveFile(name: string, data: string | Uint8Array, mime: string): Promise<boolean> {
  if (isTauri()) return saveWithDialog(name, data)
  // Before any await: the press that asked for the file is still what starts the download.
  downloadBlob(new Blob([data as BlobPart], { type: mime }), name)
  return true
}
