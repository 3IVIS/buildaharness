// What a shell needs to know about an app design without running it: the actions it offers (and what each takes), the settings it
// asks for, the folders it reads, which model backends it allows, and where it can run and why. Pure: no node:* and no DOM imports,
// and nothing is matched against words: every field comes from the design's structure and the capability model.
import { environmentsFor, requiredCapabilities, whereItRuns } from '@buildaharness/nodes';
const rec = (x) => (typeof x === 'object' && x !== null && !Array.isArray(x) ? x : {});
const str = (x) => (typeof x === 'string' ? x : undefined);
export function appManifest(design, catalogue) {
    const d = rec(design);
    const identity = rec(d.identity);
    const model = rec(d.model);
    const ports = rec(d.ports);
    const folderSettings = new Set(Object.values(ports).map((p) => str(rec(p).root_setting)).filter((s) => s !== undefined));
    const report = requiredCapabilities(design, (Array.isArray(catalogue) ? catalogue : catalogue.parts));
    const actions = Object.entries(rec(d.actions)).map(([name, a]) => {
        const def = rec(a);
        return { name, description: str(def.description) ?? '', ...(str(def.decision) ? { decision: str(def.decision) } : {}), ...(str(def.stop) ? { stop: str(def.stop) } : {}) };
    });
    const settings = Object.entries(rec(d.settings)).map(([key, s]) => {
        const def = rec(s);
        const role = folderSettings.has(key) ? 'folder' : key === model.key_setting ? 'model_key' : key === model.backend_setting ? 'model_backend' : key === model.cap_setting ? 'spend_cap' : 'plain';
        return {
            key,
            type: str(def.type) ?? 'string',
            ...(str(def.help) ? { help: str(def.help) } : {}),
            ...(def.default !== undefined ? { default: def.default } : {}),
            ...(Array.isArray(def.choices) ? { choices: def.choices.filter((c) => typeof c === 'string') } : {}),
            secret: def.secret === true,
            role,
        };
    });
    const folders = Object.entries(ports)
        .map(([name, p]) => ({ name, def: rec(p) }))
        .filter(({ def }) => def.kind === 'folder')
        .map(({ name, def }) => ({
        name,
        setting: str(def.root_setting) ?? '',
        extensions: Array.isArray(def.extensions) ? def.extensions.filter((e) => typeof e === 'string') : [],
        ...(typeof def.maxFileBytes === 'number' ? { maxFileBytes: def.maxFileBytes } : {}),
        ...(typeof def.maxFiles === 'number' ? { maxFiles: def.maxFiles } : {}),
    }));
    const environments = environmentsFor(report.capabilities);
    return {
        id: str(identity.id) ?? '',
        name: str(identity.name) ?? '',
        version: str(identity.version) ?? '',
        actions,
        settings,
        folders,
        ...(Array.isArray(model.backends) && str(model.backend_setting) && str(model.key_setting)
            ? { model: { backends: model.backends.filter((b) => typeof b === 'string'), backendSetting: str(model.backend_setting), keySetting: str(model.key_setting), ...(str(model.cap_setting) ? { capSetting: str(model.cap_setting) } : {}) } }
            : {}),
        capabilities: report.capabilities,
        because: Object.fromEntries(report.details.map((x) => [x.capability, x.because])),
        exportNeeds: report.exportNeeds.map((x) => x.capability),
        unchecked: report.unchecked,
        environments,
        whereItRuns: whereItRuns(environments, report),
    };
}
