// `bah inspect`: what the project is and where it can run. Reads only; runs nothing.
import { appManifest } from '@buildaharness/project'
import { loadPartCatalogue } from '@buildaharness/project/node'
import type { Project } from '@buildaharness/project'

export function describeProject(project: Project): string {
  const m = appManifest(project.design, loadPartCatalogue())
  const out: string[] = []
  out.push(`${project.manifest.name}`, `${m.whereItRuns}.`, '')
  out.push('Actions:')
  for (const a of m.actions) out.push(`  ${a.name}${a.decision ? ' (asks before it acts)' : ''}${a.description ? `: ${a.description}` : ''}`)
  out.push('', 'Settings:')
  for (const s of m.settings) out.push(`  ${s.key} (${s.role})${s.default !== undefined ? `, default ${JSON.stringify(s.default)}` : ''}`)
  if (m.folders.length) {
    out.push('', 'Folders it reads or writes:')
    for (const f of m.folders) out.push(`  ${f.name}${f.extensions?.length ? ` (${f.extensions.join(', ')})` : ''}`)
  }
  out.push('', 'Where it can run:')
  for (const [env, v] of Object.entries(m.environments)) out.push(`  ${env}: ${(v as { status: string }).status}`)
  out.push('', `Cases: ${project.cases.length}`)
  return out.join('\n')
}
