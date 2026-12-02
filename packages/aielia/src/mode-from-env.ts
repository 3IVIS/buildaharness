import { resolveFeatures, type FeatureDef } from '@buildaharness/runtime'

/**
 * The word a mode variable holds, read through the shared `features` part, with this app's long-standing rules kept:
 * unset or empty is the default; a word that is not one of the choices (an exact match, no trimming) warns once on stderr
 * and reads as the default. `varName` is only the name the warning uses.
 */
export function modeFromEnv<T extends string>(def: FeatureDef, raw: string | undefined, varName: string = def.env ?? def.id): T {
  const choices = def.choices ?? []
  const fallback = def.default as T
  if (raw === undefined || raw === '') return fallback
  const state = raw === raw.trim() ? resolveFeatures([def], {}, { [def.env!]: raw })[0] : undefined
  if (state && state.source === 'pinned') return state.value as T
  const list = choices.map((c) => `"${c}"`)
  const words = list.length > 1 ? `${list.slice(0, -1).join(', ')} or ${list[list.length - 1]}` : list.join('')
  console.error(`[warning] ${varName}="${raw}" is not ${words} — using the default (${fallback}).`)
  return fallback
}
