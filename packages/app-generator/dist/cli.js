#!/usr/bin/env node
// buildaharness-generate <design.json> --out <folder>
import { realpathSync } from 'node:fs';
import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { generateFromFile } from './from-file.js';
import { GENERATE_TARGETS } from './generate.js';
import { GeneratorError } from './model.js';
import { GENERATOR_VERSION } from './version.js';
import { writeProject } from './write.js';
const USAGE = `buildaharness-generate <design.json> --out <folder>

Writes a standalone TypeScript project from an app design file (<id>.app.json).

  -o, --out <folder>   where to write it: a new or empty folder. Nothing is ever overwritten.
      --target <node|browser|both>
                       what to write: the command line (node, the default), a browser entry with no command line (browser), or both
      --check          only check that the design can be generated; write nothing. With --out <existing project>, also says
                       whether each action the design declares as written by hand (custom_actions) is present there: that
                       file is yours, written once as a stub and never overwritten
  -h, --help
  -v, --version

Exit code: 0 done, 1 the design was refused or the folder cannot be used (nothing was written), 2 the command line was not understood.`;
export async function main(argv, write = (t) => void process.stdout.write(t), fail = (t) => void process.stderr.write(t)) {
    let parsed;
    try {
        parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { out: { type: 'string', short: 'o' }, check: { type: 'boolean' }, target: { type: 'string' }, help: { type: 'boolean', short: 'h' }, version: { type: 'boolean', short: 'v' } } });
    }
    catch (e) {
        fail(`${e instanceof Error ? e.message : String(e)}\n\n${USAGE}\n`);
        return 2;
    }
    const { values, positionals } = parsed;
    if (values.help)
        return write(`${USAGE}\n`), 0;
    if (values.version)
        return write(`${GENERATOR_VERSION}\n`), 0;
    if (positionals.length !== 1 || (!values.out && !values.check)) {
        fail(`Give one design file and --out <folder> (or --check).\n\n${USAGE}\n`);
        return 2;
    }
    try {
        if (values.target !== undefined && !GENERATE_TARGETS.includes(values.target)) {
            fail(`--target is node, browser or both, not ${JSON.stringify(values.target)}.\n\n${USAGE}\n`);
            return 2;
        }
        const { files, id } = await generateFromFile(positionals[0], { target: values.target });
        if (values.check) {
            const yours = [];
            for (const f of files.filter((x) => x.yours)) {
                const present = values.out ? await access(join(values.out, f.path)).then(() => true, () => false) : undefined;
                yours.push(`  ${f.path}: yours (written once as a stub, never overwritten)${present === undefined ? '' : present ? ': present' : ': not there yet'}\n`);
            }
            return write(`${id}: the design can be generated (${files.length} files). Nothing was written.\n${yours.join('')}`), 0;
        }
        await writeProject(files, values.out);
        write(`${id}: wrote ${files.length} files to ${values.out}\nNext: cd ${values.out} && npm install && npm test\n`);
        return 0;
    }
    catch (e) {
        if (e instanceof GeneratorError) {
            fail(`${e.message}\nNothing was written.\n`);
            return 1;
        }
        fail(`${e instanceof Error ? e.message : String(e)}\n`);
        return 1;
    }
}
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
    process.exitCode = await main(process.argv.slice(2));
}
