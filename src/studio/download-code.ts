// "Download the code": the project the generator writes for this design (a command-line app and its tests), as one zip. Made in the
// tab; nothing is sent anywhere.
import partsFile from '@buildaharness/nodes/parts.json'
import { strToU8, zipSync } from 'fflate'

export type CodeZip = { ok: true; fileName: string; bytes: Uint8Array } | { ok: false; message: string }

export async function codeZip(design: object, cases: readonly { name: string; text: string }[]): Promise<CodeZip> {
  try {
    const { generateProject } = await import('@buildaharness/app-generator/browser')
    // a design that names a folder of cases cannot be generated without them; with none here, the copy drops the name
    const copy = JSON.parse(JSON.stringify(design)) as Record<string, unknown>
    if (cases.length === 0) delete copy.cases
    const files = generateProject(copy, { catalogue: partsFile as never, cases: [...cases] })
    const id = (copy.identity as { id: string }).id
    return { ok: true, fileName: `${id}-code.zip`, bytes: zipSync(Object.fromEntries(files.map((f) => [`${id}/${f.path}`, strToU8(f.content)]))) }
  } catch (error) {
    return { ok: false, message: `The code could not be written for this design. ${error instanceof Error ? error.message : String(error)}` }
  }
}

export async function downloadCode(design: object, cases: readonly { name: string; text: string }[]): Promise<CodeZip> {
  const zip = await codeZip(design, cases)
  if (zip.ok) {
    const url = URL.createObjectURL(new Blob([zip.bytes as BlobPart], { type: 'application/zip' }))
    const a = document.createElement('a')
    a.href = url
    a.download = zip.fileName
    a.click()
    URL.revokeObjectURL(url)
  }
  return zip
}
