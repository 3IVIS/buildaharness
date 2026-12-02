// The Node ports of the claude_cli_client part: a process runner over node:child_process and the tool gate's loopback TCP server.
import { spawn } from 'node:child_process'
import { createServer } from 'node:net'
import type { ProcessRunner, ToolGateHost } from '@buildaharness/runtime'

/** Runs a command with no stdin and piped output. Output is decoded a chunk at a time as UTF-8. */
export const createNodeProcessRunner = (): ProcessRunner => ({
  spawn(command, args, options, events) {
    const proc = spawn(command, args, { cwd: options.cwd, stdio: ['ignore', 'pipe', 'pipe'] })
    proc.stdout.on('data', (chunk: Buffer | string) => events.onStdout(typeof chunk === 'string' ? chunk : chunk.toString('utf-8')))
    proc.stderr.on('data', (chunk: Buffer | string) => events.onStderr(typeof chunk === 'string' ? chunk : chunk.toString('utf-8')))
    proc.on('error', events.onError)
    proc.on('close', events.onClose)
    return { kill: () => { proc.kill() } }
  },
})

/** Listens on an ephemeral loopback port: newline-delimited requests, one reply line each. */
export const createNodeToolGateHost = (): ToolGateHost => ({
  listen(handle) {
    return new Promise((resolvePromise, reject) => {
      const server = createServer((socket) => {
        // A peer that dies mid-request emits 'error'; with no listener that is an uncaught exception that would crash the process.
        socket.on('error', () => {})
        let buffer = ''
        socket.on('data', (chunk: Buffer) => {
          buffer += chunk.toString('utf-8')
          let newlineIndex: number
          while ((newlineIndex = buffer.indexOf('\n')) !== -1) {
            const line = buffer.slice(0, newlineIndex)
            buffer = buffer.slice(newlineIndex + 1)
            if (!line.trim()) continue
            void handle(line).then((reply) => { socket.write(`${reply}\n`) })
          }
        })
      })
      server.on('error', reject)
      server.listen(0, '127.0.0.1', () => {
        const address = server.address()
        if (address === null || typeof address === 'string') {
          reject(new Error('tool gate server failed to bind to a loopback TCP port'))
          return
        }
        resolvePromise({ port: address.port, close: () => { server.close() } })
      })
    })
  }})
