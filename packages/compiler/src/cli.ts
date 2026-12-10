#!/usr/bin/env node
// buildaharness-compile: reads {"spec": ..., "runtime": ...} as JSON on stdin and writes one JSON object on stdout:
// {"ok": true, "runtime", "code", "warnings"} or {"ok": false, "status", "detail"} (the HTTP status the API answers).
// The exit code is 0 for either; anything else means the compiler itself failed.
// With "codegen_only": true the spec is not validated again (the API has done it) and "detail" is the compiler's own
// message; "extra_tool_impls" then carries the server's plugin tool bodies. {"batch": [request, ...]} answers
// {"batch": [reply, ...]} from one process, for callers with many specs.
import { compileSpec, generateCode, type ExtraToolImpls } from './compile.js'
import { unservedFeatures } from './harness-service.js'
import type { NodeCatalogue } from './registered-nodes.js'

interface Request {
  spec?: unknown
  runtime?: string | null
  codegen_only?: boolean
  extra_tool_impls?: ExtraToolImpls
  /** The manifest of the nodes the caller's node service runs, if not the ones that ship. */
  node_manifest?: NodeCatalogue
  /** Mastra only: import the code steps from a module instead of calling the node service. {mode:'import', module, exports?} */
  code_nodes?: unknown
  /** Python targets: 'local' (default) writes in-process harness code, 'service' calls the node service. */
  /** 'service' or absent; 'local' is refused with a message (retired 2026-12-10) */
  harness_nodes?: unknown
  /** Answers {ok, unserved: [{feature, message}]}: what the spec uses that service mode refuses. Nothing is compiled. */
  check_service?: boolean
}

function failure(error: unknown) {
  const status = (error as { status?: number }).status ?? (error instanceof SyntaxError ? 400 : 500)
  return { ok: false, status, detail: error instanceof Error ? error.message : String(error) }
}

function answer(request: Request): unknown {
  try {
    if (request.check_service) {
      const spec = request.spec
      return { ok: true, unserved: spec && typeof spec === 'object' ? unservedFeatures(spec as Record<string, unknown>) : [] }
    }
    if (request.codegen_only) {
      const runtime = String(request.runtime)
      return { ok: true, runtime, ...generateCode(request.spec, runtime, request.extra_tool_impls, request.node_manifest, request.code_nodes, { harnessNodes: request.harness_nodes as 'service' | undefined }) }
    }
    return { ok: true, ...compileSpec(request.spec, request.runtime, request.node_manifest, request.code_nodes, { harnessNodes: request.harness_nodes as 'service' | undefined }) }
  } catch (error) {
    return failure(error)
  }
}

async function main(): Promise<void> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer)
  let reply: unknown
  try {
    const input = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Request & { batch?: Request[] }
    reply = input.batch ? { batch: input.batch.map(answer) } : answer(input)
  } catch (error) {
    reply = failure(error)
  }
  process.stdout.write(`${JSON.stringify(reply)}\n`)
}

void main()
