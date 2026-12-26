import { useEffect, useRef } from 'react'
import type { MemoryAdapter } from '@buildaharness/runtime'

/** Plans open in two tabs or windows share one store; each tells the others when it has written a plan. */
export const PLANS_CHANNEL = 'aielia-plan'
const isPlanKey = (key: string): boolean => key === 'planner:index' || key.startsWith('planner:plan:')

let channel: BroadcastChannel | undefined
/** One per tab: a channel does not hear what it posted itself. */
function plansChannel(): BroadcastChannel | undefined {
  if (!channel && typeof BroadcastChannel !== 'undefined') {
    channel = new BroadcastChannel(PLANS_CHANNEL)
    // Only under Node (tests), where an open channel would keep the process running.
    ;(channel as unknown as { unref?: () => void }).unref?.()
  }
  return channel
}

/** The same store, saying so after each write of a plan or of the list of plans. */
export function announcingPlanWrites(memory: MemoryAdapter): MemoryAdapter {
  const tell = (): void => plansChannel()?.postMessage('changed')
  return {
    get: (key) => memory.get(key),
    search: (...args) => memory.search(...args),
    async set(key, value, mode) {
      await memory.set(key, value, mode)
      if (isPlanKey(key)) tell()
    },
    async delete(key) {
      await memory.delete(key)
      if (isPlanKey(key)) tell()
    },
    ...(memory.clear && { clear: async () => { await memory.clear!(); tell() } }),
  }
}

/** Calls `onChange` when another tab has written a plan, and on coming back to this one in case a word was missed. */
export function usePlansChangedElsewhere(onChange: () => void): void {
  const latest = useRef(onChange)
  latest.current = onChange
  useEffect(() => {
    const changed = (): void => latest.current()
    const shown = (): void => { if (document.visibilityState === 'visible') changed() }
    plansChannel()?.addEventListener('message', changed)
    window.addEventListener('focus', changed)
    document.addEventListener('visibilitychange', shown)
    return () => {
      plansChannel()?.removeEventListener('message', changed)
      window.removeEventListener('focus', changed)
      document.removeEventListener('visibilitychange', shown)
    }
  }, [])
}
