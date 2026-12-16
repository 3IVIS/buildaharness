// "What could go wrong here": for every step of every action, what the part it uses can change and how it fails, from the part's own
// description (its effects, its approval, its failure behaviour). A step that changes something (reversibly or not) with no approval of
// its own is marked `unguarded`, so a person sees where the app relies on something else to stop it. Structure only: every field is read
// from the design and the catalogue; no word of any text is matched.
import type { PartCatalogue } from '@buildaharness/flow-spec/design'

export interface StepRisk {
  action: string
  step: string
  part: string
  /** What the part can do to the world: nothing, read, change that can be put back, or change that cannot. */
  effect: 'none' | 'read' | 'reversible' | 'irreversible'
  /** Where it changes things, in the part's own words. */
  where: string[]
  /** The approval the part brings: none, built in (it asks itself), or the caller must ask. */
  approval: 'none' | 'built_in' | 'caller'
  /** Calls a model (so it costs money), in the part's words ('0' means none). */
  modelCalls: string
  /** How the part fails, in its own words. */
  failure: string
  /** It changes something and brings no approval of its own. */
  unguarded: boolean
}

type PartLike = { id: string; approval?: string; modelCalls?: string; effects?: { level?: string; network?: string[]; storage?: string[] }; failure?: { description?: string } }

export function whatCouldGoWrong(design: unknown, catalogue: PartCatalogue): StepRisk[] {
  const parts = new Map((catalogue.parts as readonly PartLike[]).map((p) => [p.id, p]))
  const out: StepRisk[] = []
  const actions = (design as { actions?: Record<string, { flow?: { nodes?: { id?: string; type?: string; node_id?: string }[] } }> } | null)?.actions ?? {}
  for (const [action, def] of Object.entries(actions)) {
    for (const node of def.flow?.nodes ?? []) {
      if (node.type !== 'registered_node' || !node.node_id) continue
      const p = parts.get(node.node_id)
      if (!p) continue
      const level = (p.effects?.level ?? 'none') as StepRisk['effect']
      const approval = (p.approval ?? 'none') as StepRisk['approval']
      out.push({
        action,
        step: node.id ?? node.node_id,
        part: node.node_id,
        effect: level,
        where: [...(p.effects?.network ?? []), ...(p.effects?.storage ?? [])],
        approval,
        modelCalls: p.modelCalls ?? '0',
        failure: p.failure?.description ?? '',
        unguarded: (level === 'reversible' || level === 'irreversible') && approval === 'none',
      })
    }
  }
  return out
}
