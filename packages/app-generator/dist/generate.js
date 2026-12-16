// From a design to the files of a project, in memory. Nothing here touches the disk, so a design that is refused leaves nothing
// behind. The same design and the same generator version give the same bytes: no clock, no random, no machine paths.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { validateDesign } from '@buildaharness/flow-spec/design';
import { parseCase } from '@buildaharness/runtime/testkit';
import { browserFile, browserTestFile, coreFile } from './emit-browser.js';
import { approvalsFile, appFile, identityFile, judgementFile, modelFile, moveFile, portsFile, nodePortsFile, settingsFile } from './emit-core.js';
import { compileCustom } from './emit-custom.js';
import { recordOpsFiles } from './emit-record-ops.js';
import { configFiles } from './emit-config.js';
import { featuresFile } from './emit-features.js';
import { mailboxesFile, mailboxPorts } from './emit-mailbox.js';
import { mailDecisionsFile } from './emit-mail-decisions.js';
import { toolsFile } from './emit-tools.js';
import { loopFiles } from './emit-loops.js';
import { memoryFiles } from './emit-memory.js';
import { transcriptFiles } from './emit-transcript.js';
import { planFiles } from './emit-plans.js';
import { goalFiles } from './emit-goals.js';
import { judgeFiles } from './emit-judges.js';
import { textsFiles } from './emit-write.js';
import { writePartFiles } from './emit-write-parts.js';
import { turnFiles } from './emit-turn.js';
import { chatApprovalFiles } from './emit-tools.js';
import { harnessFiles } from './emit-harness.js';
import { commandFiles } from './emit-commands.js';
import { chatActionNames, chatActions, chatFiles } from './emit-app.js';
import { cliFile, indexFile, mainFile, renderFile } from './emit-cli.js';
import { gitignore, headerFor, packageJson, readme, tsconfig, tsconfigBuild, vitestConfig } from './emit-project.js';
import { appTestFile, casesTestFile, cliTestFile } from './emit-tests.js';
import { compileAction } from './flow.js';
import { GeneratorError, buildModel, refuseWhatCannotBeGenerated } from './model.js';
import { missingTemplates } from './templates.js';
import { kebab } from './text.js';
export const GENERATE_TARGETS = ['node', 'browser', 'both'];
let shipped;
/**
 * The part descriptions the generator ships with: `parts.json` next to `dist`, a copy of `packages/nodes/parts.json` (a test holds
 * the two equal; `npm run sync:parts` refreshes it). The generator needs only this manifest, not the nodes package.
 */
export function loadCatalogue() {
    if (!shipped) {
        const path = fileURLToPath(new URL('../parts.json', import.meta.url));
        shipped = JSON.parse(readFileSync(path, 'utf8'));
    }
    return shipped;
}
const SECRET_PATTERNS = [/\bsk-[A-Za-z0-9_-]{16,}/, /\bAKIA[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{20,}/, /\bxox[baprs]-[A-Za-z0-9-]{10,}/, /Bearer\s+[A-Za-z0-9._~+/=-]{16,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/];
const CASE_FILE = /^[A-Za-z0-9][A-Za-z0-9._-]*\.json$/;
function checkCases(m, cases) {
    const issues = [];
    const names = new Set();
    for (const c of cases) {
        const at = `cases/${c.name}`;
        if (!CASE_FILE.test(c.name)) {
            issues.push({ path: at, message: 'is not a plain file name ending in .json' });
            continue;
        }
        if (names.has(c.name))
            issues.push({ path: at, message: 'is given twice' });
        names.add(c.name);
        try {
            const parsed = parseCase(c.text);
            for (const [t, text] of (parsed.seed?.texts ?? []).entries()) {
                if (text.versions !== undefined && !m.d.texts?.seed_versions)
                    issues.push({ path: `${at}.seed.texts[${t}].versions`, message: 'needs `texts.seed_versions: true` in the design: without it a seeded text has no versions' });
            }
            parsed.steps.forEach((step, i) => {
                if ('run' in step && !m.d.actions[step.run] && !m.d.custom_actions?.[step.run] && !chatActionNames(m.d).includes(step.run))
                    issues.push({ path: `${at}.steps[${i}].run`, message: `"${step.run}" is not an action of the design` });
                if ('decide' in step && !m.hasDecisions && !chatActionNames(m.d).some((n) => n === 'approve' || n === 'confirm-fact'))
                    issues.push({ path: `${at}.steps[${i}].decide`, message: 'the design has no decision to answer' });
            });
        }
        catch (e) {
            issues.push({ path: at, message: e instanceof Error ? e.message : String(e) });
        }
    }
    return issues;
}
/**
 * The files of the project for `design`. Throws `GeneratorError` (every problem, each with its design path) when the design is not
 * valid, or is valid but has something this generator cannot write.
 */
export function generateProject(design, options = {}) {
    const catalogue = options.catalogue ?? loadCatalogue();
    const result = validateDesign(design, catalogue);
    if (!result.ok)
        throw new GeneratorError('The design is not valid:', result.issues);
    const noTemplate = missingTemplates(result.design, catalogue);
    if (noTemplate.length)
        throw new GeneratorError('The design cannot be generated:', noTemplate);
    let m;
    try {
        m = buildModel(result.design);
        refuseWhatCannotBeGenerated(m);
    }
    catch (e) {
        if (e instanceof GeneratorError)
            throw e;
        throw new GeneratorError('The generator failed on this design:', [{ path: 'design', message: `${e instanceof Error ? e.message : String(e)}. This is a fault of the generator, not of the design.` }]);
    }
    const d = m.d;
    const cases = options.cases ?? [];
    if (d.cases && cases.length === 0) {
        throw new GeneratorError('The design names a folder of cases, and none were found:', [{ path: 'cases', message: `${JSON.stringify(d.cases)} holds no .json case files${options.casesLookedIn?.length ? `; looked in ${options.casesLookedIn.join(' and ')}` : ''}. Add the cases, or remove "cases" from the design.` }]);
    }
    const caseIssues = checkCases(m, cases);
    if (caseIssues.length)
        throw new GeneratorError('The design\'s cases cannot be used:', caseIssues);
    const target = options.target ?? 'node';
    const wantsNode = target !== 'browser';
    const wantsBrowser = target !== 'node';
    const id = d.identity.id;
    const header = headerFor(id);
    const designText = `${JSON.stringify(design, null, 2)}\n`;
    const designSha = createHash('sha256').update(designText).digest('hex');
    // A fault inside the generator is reported with the place in the design it was working on, never as a bare "cannot read properties".
    let at = 'design';
    const actions = [];
    const files = [];
    try {
        for (const [name, action] of Object.entries(d.actions))
            actions.push((at = `actions.${name}`, compileAction(m, name, action, header)));
        for (const [name, action] of Object.entries(d.custom_actions ?? {}))
            actions.push((at = `custom_actions.${name}`, compileCustom(name, action, header, d)));
        at = 'chat_app';
        actions.push(...chatActions(d, header));
        const add = (path, content) => void files.push({ path, content });
        add('package.json', packageJson(m, designSha, target));
        add('tsconfig.json', tsconfig(id));
        add('tsconfig.build.json', tsconfigBuild(id));
        add('vitest.config.ts', vitestConfig(header));
        add('.gitignore', gitignore(id));
        add('README.md', readme(m, actions, cases.length));
        add(`design/${id}.app.json`, designText);
        for (const c of cases)
            add(`cases/${c.name}`, c.text.endsWith('\n') ? c.text : `${c.text}\n`);
        add('src/identity.ts', identityFile(m, header));
        at = 'config';
        for (const f of configFiles(m, header)) {
            add(f.path, f.content);
            if (f.yours)
                files[files.length - 1].yours = true;
        }
        if (!d.config)
            add('src/settings.ts', settingsFile(m, header));
        at = 'the app';
        add('src/ports.ts', portsFile(m, header));
        if (wantsNode)
            add('src/node-ports.ts', nodePortsFile(m, header));
        if (m.hasModel)
            add('src/model.ts', modelFile(m, header));
        if (m.hasFeatures)
            add('src/features.ts', featuresFile(m, header));
        if (mailboxPorts(d).length)
            add('src/mailboxes.ts', mailboxesFile(d, header));
        if (Object.keys(d.tools ?? {}).length)
            add('src/tools.ts', toolsFile(d, header));
        at = 'loops';
        for (const f of loopFiles(d, header))
            add(f.path, f.content);
        for (const f of chatApprovalFiles(d, header))
            add(f.path, f.content);
        at = 'harness';
        for (const f of harnessFiles(d, header))
            add(f.path, f.content);
        at = 'memory';
        for (const f of memoryFiles(d, header))
            add(f.path, f.content);
        for (const f of transcriptFiles(d, header))
            add(f.path, f.content);
        at = 'plans';
        for (const f of planFiles(d, header))
            add(f.path, f.content);
        at = 'goals';
        for (const f of goalFiles(d, header))
            add(f.path, f.content);
        at = 'texts';
        for (const f of textsFiles(d, header))
            add(f.path, f.content);
        for (const f of writePartFiles(d, header))
            add(f.path, f.content);
        at = 'record_ops';
        for (const f of recordOpsFiles(d, header, catalogue)) {
            add(f.path, f.content);
            if (f.yours)
                files[files.length - 1].yours = true;
        }
        at = 'turn';
        for (const f of turnFiles(d, header))
            add(f.path, f.content);
        at = 'judges';
        for (const f of judgeFiles(d, header))
            add(f.path, f.content);
        at = 'commands';
        for (const f of commandFiles(d, header))
            add(f.path, f.content);
        for (const j of m.judgements.values())
            add(`src/judgements/${j.file}.ts`, judgementFile(j, header));
        for (const mv of m.moves.values())
            add(`src/decisions/${mv.file}.ts`, moveFile(mv, header));
        if (m.mails.size)
            add('src/decisions/mail.ts', mailDecisionsFile(m, header));
        if (m.hasDecisions)
            add('src/decisions/approvals.ts', approvalsFile(m, header));
        for (const a of actions) {
            add(`src/${a.file}`, a.text);
            if (a.custom)
                files[files.length - 1].yours = true;
        }
        at = 'the app';
        add('src/app.ts', appFile(m, actions, header));
        add('src/render.ts', renderFile(m, actions, header));
        if (wantsNode) {
            add('src/cli.ts', cliFile(m, actions, header));
            add('src/main.ts', mainFile(header));
            add('src/index.ts', indexFile(m, header));
        }
        if (wantsBrowser) {
            add('src/core.ts', coreFile(m, header));
            add('src/browser.ts', browserFile(m, header));
            add('test/browser.test.ts', browserTestFile(m, header));
        }
        add('test/app.test.ts', appTestFile(m, actions, header));
        if (wantsNode)
            add('test/cli.test.ts', cliTestFile(m, actions, header));
        if (wantsNode && cases.length && !d.chat_app)
            add('test/cases.test.ts', casesTestFile(m, actions, header));
        at = 'chat_app';
        for (const f of chatFiles(m, header, cases.length > 0)) {
            add(f.path, f.content);
            if (f.yours)
                files[files.length - 1].yours = true;
        }
        // a last guard: nothing that looks like a secret is ever written, wherever it came from
        const leaks = [];
        for (const f of files)
            if (SECRET_PATTERNS.some((p) => p.test(f.content)))
                leaks.push({ path: f.path, message: 'looks like it holds a secret value. A secret is never written to a project: keep it in a setting.' });
        if (leaks.length)
            throw new GeneratorError('Nothing was written:', leaks);
        const seen = new Set();
        for (const f of files) {
            if (seen.has(f.path))
                throw new GeneratorError('Two files would be written to the same place:', [{ path: f.path, message: `"${kebab(f.path)}" is made twice. Rename an action, judgement or decision.` }]);
            seen.add(f.path);
        }
        return files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    }
    catch (e) {
        if (e instanceof GeneratorError)
            throw e;
        throw new GeneratorError('The generator failed on this design:', [{ path: at, message: `${e instanceof Error ? e.message : String(e)}. This is a fault of the generator, not of the design's shape; the path is the part of the design it was writing.` }]);
    }
}
