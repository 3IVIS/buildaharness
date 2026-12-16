// Wrapping an existing design file (and its cases) into a project. Pure: no node:* and no DOM imports.
import { CURRENT_FORMAT_VERSION, PROJECT_FORMAT_NAME } from './manifest.js';
import { newFiles } from './paths.js';
import { DEFAULT_SAFETY_LEVEL, planSafetyLevel } from './safety.js';
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'app';
/** A project holding `design` (the parsed design file) and the cases. The design's safety defaults are those of the level. */
export function projectFromDesign(design, options = {}) {
    const d = design;
    const designId = typeof d?.identity?.id === 'string' ? d.identity.id : 'app';
    const id = options.id ?? slug(designId);
    const level = options.safetyLevel ?? DEFAULT_SAFETY_LEVEL;
    const designPath = `design/${id}.app.json`;
    const manifest = {
        format: PROJECT_FORMAT_NAME,
        formatVersion: CURRENT_FORMAT_VERSION,
        id,
        name: options.name ?? (typeof d?.identity?.name === 'string' ? d.identity.name : designId),
        audience: options.audience ?? 'developer',
        environments: options.environments ?? ['local'],
        safetyLevel: level,
        design: designPath,
    };
    const files = newFiles();
    files['project.json'] = JSON.stringify(manifest, null, 2) + '\n';
    const plan = planSafetyLevel(design, level);
    files[designPath] = JSON.stringify(plan.design, null, 2) + '\n';
    if (Object.keys(plan.settings).length)
        files['settings.json'] = JSON.stringify(plan.settings, null, 2) + '\n';
    for (const c of options.cases ?? [])
        files[`cases/${c.name}`] = c.text;
    for (const [path, file] of Object.entries(options.extra ?? {}))
        files[path] = file;
    return files;
}
