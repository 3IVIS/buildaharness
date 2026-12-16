// Writing a generated project to disk: only into a folder that does not exist or is empty, never over anything, and if a write
// fails what was written is removed again, so there is no half project.
import { mkdir, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { GeneratorError } from './model.js';
export async function writeProject(files, outDir) {
    const root = resolve(outDir);
    let existed = false;
    try {
        const info = await stat(root);
        if (!info.isDirectory())
            throw new GeneratorError('Nothing was written:', [{ path: '--out', message: `${root} exists and is not a folder` }]);
        if ((await readdir(root)).length > 0) {
            throw new GeneratorError('Nothing was written:', [{ path: '--out', message: `${root} is not empty. The generator writes only into a new or empty folder: it never overwrites, and there is no flag for it.` }]);
        }
        existed = true;
    }
    catch (e) {
        if (e instanceof GeneratorError)
            throw e;
        if (e.code !== 'ENOENT')
            throw e;
    }
    for (const f of files) {
        const target = resolve(root, f.path);
        if (!target.startsWith(root + sep))
            throw new GeneratorError('Nothing was written:', [{ path: f.path, message: 'would be written outside the project folder' }]);
    }
    try {
        await mkdir(root, { recursive: true });
        for (const f of files) {
            const target = join(root, f.path);
            await mkdir(dirname(target), { recursive: true });
            await writeFile(target, f.content, { flag: 'wx' });
        }
    }
    catch (e) {
        // put the folder back as it was
        if (existed)
            for (const name of await readdir(root).catch(() => []))
                await rm(join(root, name), { recursive: true, force: true });
        else
            await rm(root, { recursive: true, force: true });
        throw e;
    }
}
