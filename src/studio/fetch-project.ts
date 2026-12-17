// Fetching a project (.bah) from an address the person typed. The file is read in the tab and goes through the same checks as a file
// from disk (size limits, safe paths, the project and design checks), and it is only read: nothing in it runs when it is opened. A
// server that does not allow another site to read its files cannot be opened this way, and the message says so.
import { DEFAULT_LIMITS } from '@buildaharness/project'

/** A project fetched from a link may be at most this large (a tab holds it in memory). */
const MAX_LINK_BYTES = Math.min(DEFAULT_LIMITS.maxArchiveBytes, 32 * 1024 * 1024)

export type FetchedProject = { ok: true; bytes: Uint8Array } | { ok: false; message: string }

export async function fetchProject(url: string, fetchImpl: typeof fetch = fetch): Promise<FetchedProject> {
  let address: URL
  try {
    address = new URL(url)
  } catch {
    return { ok: false, message: 'That is not an address (it should start with https://).' }
  }
  const local = address.hostname === 'localhost' || address.hostname === '127.0.0.1' || address.hostname === '[::1]'
  if (address.protocol !== 'https:' && !(address.protocol === 'http:' && local)) return { ok: false, message: 'Only https addresses can be opened (http only for this machine).' }
  let response: Response
  try {
    response = await fetchImpl(address.href, { credentials: 'omit', redirect: 'follow' })
  } catch {
    return { ok: false, message: 'The file could not be fetched. The address may be wrong, you may be offline, or that server does not allow other sites to read its files; download it and use "Open a project" instead.' }
  }
  if (!response.ok) return { ok: false, message: `The server answered ${response.status}, not a file.` }
  const declared = Number(response.headers.get('content-length') ?? 0)
  if (declared > MAX_LINK_BYTES) return { ok: false, message: 'That file is larger than a project may be.' }
  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.byteLength > MAX_LINK_BYTES) return { ok: false, message: 'That file is larger than a project may be.' }
  return { ok: true, bytes }
}
