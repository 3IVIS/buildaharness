#!/usr/bin/env node
// buildaharness-memory: run the server, or issue a token for it.
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createMemory } from '../memory.js'
import { openaiCompatible } from '../openai-compatible.js'
import { SqliteStore } from '../sqlite-store.js'
import type { RecordStore } from '../store.js'
import type { Model } from '../types.js'
import { serve } from './rest.js'
import { issueToken, readTokens, saveTokens } from './tokens.js'

const USAGE = `buildaharness-memory serve [--db <file or postgres://…>] [--tokens <file>] [--port 8787] [--host 127.0.0.1]
buildaharness-memory mcp [--db <file>]              MCP on stdin/stdout; MEMORY_USER_ID names the person
buildaharness-memory hook --user <id> [--db <file>]    a Claude Code hook: reads the event on stdin
buildaharness-memory hooks --user <id>                 prints the settings that wire those hooks
buildaharness-memory review --user <id> [--db <file>]
buildaharness-memory confirm <memory id> --user <id> | reject <memory id> --user <id>
buildaharness-memory token --kind host|agent --user <id> [--user <id> ...] [--agent <id>] [--tokens <file>]
  --user '*' gives a host token every user.

--db also takes a Postgres address (needs the pg package). Files default to ~/.buildaharness/memory/ (MEMORY_STORE and MEMORY_TOKENS override).

The model that reads conversations: MEMORY_MODEL_URL, MEMORY_MODEL and MEMORY_MODEL_KEY for an OpenAI-style server,
or MEMORY_ANTHROPIC_MODEL for Claude. Without one, only stated facts become memories.`

async function modelFromEnv(): Promise<Model | undefined> {
  const { MEMORY_MODEL_URL, MEMORY_MODEL, MEMORY_MODEL_KEY, MEMORY_ANTHROPIC_MODEL } = process.env
  if (MEMORY_ANTHROPIC_MODEL) {
    const connector = await import('../anthropic.js').catch(() => {
      throw new Error('to use Claude, install its SDK beside this package: npm install @anthropic-ai/sdk')
    })
    return connector.anthropic({ model: MEMORY_ANTHROPIC_MODEL })
  }
  if (MEMORY_MODEL_URL && MEMORY_MODEL) return openaiCompatible({ baseUrl: MEMORY_MODEL_URL, model: MEMORY_MODEL, apiKey: MEMORY_MODEL_KEY })
  return undefined
}

async function main(): Promise<void> {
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
    },
  })
  const database = values.db!
  const postgres = /^postgres(ql)?:\/\//.test(database)
  const store = async (): Promise<RecordStore> => {
    if (!postgres) return new SqliteStore(resolve(database))
    const [{ default: pg }, { PostgresStore }] = await Promise.all([import('pg'), import('../postgres-store.js')]).catch(() => {
      throw new Error('to use Postgres, install its driver beside this package: npm install pg')
    })
    return new PostgresStore(new pg.Pool({ connectionString: database }))
  }
  const tokensPath = resolve(values.tokens!)
  for (const file of postgres ? [tokensPath] : [tokensPath, resolve(database)]) mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  if (positionals[0] === 'token') {
    const users = values.user?.includes('*') ? '*' : (values.user ?? [])
    const { token, stored } = issueToken({ kind: values.kind as 'host' | 'agent', users, ...(values.agent && { agentId: values.agent }) })
    saveTokens(tokensPath, [...readTokens(tokensPath), stored])
    process.stdout.write(`${token}\n`)
    console.error(`Saved its hash to ${tokensPath}. The token itself is shown only now.`)
    return
  }
  if (positionals[0] === 'serve') {
    const report = (error: unknown): void => console.error('memory:', error instanceof Error ? error.message : error)
    const memory = createMemory({ store: await store(), model: await modelFromEnv(), onError: report })
    // Read on each request, so a token added or removed takes effect without a restart.
    await serve(memory, () => readTokens(tokensPath), { port: Number(values.port), host: values.host, onError: report })
    console.error(`memory server on http://${values.host}:${values.port}`)
    return
  }
  const open = async () =>
    createMemory({ store: await store(), model: await modelFromEnv(), onError: (e) => console.error('memory:', e instanceof Error ? e.message : e) })
  if (positionals[0] === 'mcp') {
    const userId = process.env.MEMORY_USER_ID ?? values.user?.[0]
    if (!userId) throw new Error('set MEMORY_USER_ID to whose memory this is')
    const { createMcpServer } = await import('./mcp.js')
    const { StdioServerTransport } = await import('@modelcontextprotocol/sdk/server/stdio.js')
    await createMcpServer(await open(), { userId, agentId: values.agent, project: process.cwd() }).connect(new StdioServerTransport())
    return
  }
  if (positionals[0] === 'hooks') {
    const userId = values.user?.[0]
    if (!userId) throw new Error('--user is required')
    const { hookSettings } = await import('./hooks.js')
    const quoted = (s: string): string => `'${s.replaceAll("'", "'\\''")}'`
    process.stdout.write(`${JSON.stringify(hookSettings(`npx -y @buildaharness/memory hook --user ${quoted(userId)}`), null, 2)}\n`)
    return
  }
  if (positionals[0] === 'hook') {
    // A hook must never stop the session: whatever fails is reported and it exits well.
    try {
      const userId = values.user?.[0] ?? process.env.MEMORY_USER_ID
      if (!userId) throw new Error('--user is required')
      const parts: Buffer[] = []
      for await (const part of process.stdin) parts.push(part as Buffer)
      const { runHook } = await import('./hooks.js')
      const memory = await open()
      process.stdout.write(await runHook(memory, userId, JSON.parse(Buffer.concat(parts).toString('utf8'))))
      await memory.close()
    } catch (error) {
      console.error('memory hook:', error instanceof Error ? error.message : error)
    }
    return
  }
  // The person's own commands, on the database itself.
  if (['review', 'confirm', 'reject'].includes(positionals[0] ?? '')) {
    const userId = values.user?.[0]
    if (!userId) throw new Error('--user is required')
    const memory = await open()
    const filters = { userId }
    if (positionals[0] === 'review') {
      let cursor: string | undefined
      do {
        const page = await memory.pending({ filters, cursor })
        for (const m of page.results) process.stdout.write(`${m.id}  [${m.status}, from ${m.origin}]  ${m.memory}\n`)
        cursor = page.cursor
      } while (cursor)
    } else {
      const id = positionals[1]
      if (!id) throw new Error('which memory?')
      if (positionals[0] === 'confirm') await memory.confirm(id, { filters })
      else await memory.reject(id, { filters })
    }
    await memory.close()
    return
  }
  process.stdout.write(`${USAGE}\n`)
  process.exitCode = positionals.length ? 1 : 0
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
