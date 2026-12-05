import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { ConsentStore } from '@buildaharness/runtime'

/**
 * Keeps the accepted terms version in a JSON file: `{ "version": "...", "acceptedAt": "<ISO time>" }`. A missing or unreadable
 * file reads as "none". The folder is made when it is missing.
 */
export function fileConsentStore(path: string): ConsentStore {
  return {
    read: () => {
      try {
        const version = (JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }).version
        return typeof version === 'string' ? version : undefined
      } catch {
        return undefined
      }
    },
    write: (version, acceptedAt) => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileSync(path, JSON.stringify({ version, acceptedAt }))
    },
  }
}
