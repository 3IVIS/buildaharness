#!/usr/bin/env node
// buildaharness-compile: reads {"spec": ..., "runtime": ...} as JSON on stdin and writes one JSON object on stdout:
// {"ok": true, "runtime", "code", "warnings"} or {"ok": false, "status", "detail"} (the HTTP status the API answers).
// The exit code is 0 for either; anything else means the compiler itself failed.
import { compileSpec } from './compile.js'

async function main(): Promise<void> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  let reply: unknown
  try {
    const request = JSON.parse(Buffer.concat(chunks).toString('utf8')) as { spec?: unknown; runtime?: string | null }
    reply = { ok: true, ...compileSpec(request.spec, request.runtime) }
  } catch (error) {
    const status = (error as { status?: number }).status ?? (error instanceof SyntaxError ? 400 : 500)
    reply = { ok: false, status, detail: error instanceof Error ? error.message : String(error) }
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`)
}

void main()
