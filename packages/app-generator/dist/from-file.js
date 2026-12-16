// Reading a design file and its folder of cases from disk, then generating. The one place the generator reads the project's inputs.
import { readFile, readdir } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { generateProject } from './generate.js';
import { GeneratorError } from './model.js';
export async function generateFromFile(designPath, options = {}) {
    let text;
    try {
        text = await readFile(designPath, 'utf8');
    }
    catch (e) {
        throw new GeneratorError('The design cannot be read:', [{ path: designPath, message: e.code === 'ENOENT' ? 'no such file' : String(e) }]);
    }
    let design;
    try {
        design = JSON.parse(text);
    }
    catch (e) {
        throw new GeneratorError('The design is not JSON:', [{ path: designPath, message: e instanceof Error ? e.message : String(e) }]);
    }
    const named = design?.cases;
    const cases = [];
    let searchedFolders;
    if (typeof named === 'string') {
        if (isAbsolute(named) || named.split(/[\\/]/).includes('..')) {
            throw new GeneratorError('The design cannot be used:', [{ path: 'cases', message: `${JSON.stringify(named)} must be a folder next to the design, not an absolute path or one that leaves it` }]);
        }
        // `cases` is relative to the project: the folder of the design, or its parent when the design sits in a folder named `design`.
        // Not the current directory. The parent is tried first, then the design's own folder; the first with case files wins.
        const here = resolve(dirname(designPath));
        const searched = (basename(here) === 'design' ? [dirname(here), here] : [here]).map((base) => resolve(base, named));
        let dir = searched[0];
        let names = [];
        for (const candidate of searched) {
            try {
                names = (await readdir(candidate)).filter((n) => n.endsWith('.json')).sort();
            }
            catch {
                names = [];
            }
            if (names.length) {
                dir = candidate;
                break;
            }
        }
        searchedFolders = searched;
        for (const name of names)
            cases.push({ name, text: await readFile(join(dir, name), 'utf8') });
    }
    const id = design?.identity?.id;
    return { files: generateProject(design, { ...options, cases, ...(cases.length === 0 && searchedFolders ? { casesLookedIn: searchedFolders } : {}) }), id: typeof id === 'string' ? id : 'app' };
}
