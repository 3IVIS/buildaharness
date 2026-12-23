import { useEffect, useState } from 'react'
import type { Workplan } from '@buildaharness/aielia'
import type { SpendStore } from '@buildaharness/runtime'

/** Which branches are closed, remembered per plan and shared by the views; choosing a task opens the branches above it. */
export function useClosed(plan: Workplan, settings: SpendStore, selected: string | undefined): { closed: ReadonlySet<string>; toggle: (id: string) => void } {
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set())
  const closedKey = `collapsed:${plan.id}`
  useEffect(() => {
    void settings.getSetting(closedKey).then((ids) => {
      if (Array.isArray(ids)) setClosed(new Set(ids as string[]))
    })
  }, [settings, closedKey])
  const keep = (next: ReadonlySet<string>): void => {
    setClosed(next)
    void settings.setSetting(closedKey, [...next])
  }

  // A task chosen elsewhere (the Ready now or Issues panel) is brought into view.
  useEffect(() => {
    if (selected === undefined) return
    const parentOf = new Map(plan.tasks.map((t) => [t.id, t.parentId]))
    const above: string[] = []
    for (let at = parentOf.get(selected); at !== undefined; at = parentOf.get(at)) above.push(at)
    if (above.some((id) => closed.has(id))) keep(new Set([...closed].filter((id) => !above.includes(id))))
    // Only a new choice opens branches: closing one by hand must not be undone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected])

  const toggle = (id: string): void => {
    const next = new Set(closed)
    if (!next.delete(id)) next.add(id)
    keep(next)
  }
  return { closed, toggle }
}
