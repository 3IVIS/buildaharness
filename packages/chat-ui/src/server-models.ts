import { useEffect, useState } from 'react'
import { isTauri } from '@tauri-apps/api/core'
import { createTauriFetch } from './tauri-http'

/**
 * The models a local or own server offers (`GET <address>/models`); undefined when it does not answer. Throws when the person
 * declined the endpoint in the desktop's system dialog, which is not the server's silence.
 */
export async function listServerModels(address: string): Promise<string[] | undefined> {
  try {
    const request = isTauri() ? createTauriFetch({ modelEndpoint: true }) : fetch
    const response = await request(`${address.trim().replace(/\/+$/, '')}/models`)
    if (!response.ok) return undefined
    const body = (await response.json()) as { data?: { id?: unknown }[] }
    return (body.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === 'string')
  } catch (error) {
    if ((error as Error | null)?.name === 'DeclinedByUserError') throw error
    return undefined
  }
}

/** The models at `address`, for a picker: empty while unknown, when there is no address, or when the server does not answer. */
export function useServerModels(address: string | undefined, list: (address: string) => Promise<string[] | undefined> = listServerModels): string[] {
  const [models, setModels] = useState<{ address: string; ids: string[] }>({ address: '', ids: [] })
  useEffect(() => {
    if (!address?.trim()) return
    let current = true
    // A short wait, so typing an address does not ask a server after every letter.
    const timer = setTimeout(() => void list(address).catch(() => undefined).then((ids) => { if (current) setModels({ address, ids: ids ?? [] }) }), 400)
    return () => { current = false; clearTimeout(timer) }
  }, [address, list])
  return models.address === address ? models.ids : []
}
