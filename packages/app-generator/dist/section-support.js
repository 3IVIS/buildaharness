// Shared by the writers of the sections of a design that are not flows (loops, memory, plans, goals, turn, commands): the file as the
// generator writes it (header, the imports its code really uses, the code), a value as a TypeScript literal, and what a file is.
import { importsUsed } from './text.js';
export const RT = '@buildaharness/runtime';
export const KIT = '@buildaharness/runtime/testkit';
export const value = (module, name) => ({ module, name });
export const type = (module, name) => ({ module, name, type: true });
/** The file: its header, the imports its code really uses, then the code. */
export function assemble(header, code, candidates) {
    const imports = importsUsed(code, candidates).render();
    return `${header}\n\n${imports ? `${imports}\n\n` : ''}${code.replace(/^\n+/, '').replace(/\n+$/, '')}\n`;
}
/** JSON is TypeScript: a value from the design written as a literal. */
export const lit = (v) => JSON.stringify(v);
