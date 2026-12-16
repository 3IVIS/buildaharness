// The `.bah` file: a project packed as one ZIP. fflate (small, no dependencies, works in the browser) reads and writes it. A `.bah` is
// untrusted input, so it is read as a stream that stops the moment a limit is passed: the sizes written in an archive's headers are
// never believed, an entry's name is checked before a byte of it is unpacked, and an archive inside an archive is never opened.
import { strToU8, Unzip, UnzipInflate, UnzipPassThrough, zipSync } from 'fflate';
import { MANIFEST_PATH, newFiles, pathProblem, placeOf, toBytes, withLimits } from './paths.js';
import { readProject } from './read.js';
export const BAH_EXTENSION = '.bah';
/** Every entry is written with this time, so the same project always packs to the same bytes. */
const FIXED_TIME = Date.UTC(2000, 0, 1);
const issue = (path, message) => ({ path, message });
/** The project as the bytes of a `.bah` file. Refuses a project that does not read (see `readProject`), so a `.bah` that was made here always opens. */
export function packProject(files, options = {}) {
    const read = readProject(files, options);
    if (!read.ok)
        return { ok: false, issues: read.issues };
    const zippable = {};
    const paths = Object.keys(read.project.files).sort((a, b) => (a === MANIFEST_PATH ? -1 : b === MANIFEST_PATH ? 1 : a < b ? -1 : a > b ? 1 : 0));
    for (const path of paths)
        zippable[path] = [toBytes(read.project.files[path]), { level: 6, mtime: FIXED_TIME }];
    return { ok: true, bytes: zipSync(zippable) };
}
/**
 * The files of a `.bah`, or why it was refused. This only unpacks: the files are not checked as a project (`readProject` does that).
 * Refused: an archive over the size limit, too many entries, an entry over the size limit, more bytes in all than the limit (counted
 * while unpacking), a name that is not a place a project has (a path that leaves the folder, an absolute path, a backslash, an
 * archive inside), a name given twice, and encrypted or unknown compression.
 */
export function unpackProject(bytes, limitsIn) {
    const limits = withLimits(limitsIn);
    if (bytes.length > limits.maxArchiveBytes)
        return { ok: false, issues: [issue('archive', `is ${bytes.length} bytes; the most that is opened is ${limits.maxArchiveBytes}`)] };
    if (bytes.length < 22)
        return { ok: false, issues: [issue('archive', 'is not a project file (too short to be an archive)')] };
    // The archive's own table of contents (its central directory) is read first and must agree with the entries that are then unpacked
    // one by one: a truncated archive, or one that shows two tools two different lists of files, is refused.
    const directory = readDirectory(bytes, limits);
    if ('issues' in directory)
        return { ok: false, issues: directory.issues };
    const files = newFiles();
    const issues = [];
    const listed = new Set();
    const seen = new Set();
    let entries = 0;
    let total = 0;
    let stopped = false;
    const stop = (message, path = 'archive') => {
        if (!stopped)
            issues.push(issue(path, message));
        stopped = true;
    };
    const unzip = new Unzip();
    unzip.register(UnzipInflate);
    unzip.register(UnzipPassThrough);
    unzip.onfile = (file) => {
        if (stopped) {
            file.terminate();
            return;
        }
        const name = file.name;
        listed.add(name);
        if (name.endsWith('/'))
            return; // a folder entry holds nothing
        entries++;
        if (entries > limits.maxFiles)
            return stop(`has more than ${limits.maxFiles} files`);
        const problem = pathProblem(name, limits);
        if (problem)
            return stop(`has a file whose name ${problem}`, name.slice(0, 80));
        if (name.toLowerCase().endsWith(BAH_EXTENSION))
            return stop('is a project file inside a project; an archive is never opened inside another', name);
        if (placeOf(name) === null)
            return stop('is not a place a project has', name);
        if (seen.has(name.toLowerCase()))
            return stop('is in the archive twice', name);
        seen.add(name.toLowerCase());
        // The header's own claim is only a first check; the real count is of the bytes that come out.
        if (file.originalSize !== undefined && file.originalSize > limits.maxFileBytes)
            return stop(`says it is ${file.originalSize} bytes; the most for one file is ${limits.maxFileBytes}`, name);
        const chunks = [];
        let size = 0;
        file.ondata = (err, chunk, final) => {
            if (stopped)
                return;
            if (err)
                return stop(`could not be unpacked (${err.message})`, name);
            size += chunk.length;
            total += chunk.length;
            if (size > limits.maxFileBytes) {
                file.terminate();
                return stop(`is larger than ${limits.maxFileBytes} bytes once unpacked`, name);
            }
            if (total > limits.maxTotalBytes) {
                file.terminate();
                return stop(`makes the project larger than ${limits.maxTotalBytes} bytes once unpacked`);
            }
            chunks.push(chunk);
            if (final) {
                const out = new Uint8Array(size);
                let at = 0;
                for (const c of chunks) {
                    out.set(c, at);
                    at += c.length;
                }
                files[name] = out;
            }
        };
        try {
            file.start();
        }
        catch (e) {
            stop(`could not be unpacked (${e instanceof Error ? e.message : 'unreadable'})`, name);
        }
    };
    try {
        unzip.push(bytes, true);
    }
    catch (e) {
        stop(`is not a readable archive (${e instanceof Error ? e.message : 'unreadable'})`);
    }
    if (issues.length)
        return { ok: false, issues };
    if (listed.size !== directory.names.length || directory.names.some((n) => !listed.has(n)))
        return { ok: false, issues: [issue('archive', 'is damaged: its list of files does not match the files in it')] };
    if (Object.keys(files).length === 0)
        return { ok: false, issues: [issue('archive', 'holds no files')] };
    return { ok: true, files };
}
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
/** The names in the archive's central directory, checked for sane bounds. Reads headers only; nothing is inflated. */
function readDirectory(bytes, limits) {
    const bad = (message) => ({ issues: [issue('archive', message)] });
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let eocd = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 65535); i--) {
        if (view.getUint32(i, true) === EOCD) {
            eocd = i;
            break;
        }
    }
    if (eocd < 0)
        return bad('is not a readable archive (no table of contents; it may be cut short)');
    const count = view.getUint16(eocd + 10, true);
    const size = view.getUint32(eocd + 12, true);
    const offset = view.getUint32(eocd + 16, true);
    if (count === 0xffff || size === 0xffffffff || offset === 0xffffffff)
        return bad('uses a format that is not accepted (zip64)');
    if (count > limits.maxFiles * 2)
        return bad(`has more than ${limits.maxFiles} files`);
    if (offset + size > eocd)
        return bad('is damaged: its table of contents is out of bounds');
    const names = [];
    const decoder = new TextDecoder('utf-8');
    let at = offset;
    for (let n = 0; n < count; n++) {
        if (at + 46 > offset + size || view.getUint32(at, true) !== CENTRAL)
            return bad('is damaged: its table of contents is unreadable');
        const flags = view.getUint16(at + 8, true);
        if (flags & 1)
            return bad('is encrypted, which is not accepted');
        const nameLength = view.getUint16(at + 28, true);
        const extra = view.getUint16(at + 30, true);
        const comment = view.getUint16(at + 32, true);
        if (at + 46 + nameLength > offset + size)
            return bad('is damaged: its table of contents is unreadable');
        names.push(decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength)));
        at += 46 + nameLength + extra + comment;
    }
    return { names };
}
/** A text file's bytes as a string, for a caller that builds a files map from strings. */
export const textBytes = strToU8;
