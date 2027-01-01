#!/usr/bin/env node
// buildaharness-memory: run the server, or issue a token for it.
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createMemory } from '../memory.js';
import { fromMem0, fromMem0Platform } from '../imports.js';
import { openaiCompatible } from '../openai-compatible.js';
import { SqliteStore } from '../sqlite-store.js';
import { serve } from './rest.js';
import { issueToken, readTokens, saveTokens } from './tokens.js';
const USAGE = `buildaharness-memory serve [--db <file or postgres://…>] [--tokens <file>] [--port 8787] [--host 127.0.0.1]
buildaharness-memory mcp [--db <file>]              MCP on stdin/stdout; MEMORY_USER_ID names the person
buildaharness-memory hook --user <id> [--db <file>]    a Claude Code hook: reads the event on stdin
buildaharness-memory hooks --user <id>                 prints the settings that wire those hooks
buildaharness-memory review --user <id> [--db <file>]
buildaharness-memory confirm <memory id> --user <id> | reject <memory id> --user <id>
buildaharness-memory import mem0 --user <id> [--dry-run] [--mem0-config <file>]
  Reads that user from mem0: the hosted service when MEM0_API_KEY is set, else the library with the given JSON config
  (needs the mem0ai package). "import confirm" and "import remove [--erase]" act on everything imported.
buildaharness-memory token --kind host|agent --user <id> [--user <id> ...] [--agent <id>] [--tokens <file>]
  --user '*' gives a host token every user.

--db also takes a Postgres address (needs the pg package). Files default to ~/.buildaharness/memory/ (MEMORY_STORE and MEMORY_TOKENS override).

The model that reads conversations: MEMORY_MODEL_URL, MEMORY_MODEL and MEMORY_MODEL_KEY for an OpenAI-style server,
or MEMORY_ANTHROPIC_MODEL for Claude. Without one, only stated facts become memories.`;
async function modelFromEnv() {
    const { MEMORY_MODEL_URL, MEMORY_MODEL, MEMORY_MODEL_KEY, MEMORY_ANTHROPIC_MODEL } = process.env;
    if (MEMORY_ANTHROPIC_MODEL) {
        const connector = await import('../anthropic.js').catch(() => {
            throw new Error('to use Claude, install its SDK beside this package: npm install @anthropic-ai/sdk');
        });
        return connector.anthropic({ model: MEMORY_ANTHROPIC_MODEL });
    }
    if (MEMORY_MODEL_URL && MEMORY_MODEL)
        return openaiCompatible({ baseUrl: MEMORY_MODEL_URL, model: MEMORY_MODEL, apiKey: MEMORY_MODEL_KEY });
    return undefined;
}
/** mem0 is the person's own install: it is loaded only for an import, and not depended on. */
async function readMem0(userId, configFile) {
    const load = async (name) => import(/* @vite-ignore */ name).catch(() => {
        throw new Error('to read mem0, install it beside this package: npm install mem0ai');
    });
    const key = process.env.MEM0_API_KEY;
    if (key) {
        const { MemoryClient } = (await load('mem0ai'));
        return fromMem0Platform(new MemoryClient({ apiKey: key }), userId);
    }
    if (!configFile)
        throw new Error('set MEM0_API_KEY for the hosted service, or give --mem0-config for the library');
    const { Memory } = (await load('mem0ai/oss'));
    return fromMem0(new Memory(JSON.parse(readFileSync(resolve(configFile), 'utf8'))), userId);
}
async function main() {
    const { values, positionals } = parseArgs({
        allowPositionals: true,
        options: {
            // In the home folder, not the current one: desktop apps start programs wherever they like.
            db: { type: 'string', default: process.env.MEMORY_STORE ?? join(homedir(), '.buildaharness', 'memory', 'memory.db') },
            tokens: { type: 'string', default: process.env.MEMORY_TOKENS ?? join(homedir(), '.buildaharness', 'memory', 'tokens.json') },
            port: { type: 'string', default: '8787' },
            host: { type: 'string', default: '127.0.0.1' },
            kind: { type: 'string' },
            user: { type: 'string', multiple: true },
            agent: { type: 'string' },
            'dry-run': { type: 'boolean' },
            'mem0-config': { type: 'string' },
            erase: { type: 'boolean' },
        },
    });
    const database = values.db;
    const postgres = /^postgres(ql)?:\/\//.test(database);
    const store = async () => {
        if (!postgres)
            return new SqliteStore(resolve(database));
        const [{ default: pg }, { PostgresStore }] = await Promise.all([import('pg'), import('../postgres-store.js')]).catch(() => {
            throw new Error('to use Postgres, install its driver beside this package: npm install pg');
        });
        return new PostgresStore(new pg.Pool({ connectionString: database }));
    };
    const tokensPath = resolve(values.tokens);
    for (const file of postgres ? [tokensPath] : [tokensPath, resolve(database)])
        mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
    if (positionals[0] === 'token') {
        const users = values.user?.includes('*') ? '*' : (values.user ?? []);
        const { token, stored } = issueToken({ kind: values.kind, users, ...(values.agent && { agentId: values.agent }) });
        saveTokens(tokensPath, [...readTokens(tokensPath), stored]);
        process.stdout.write(`${token}\n`);
        console.error(`Saved its hash to ${tokensPath}. The token itself is shown only now.`);
        return;
    }
    if (positionals[0] === 'serve') {
        const report = (error) => console.error('memory:', error instanceof Error ? error.message : error);
        const memory = createMemory({ store: await store(), model: await modelFromEnv(), onError: report });
        // Read on each request, so a token added or removed takes effect without a restart.
        await serve(memory, () => readTokens(tokensPath), { port: Number(values.port), host: values.host, onError: report });
        console.error(`memory server on http://${values.host}:${values.port}`);
        return;
    }
    const open = async () => createMemory({ store: await store(), model: await modelFromEnv(), onError: (e) => console.error('memory:', e instanceof Error ? e.message : e) });
    if (positionals[0] === 'mcp') {
        const userId = process.env.MEMORY_USER_ID ?? values.user?.[0];
        if (!userId)
            throw new Error('set MEMORY_USER_ID to whose memory this is');
        const { createMcpServer } = await import('./mcp.js');
        const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js');
        await createMcpServer(await open(), { userId, agentId: values.agent, project: process.cwd() }).connect(new StdioServerTransport());
        return;
    }
    if (positionals[0] === 'hooks') {
        const userId = values.user?.[0];
        if (!userId)
            throw new Error('--user is required');
        const { hookSettings } = await import('./hooks.js');
        const quoted = (s) => `'${s.replaceAll("'", "'\\''")}'`;
        process.stdout.write(`${JSON.stringify(hookSettings(`npx -y @buildaharness/memory hook --user ${quoted(userId)}`), null, 2)}\n`);
        return;
    }
    if (positionals[0] === 'hook') {
        // A hook must never stop the session: whatever fails is reported and it exits well.
        try {
            const userId = values.user?.[0] ?? process.env.MEMORY_USER_ID;
            if (!userId)
                throw new Error('--user is required');
            const parts = [];
            for await (const part of process.stdin)
                parts.push(part);
            const { runHook } = await import('./hooks.js');
            const memory = await open();
            process.stdout.write(await runHook(memory, userId, JSON.parse(Buffer.concat(parts).toString('utf8'))));
            await memory.close();
        }
        catch (error) {
            console.error('memory hook:', error instanceof Error ? error.message : error);
        }
        return;
    }
    if (positionals[0] === 'import') {
        const userId = values.user?.[0];
        if (!userId)
            throw new Error('--user is required');
        const what = positionals[1];
        if (what !== 'mem0' && what !== 'confirm' && what !== 'remove')
            throw new Error('import mem0, import confirm or import remove');
        const memory = await open();
        const group = { filters: { userId }, from: 'mem0' };
        if (what === 'confirm')
            process.stdout.write(`confirmed ${await memory.confirmImported(group)}\n`);
        else if (what === 'remove')
            process.stdout.write(`forgot ${await memory.removeImported({ ...group, erase: values.erase })}\n`);
        else {
            const report = await memory.importMemories(await readMem0(userId, values['mem0-config']), { ...group, dryRun: values['dry-run'] });
            for (const m of report.added)
                process.stdout.write(`${m.id}  ${m.memory}\n`);
            const verb = values['dry-run'] ? 'would import' : 'imported';
            process.stdout.write(`\n${verb} ${report.added.length}, skipped ${report.skipped} already here, blocked ${report.blocked}\n`);
            if (report.truncated)
                process.stdout.write('mem0 may hold more than it returned: not everything was read\n');
            if (report.added.length && !values['dry-run']) {
                process.stdout.write('They are used from now on, marked unconfirmed. "import confirm" confirms them all; "import remove" takes them out.\n');
            }
        }
        await memory.close();
        return;
    }
    // The person's own commands, on the database itself.
    if (['review', 'confirm', 'reject'].includes(positionals[0] ?? '')) {
        const userId = values.user?.[0];
        if (!userId)
            throw new Error('--user is required');
        const memory = await open();
        const filters = { userId };
        if (positionals[0] === 'review') {
            let cursor;
            do {
                const page = await memory.pending({ filters, cursor });
                for (const m of page.results)
                    process.stdout.write(`${m.id}  [${m.status}, from ${m.origin}]  ${m.memory}\n`);
                cursor = page.cursor;
            } while (cursor);
        }
        else {
            const id = positionals[1];
            if (!id)
                throw new Error('which memory?');
            if (positionals[0] === 'confirm')
                await memory.confirm(id, { filters });
            else
                await memory.reject(id, { filters });
        }
        await memory.close();
        return;
    }
    process.stdout.write(`${USAGE}\n`);
    process.exitCode = positionals.length ? 1 : 0;
}
main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
});
