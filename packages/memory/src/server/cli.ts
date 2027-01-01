#!/usr/bin/env node
// buildaharness-memory: run the server, or issue a token for it.
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { createMemory } from '../memory.js'
import { openaiCompatible } from '../openai-compatible.js'
import { SqliteStore } from '../sqlite-store.js'
import type { Model } from '../types.js'
import { serve } from './rest.js'
import { issueToken, readTokens, saveTokens } from './tokens.js'

const USAGE = `buildaharness-memory serve [--db memory.db] [--tokens tokens.json] [--port 8787] [--host 127.0.0.1]
buildaharness-memory token --kind host|agent --user <id> [--user <id> ...] [--agent <id>] [--tokens tokens.json]
  --user '*' gives a host token every user.

The model that reads conversations: MEMORY_MODEL_URL, MEMORY_MODEL and MEMORY_MODEL_KEY for an OpenAI-style server,
or MEMORY_ANTHROPIC_MODEL for Claude. Without one, only stated facts become memories.`

async function modelFromEnv(): Promise<Model | undefined> {
  const { MEMORY_MODEL_URL, MEMORY_MODEL, MEMORY_MODEL_KEY, MEMORY_ANTHROPIC_MODEL } = process.env
  if (MEMORY_ANTHROPIC_MODEL) return (await import('../anthropic.js')).anthropic({ model: MEMORY_ANTHROPIC_MODEL })
  if (MEMORY_MODEL_URL && MEMORY_MODEL) return openaiCompatible({ baseUrl: MEMORY_MODEL_URL, model: MEMORY_MODEL, apiKey: MEMORY_MODEL_KEY })
  return undefined
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      db: { type: 'string', default: 'memory.db' },
      tokens: { type: 'string', default: 'tokens.json' },
      port: { type: 'string', default: '8787' },
      host: { type: 'string', default: '127.0.0.1' },
      kind: { type: 'string' },
      user: { type: 'string', multiple: true },
      agent: { type: 'string' },
    },
  })
  const tokensPath = resolve(values.tokens!)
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
    const memory = createMemory({ store: new SqliteStore(resolve(values.db!)), model: await modelFromEnv(), onError: report })
    // Read on each request, so a token added or removed takes effect without a restart.
    await serve(memory, () => readTokens(tokensPath), { port: Number(values.port), host: values.host, onError: report })
    console.error(`memory server on http://${values.host}:${values.port}`)
    return
  }
  process.stdout.write(`${USAGE}\n`)
  process.exitCode = positionals.length ? 1 : 0
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
