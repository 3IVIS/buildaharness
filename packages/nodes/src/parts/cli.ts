// The local `claude -p` command as a model: its protocol, a client over a process port and a tool-gate port, and the Node ports.
import { closed, code, effects, list, num, obj, oneOf, optional, part, port, RUNTIME, APP_NODE, never, NODE_NOTE, note, str } from './schema'

const message = obj({ role: oneOf('system', 'user', 'assistant'), content: str }, ['role', 'content'])
const usage = obj({ inputTokens: num, outputTokens: num, costUsd: num, cachedInputTokens: num, cacheWriteTokens: num }, ['inputTokens', 'outputTokens'])

export const cliParts = [
  part({
    id: 'parts.claude_cli_protocol',
    description: 'The protocol of the local `claude -p` command, as pure functions: a transcript as a system prompt and one prompt (earlier turns framed as really said), the argument lists (no built-in tools, only the given MCP server, the prompt after `--`), reading the result (reply, usage with cache tokens counted in, the main model of several), stream-json read a chunk at a time with tool steps reported, the failure message, a code fence taken off a JSON reply, and the answers to the one-line requests of the read-only tool gate. The gate fails open: anything unreadable, missing or thrown is an allow.',
    kind: 'code',
    role: 'helper',
    implementation: { import: RUNTIME, exports: ['buildClaudePrompt', 'buildClaudePlainArgs', 'buildClaudeStreamArgs', 'buildClaudeMcpConfig', 'parseClaudeCliOutput', 'primaryModelFromUsage', 'claudeFailureMessage', 'stripJsonCodeFence', 'stripClaudeMcpToolPrefix', 'createClaudeStreamReader', 'answerClaudeToolGate', 'EMPTY_CLAUDE_MCP_CONFIG'], types: ['ParsedClaudeCliOutput', 'ClaudeMcpServer', 'ClaudeStreamReader', 'ClaudeToolGateHandlers'] },
    operations: [
      { export: 'buildClaudePrompt', description: 'The system prompt and the prompt of a transcript.', input: obj({ messages: { type: 'array', items: message } }, ['messages']), code: [], output: obj({ systemPrompt: str, prompt: str }) },
      { export: 'buildClaudePlainArgs', description: 'The arguments of a call with no tools and one JSON result.', input: obj({ systemPrompt: str, prompt: str, model: str }, ['systemPrompt', 'prompt']), code: [], output: list(str) },
      { export: 'buildClaudeStreamArgs', description: 'The arguments of a streamed call with one MCP server.', input: obj({ systemPrompt: str, prompt: str, mcpConfig: str, model: str }, ['systemPrompt', 'prompt', 'mcpConfig']), code: [], output: list(str) },
      { export: 'buildClaudeMcpConfig', description: 'The `--mcp-config` text for one server named file-tools.', input: obj({ server: obj({ command: str, args: list(str), env: obj() }, ['command', 'args', 'env']) }, ['server']), code: [], output: str },
      { export: 'parseClaudeCliOutput', description: 'Reply, usage and model of a result object; text that is not JSON is the reply.', input: obj({ stdout: str }, ['stdout']), code: [], output: obj({ reply: str, usage, model: str }, ['reply']) },
      { export: 'claudeFailureMessage', description: 'Stderr, else the result of an error object, else the exit code.', input: obj({ stdout: str, stderr: str, code: num }, ['stdout', 'stderr']), code: [], output: str },
      { export: 'stripJsonCodeFence', description: 'A fence around the whole reply taken off.', input: obj({ content: str }, ['content']), code: [], output: str },
      { export: 'createClaudeStreamReader', description: 'Reads stream-json a chunk at a time.', input: obj(), code: [optional('onToolStep', 'Gets each tool call of an assistant event.')], returns: 'ClaudeStreamReader' },
      { export: 'answerClaudeToolGate', description: 'The reply line to one request line of the tool gate.', input: obj({ requestLine: str }, ['requestLine']), code: [code('handlers', 'onToolProposal, onToolResult, onToolExecute.', 'ClaudeToolGateHandlers'), optional('log', 'Where a failing handler is reported.')], output: str },
    ],
    effects: effects('none'),
    failure: never('Reading never throws: a result that is not JSON is the reply. The gate answers allow when it cannot decide.'),
    limits: 'It builds and reads text; the process and the socket are the client\'s ports. Output is read as the runner decodes it, so a character split between two chunks is not rejoined (as before). Exports to a framework do not carry it yet (support is missing).',
    docs: note('Claude command protocol'),
  }),
  part({
    id: 'parts.claude_cli_client',
    description: 'A model client over the local `claude -p` command: plain calls, and calls where the command runs its own tool loop against a tool server (an MCP server the app names). The process and the loopback socket are ports, so it runs wherever the ports do (Node, or a desktop shell). Before a read-only tool runs, the tool server asks the client\'s caller through a gate on a loopback port; the gate fails open exactly as the protocol part says. The CLI\'s own tools stay off, the process runs in a folder with no project files, an abort kills the process, and the call can return an action the tool server staged. For developer testing only: a subscription login may not be used for a product.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createClaudeCliClient', 'ClaudeCliClient'], types: ['ProcessRunner', 'ProcessEvents', 'ToolGateHost', 'ClaudeToolSurface', 'ClaudeCliClientOptions'] },
    operations: [
      { export: 'createClaudeCliClient', description: 'The client.', input: obj({ claudePath: str, cwd: str, model: str }, ['cwd']), code: [code('runner', 'Starts the command.', 'ProcessRunner'), optional('gate', 'The loopback host of the tool gate; needed for calls with tools.', 'ToolGateHost'), optional('tools', 'The tool server: whether it is available, its command, folder and environment, and what to do after a call.', 'ClaudeToolSurface')], returns: 'ClaudeCliClient' },
      { export: 'createClaudeCliClient', method: 'callChatSync', description: 'A plain call.', input: obj({ messages: { type: 'array', items: message } }, ['messages']), code: [optional('options', 'model, signal, onUsage.')], output: str },
      { export: 'createClaudeCliClient', method: 'callChatStructured', description: 'A call with tools, or a plain call with a fence taken off.', input: obj({ messages: { type: 'array', items: message } }, ['messages']), code: [optional('tools', 'The tool definitions.'), optional('options', 'onToolProposal, onToolResult, onToolExecute, onToolStep, onUsage, signal, model, structuredOutput.')], output: obj({ content: str }) },
    ],
    ports: [port('runner', 'ProcessRunner', 'Starts a command with no input and reports its output.'), port('gate', 'ToolGateHost', 'Listens on a loopback port for the tool gate.', { required: false })],
    modelCalls: '1',
    effects: effects('reversible', ['whatever the tool server does (it stages writes, shell commands and mail for approval)'], ['the model, through the command']),
    failure: closed('Rejects with the command\'s own message when it exits with a failure or cannot start, and when tools are asked for without a tool surface or a gate host. The tool gate itself never fails closed.', ['Error']),
    limits: 'It does not start the tool server or know its tools: the app does. A call with tools has no limit of its own on how long the command runs. Exports to a framework do not carry it yet (support is missing).',
    docs: note('Claude command client'),
  }),
  part({
    id: 'parts.claude_cli_host_client',
    description: 'A model client over the local `claude -p` command for a desktop shell whose native side starts the command, builds its arguments and keeps the tool server: the client asks the host for a plain call or a call with tools, ends a call the person stops, turns an action the tool server staged into the app\'s own response, and uses the same prompt, reply reading, fence stripping and usage as the other command client. Calls with tools are refused unless the app allows them. For developer testing only: a subscription login may not be used for a product.',
    kind: 'code',
    role: 'wiring',
    implementation: { import: RUNTIME, exports: ['createClaudeHostClient', 'ClaudeHostClient'], types: ['ClaudeHost', 'ClaudeHostCall', 'ClaudeHostToolOutcome', 'ClaudeHostClientOptions'] },
    operations: [
      { export: 'createClaudeHostClient', description: 'The client.', input: obj({ fileTools: { type: 'boolean' }, unavailableMessage: str }), code: [code('host', 'Runs the command: a plain call, a call with tools, a cancel and a request id.', 'ClaudeHost'), optional('stagedResponse', 'Turns the staged action\'s record text into the response that carries it.')], returns: 'ClaudeHostClient' },
      { export: 'createClaudeHostClient', method: 'callChatSync', description: 'A plain call.', input: obj({ messages: { type: 'array', items: message } }, ['messages']), code: [optional('options', 'model, signal, onUsage.')], output: str },
      { export: 'createClaudeHostClient', method: 'callChatStructured', description: 'A call with tools, or a plain call with a fence taken off.', input: obj({ messages: { type: 'array', items: message } }, ['messages']), code: [optional('tools', 'The tool definitions.'), optional('options', 'onToolStep, onUsage, signal, model, structuredOutput.')], output: obj({ content: str }) },
    ],
    ports: [port('host', 'ClaudeHost', 'The native side that runs the command.')],
    modelCalls: '1',
    effects: effects('reversible', ['whatever the tool server does (it stages writes and shell commands for approval)'], ['the model, through the command']),
    failure: closed('Rejects with the host\'s own error, with an abort error when stopped before it starts, and when tools are asked for without being allowed.', ['Error']),
    limits: 'No tool gate on this side: the host owns the tool server and the loopback gate, so a read-only gate is the host\'s. Exports to a framework do not carry it yet (support is missing).',
    docs: note('Claude command host client'),
  }),
  part({
    id: 'parts.claude_cli_node',
    description: 'The Node ports of the claude command client: a process runner over node:child_process (no input, piped output, UTF-8 per chunk) and the loopback TCP host of the tool gate (newline-delimited requests, one reply each, a peer that resets is ignored).',
    kind: 'code',
    role: 'wiring',
    implementation: { import: APP_NODE, exports: ['createNodeProcessRunner', 'createNodeToolGateHost'] },
    operations: [
      { export: 'createNodeProcessRunner', method: 'spawn', description: 'Starts the command.', input: obj({ command: str, args: list(str), cwd: str }, ['command', 'args', 'cwd']), code: [code('events', 'Output, error and end.', 'ProcessEvents')], returns: 'ProcessRunner' },
      { export: 'createNodeToolGateHost', method: 'listen', description: 'Opens the gate on a free loopback port.', input: obj(), code: [code('handle', 'Answers one request line.')], returns: 'ToolGateHost' },
    ],
    effects: effects('irreversible', [], ['a loopback port; the command it runs']),
    failure: closed('Rejects when the port cannot be bound. A start failure goes to `onError`.', ['Error']),
    docs: NODE_NOTE,
  }),
]
