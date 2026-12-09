// Compiles a FlowSpec to LangGraph Python code.
// The golden files in packages/compiler/fixtures/golden/langgraph/ hold its output for every test flow.
//
// The input is the spec as written, not as a schema would normalise it. Where the Python raised on a value of the wrong
// kind (a number where it iterates, a string where it calls .get), this raises SpecError rather than write other code.
import { pythonMapStep, pythonNodeStep } from './registered-nodes.js'
import { checkShape, SpecError } from './check-shape.js'
import { prepareForCodegen } from './codegen-guard.js'
import * as harness from './harness-nodes.js'
import * as wiring from './harness-wiring.js'
import * as svc from './harness-service.js'
import { parseExpression, toPython, type Expression, terminationKeyword } from './expression.js'
import { dumps, get, isName, replaceAll, truthy } from './python.js'
import type { CompileResult, RawSpec } from './types.js'

type Node = any

export const ADAPTER_VERSION = '0.1.0'
const LG_MIN = '>=0.2.0'
const LCX_OPENAI_MIN = '>=0.2.0'

// ─── Python behaviour that python.ts does not cover ─────────────────────────

/** Python's float formatting: always with a point or an exponent, the exponent at least two digits. */
function pyFloat(n: number): string {
  const magnitude = Math.abs(n)
  if (magnitude !== 0 && (magnitude < 1e-4 || magnitude >= 1e16)) return n.toExponential().replace(/e([+-])(\d)$/, 'e$10$2')
  return Number.isInteger(n) ? `${n}.0` : String(n)
}

function reprString(value: string): string {
  const quote = value.includes("'") && !value.includes('"') ? '"' : "'"
  let out = ''
  for (const c of value) {
    const code = c.codePointAt(0) as number
    if (c === '\\' || c === quote) out += `\\${c}`
    else if (c === '\n') out += '\\n'
    else if (c === '\r') out += '\\r'
    else if (c === '\t') out += '\\t'
    else if (c !== ' ' && /[\p{C}\p{Z}]/u.test(c)) {
      const [prefix, width] = code < 0x100 ? ['x', 2] : code < 0x10000 ? ['u', 4] : ['U', 8]
      out += `\\${prefix}${code.toString(16).padStart(width as number, '0')}`
    } else out += c
  }
  return `${quote}${out}${quote}`
}

/** repr(), also for Maps (dicts keeping insertion order), small floats and the characters Python does not print. */
function repr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : pyFloat(value)
  if (typeof value === 'string') return reprString(value)
  if (Array.isArray(value)) return `[${value.map(repr).join(', ')}]`
  const entries = value instanceof Map ? [...value] : Object.entries(value as object)
  return `{${entries.map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(', ')}}`
}

/** str(): what an f-string writes. */
const str = (value: unknown): string => (typeof value === 'string' ? value : repr(value))

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const has = (object: object, key: unknown): boolean => typeof key === 'string' && Object.prototype.hasOwnProperty.call(object, key)

/** A value Python calls .get() or .items() on. */
function dict(value: unknown, what: string): Record<string, any> {
  if (!isObject(value)) throw new SpecError(`${what} must be an object`)
  return value
}
/** `value or {}`, then used as a dict. */
const dictOrEmpty = (value: unknown, what: string): Record<string, any> => (truthy(value) ? dict(value, what) : {})
/** `value or []`. */
const orList = (value: unknown): unknown => (truthy(value) ? value : [])

/** What a Python `for` loop sees: list items, the characters of a string, the keys of a dict. */
function iterate(value: unknown, what: string): any[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return Array.from(value)
  if (isObject(value)) return Object.keys(value)
  throw new SpecError(`${what} must be a list`)
}

/** A value Python puts in a set or looks up in a dict: lists and objects raise there. */
function hashable<T>(value: T, what: string): T {
  if (value !== null && typeof value === 'object') throw new SpecError(`${what} must not be a list or an object`)
  return value
}

/** A value Python calls a string method on. */
function text(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new SpecError(`${what} must be a string`)
  return value
}

/** `part in value`. */
function contains(value: unknown, part: string, what: string): boolean {
  if (typeof value === 'string' || Array.isArray(value)) return value.includes(part)
  if (isObject(value)) return has(value, part)
  throw new SpecError(`${what} must be a string`)
}

// Python's whitespace: unlike JavaScript's, it includes \x1c-\x1f and \x85 and not the byte order mark.
const SPACE = '[\\t-\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000]'
const ALL_SPACE = new RegExp(`^${SPACE}*$`)
const ONE_SPACE = new RegExp(`^${SPACE}$`)
function rstrip(value: string): string {
  let end = value.length
  while (end > 0 && ONE_SPACE.test(value[end - 1] as string)) end -= 1
  return value.slice(0, end)
}
function strip(value: string): string {
  const right = rstrip(value)
  let start = 0
  while (start < right.length && ONE_SPACE.test(right[start] as string)) start += 1
  return right.slice(start)
}
/** str.splitlines() of text that does not end in a line break. */
const splitLines = (value: string): string[] => (value ? value.split(/\r\n|[\n\v\f\r\x1c-\x1e\x85\u2028\u2029]/) : [])

// ─── Utilities ───────────────────────────────────────────────────────────────

/** Any node or agent id as a Python identifier. */
export function safeId(id: unknown): string {
  const kept = iterate(id, 'an id')
    .map((c) => {
      const part = text(c, 'a part of an id')
      return part === '_' || /^[\p{L}\p{N}]+$/u.test(part) ? part : '_'
    })
    .join('')
  return kept.replace(/^[0-9]+/, '') || '_node'
}

/** A triple-quoted Python string literal. */
const LINE_BREAK = /[\n\r\v\f\x1c-\x1e\x85\u2028\u2029]/
function pyStr(value: unknown): string {
  let s = text(value, 'a prompt or description')
  // a text over several lines goes on one line, escaped: node bodies are indented line by line, which would change it
  if (LINE_BREAK.test(s)) return repr(s)
  let tail = ''
  if (s.endsWith('"')) {
    // it would merge with the closing quotes and end the literal early
    s = s.slice(0, -1)
    tail = '\\"'
  }
  return `"""${replaceAll(replaceAll(s, '\\', '\\\\'), '"""', '\\"\\"\\"')}${tail}"""`
}

/** `module:function` as [module, function]; a reference without a function gets the default one. */
function reference(ref: unknown, fallback: string): [unknown, string] {
  if (!contains(ref, ':', 'a function reference')) return [ref, fallback]
  const path = text(ref, 'a function reference')
  const at = path.lastIndexOf(':')
  return [path.slice(0, at), path.slice(at + 1)]
}

// ─── Graph analysis ──────────────────────────────────────────────────────────

const edgeFrom = (e: any): any => get(e, 'from', get(e, 'source', ''))
const edgeTo = (e: any): any => get(e, 'to', get(e, 'target', ''))

/** node id → neighbour ids, for the edges whose two ends are nodes. */
function forwardEdges(nodes: Node[], edges: any[]): Map<unknown, unknown[]> {
  const ids = new Set<unknown>(nodes.map((n) => n.id))
  const forward = new Map<unknown, unknown[]>()
  for (const e of edges) {
    const from = hashable(edgeFrom(e), 'an edge source')
    const to = edgeTo(e)
    if (ids.has(from) && ids.has(hashable(to, 'an edge target'))) forward.set(from, [...(forward.get(from) ?? []), to])
  }
  return forward
}

/** Kahn's topological sort; nodes in a cycle follow in the order they are written. */
function topoSort(nodes: Node[], edges: any[]): Node[] {
  const byId = new Map<unknown, Node>(nodes.map((n) => [n.id, n]))
  const inDegree = new Map<unknown, number>(nodes.map((n) => [n.id, 0]))
  const forward = forwardEdges(nodes, edges)
  for (const targets of forward.values()) for (const t of targets) inDegree.set(t, (inDegree.get(t) as number) + 1)
  const queue = [...inDegree].filter(([, d]) => d === 0).map(([id]) => id)
  const order: unknown[] = []
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    order.push(id)
    for (const t of forward.get(id) ?? []) {
      inDegree.set(t, (inDegree.get(t) as number) - 1)
      if (inDegree.get(t) === 0) queue.push(t)
    }
  }
  const seen = new Set(order)
  // an id written twice and left in a cycle is listed twice, as the Python did
  for (const n of nodes) if (!seen.has(n.id)) order.push(n.id)
  return order.map((id) => byId.get(id))
}

/** target node id → the source ids named by context_from. */
function contextMap(edges: any[]): Map<unknown, any[]> {
  const context = new Map<unknown, any[]>()
  for (const e of edges) {
    const from = get<unknown>(e, 'context_from', [])
    const to = edgeTo(e)
    if (truthy(from) && truthy(to)) {
      hashable(to, 'an edge target')
      context.set(to, [...(context.get(to) ?? []), ...iterate(from, 'context_from')])
    }
  }
  return context
}

const OUTPUT_KEY_TYPES = new Set(['llm_call', 'memory_read', 'hitl_breakpoint', 'parallel_join'])

/** node id → the state key its result is written to, or null. */
function outputKeyMap(nodes: Node[]): Map<unknown, unknown> {
  return new Map(
    nodes.map((n): [unknown, unknown] => {
      if (OUTPUT_KEY_TYPES.has(n.type)) return [n.id, get(n, 'output_key', null)]
      if (n.type === 'agent_role' || n.type === 'agent_debate') {
        return [n.id, get(dictOrEmpty(get(n, 'config', null), 'config'), 'output_field', null)]
      }
      return [n.id, null]
    }),
  )
}

const NOT_GRAPH_NODES = new Set(['input', 'output', 'annotation', 'condition'])
const FAIL_BRANCH_TYPES = new Set(['llm_call', 'tool_invoke'])

/** Where an edge naming this node leads in the graph: the node, END for an output, null for anything else. */
function destinationOf(types: Map<unknown, unknown>, target: unknown): string | null {
  const type = types.get(target) as string | undefined
  if (type === undefined) return null
  if (type === 'output') return '__end__'
  return type === 'condition' || !NOT_GRAPH_NODES.has(type) ? (target as string) : null
}

interface FailRoute {
  /** The state key holding the error of the node's last run, or None. */
  key: string
  destination: string
}

/** node id → where its fail_branch leads, for the nodes whose target is part of the graph. */
function failRoutes(nodes: Node[]): Map<unknown, FailRoute> {
  const types = new Map<unknown, unknown>(nodes.map((n) => [n.id, n.type]))
  const routes = new Map<unknown, FailRoute>()
  for (const n of nodes) {
    if (!FAIL_BRANCH_TYPES.has(n.type)) continue
    const target = get<unknown>(dictOrEmpty(get(n, 'fail_branch', null), 'fail_branch'), 'target', '')
    const destination = truthy(target) ? destinationOf(types, target) : null
    if (destination !== null) routes.set(n.id, { key: `_fail_${safeId(n.id)}`, destination })
  }
  return routes
}

/** The attempts of a node with a fail_branch. With a route, the last failure is recorded for the router to read. */
function retried(core: string, attempts: unknown, target: unknown, route: FailRoute | undefined): string {
  const indent = (code: string, by: string) => splitLines(code).map((line) => `${by}${line}`).join('\n')
  const last = `        if _attempt == ${str(attempts)} - 1:`
  if (!route) {
    return `for _attempt in range(${str(attempts)}):
    try:
${indent(core, '        ')}
    except Exception as _e:
${last}
            err = RuntimeError(str(_e))
            err.fail_target = ${repr(target)}  # type: ignore[attr-defined]
            raise err
`
  }
  return `def _attempt_once() -> dict:
${indent(core, '    ')}

for _attempt in range(${str(attempts)}):
    try:
        return {**_attempt_once(), ${repr(route.key)}: None}
    except GraphInterrupt:
        raise  # a pause for a person is not a failure
    except Exception as _e:
${last}
            return {${repr(route.key)}: f'{type(_e).__name__}: {_e}'}  # on to ${repr(target)}
`
}

// ─── Code sections ───────────────────────────────────────────────────────────

const HARNESS_PREAMBLE = `# ─── Harness state ───────────────────────────────────────────────────────────
import sys as _sys, pathlib as _pl, os as _os
# __file__ is undefined when the code is exec()'d — fall back to cwd (/app in container)
_sys.path.insert(0, str(_pl.Path(globals().get('__file__') or _os.getcwd()).resolve().parent
                        if globals().get('__file__') else _os.getcwd()))
import threading as _threading, uuid as _uuid_run
from harness.runtime import build_harness_run_state as _build_harness_run_state

# One HarnessRunState per run. A run gets an id when it starts, kept in its flow state, so a resume finds its own.
_harness_runs: dict = {}
_harness_lock = _threading.Lock()


def harness_state(run_id: str):
    """The HarnessRunState of a run, by the '_harness_run' of its flow state."""
    with _harness_lock:
        run = _harness_runs.pop(run_id, None)
        if run is None:
            # seeded the way the TS initializeHarness seeds a run
            run = _build_harness_run_state(os.environ.get("HARNESS_RUN_ID") or run_id)
        _harness_runs[run_id] = run  # the most recently used last
        while _HARNESS_RUNS_KEPT is not None and len(_harness_runs) > _HARNESS_RUNS_KEPT:
            del _harness_runs[next(iter(_harness_runs))]
        return run


def _harness_start(state) -> dict:
    return {'_harness_run': _uuid_run.uuid4().hex}


try:
    from harness.process_tools import list_processes as _list_processes
    from harness.process_tools import load_process as _load_process
    from harness.process_tools import get_current_step as _get_current_step
    from harness.process_tools import complete_step as _complete_step
    from harness.process_registry import DEFAULT_REGISTRY as _concept_registry
    def list_processes(): return _list_processes(_concept_registry)
    def load_process(concept_id, run_id): return _load_process(concept_id, harness_state(run_id).task_graph, _concept_registry)
    def get_current_step(run_id): return _get_current_step(harness_state(run_id).task_graph)
    def complete_step(step_id, run_id): return _complete_step(step_id, harness_state(run_id).task_graph)
except ImportError:
    pass

`

// a run that can be resumed is kept, as its checkpoint is
const SERVICE_PREAMBLE = `# ─── Harness state (node service) ────────────────────────────────────────────
import uuid as _uuid_run
${svc.SERVICE_IMPORT}

# A run gets an id when it starts, kept in its flow state, so a resume finds its own run in the node service.
def _harness_start(state) -> dict:
    return {'_harness_run': _uuid_run.uuid4().hex}

`

const harnessPreamble = (spec: RawSpec): string =>
  svc.serviceMode() ? SERVICE_PREAMBLE : `${HARNESS_PREAMBLE}# runs kept in memory: all of them when a run can be resumed, else only the latest
_HARNESS_RUNS_KEPT: int | None = ${checkpointed(spec) ? 'None' : '1000'}

`

/** In a flow with a control_state node, what a node that acts calls first. */
const RUN_OF_STATE = "state.get('_harness_run', '')"
const actionGate = (): string =>
  svc.serviceMode() ? svc.serviceActionGate('state: dict, node_id: str', RUN_OF_STATE) : wiring.actionGate('state: dict, node_id: str', "harness_state(state.get('_harness_run', ''))")


const QDRANT_HELPER = `def _qdrant_search(
    query: str,
    collection: str,
    embedding_model: str,
    top_k: int = 5,
    min_score: float = 0.0,
) -> list[dict]:
    """Embed *query* and run a cosine similarity search against Qdrant."""
    _base = os.environ.get("EMBED_BASE_URL") or os.environ.get("OPENAI_BASE_URL", "")
    _key  = os.environ.get("OPENAI_API_KEY", "ollama")
    _emb  = OpenAIEmbeddings(model=embedding_model, base_url=_base or None, api_key=_key,
                              check_embedding_ctx_length=False)
    _vec  = _emb.embed_query(query)
    _client = QdrantClient(url=os.environ.get("QDRANT_URL", "http://localhost:6333"))
    try:
        _result = _client.query_points(
            collection_name=collection,
            query=_vec,
            limit=top_k,
            score_threshold=min_score,
            with_payload=True,
        )
    except Exception as _e:
        if getattr(_e, "status_code", None) == 404 or "doesn't exist" in str(_e):
            return []
        raise
    return [
        {"text": h.payload.get("text", ""), "source": h.payload.get("source", ""), "score": h.score}
        for h in _result.points
    ]

`

const HELPERS = `# ─── Runtime helpers (ADR-001) ────────────────────────────────────────────────

def _resolve(state: dict, expr: str) -> Any:
    """Resolve a $.state.key JSONPath expression, with [n] or .n for list items, against current state."""
    path = re.sub(r'^\\$\\.state\\.', '', expr.strip())
    path = re.sub(r'^\\$\\.', '', path)
    segments = re.findall(r'\\[\\d+\\]|[^.\\[]+', path)
    val: Any = state if segments else None
    for segment in segments:
        index = segment[1:-1] if segment.startswith('[') else segment
        if isinstance(val, list) and index.isdecimal() and int(index) < len(val):
            val = val[int(index)]
        elif isinstance(val, dict) and not segment.startswith('['):
            val = val.get(segment)
        else:
            return None
    return val


def _render(template: str, state: dict) -> str:
    """Render {{$.state.key}} mustache expressions against current state."""
    def _sub(m: re.Match) -> str:
        val = _resolve(state, m.group(1).strip())
        return str(val) if val is not None else ''
    return re.sub(r'\\{\\{([^}]+)\\}\\}', _sub, template)


# Shared stores — Redis-backed when REDIS_URL is set, in-memory fallback.
# Redis keys: buildaharness:store:{store_id}:{key}, TTL 24 h (86400 s).
_STORES: dict[str, dict] = {}
_REDIS_URL = os.environ.get("REDIS_URL", "")
_redis_client: Any = None

def _get_redis() -> Any:
    global _redis_client
    if _redis_client is None and _REDIS_URL:
        try:
            import redis as _rm
            _redis_client = _rm.from_url(_REDIS_URL, decode_responses=True)
        except Exception:
            pass
    return _redis_client

def _store_get(store_id: str, key: Any) -> Any:
    _r = _get_redis()
    if _r is not None:
        try:
            _v = _r.get(f"buildaharness:store:{store_id}:{key}")
            return json.loads(_v) if _v is not None else None
        except Exception:
            pass
    return _STORES.get(store_id, {}).get(str(key))

def _store_set(store_id: str, key: Any, value: Any, overwrite: bool = True) -> None:
    _r = _get_redis()
    if _r is not None:
        try:
            _rk = f"buildaharness:store:{store_id}:{key}"
            if overwrite or not _r.exists(_rk):
                _r.setex(_rk, 86400, json.dumps(value, default=str))
            return
        except Exception:
            pass
    if store_id not in _STORES:
        _STORES[store_id] = {}
    if overwrite or str(key) not in _STORES[store_id]:
        _STORES[store_id][str(key)] = value


def _strip_code_fence(s: str) -> str:
    """Strip markdown code fences from an LLM response before JSON parsing.

    Models like claude-cli-sonnet wrap JSON in \`\`\`json ... \`\`\` blocks.
    json.loads() fails on these; this strips the fences so parsing succeeds.
    """
    s = s.strip()
    if not s.startswith("\`\`\`"):
        return s
    lines = s.split("\\n")
    end = len(lines) - 1
    while end > 0 and lines[end].strip() in ("\`\`\`", ""):
        end -= 1
    return "\\n".join(lines[1:end + 1]).strip()


def _make_llm(model: str, temperature: float = 0.7, max_tokens: int = 1024) -> "ChatOpenAI":
    """Build a ChatOpenAI instance; routes to Ollama when OPENAI_BASE_URL is set."""
    _base_url = os.environ.get("OPENAI_BASE_URL", "")
    _api_key  = os.environ.get("OPENAI_API_KEY", "")
    kw: dict = {"model": model, "temperature": temperature, "max_tokens": max_tokens}
    if _base_url:
        kw["base_url"] = _base_url
        kw["api_key"]  = _api_key or "ollama"
    return ChatOpenAI(**kw)


def _invoke_with_trace(node_id: str, model: str, llm, messages: list):
    """Invoke LLM and record a Langfuse 4.x generation observation when configured.

    Uses start_as_current_observation (Langfuse ≥3.x OTEL SDK) — no langchain
    package required. Falls back to plain llm.invoke() if Langfuse is absent.
    """
    if not os.environ.get("LANGFUSE_PUBLIC_KEY"):
        return llm.invoke(messages)
    try:
        from langfuse import get_client as _lf_get
        _lf = _lf_get()
        _inp = [
            {"role": "system" if getattr(m, "type", "") == "system" else "user",
             "content": m.content}
            for m in messages
        ]
        with _lf.start_as_current_observation(
            name=f"llm-{node_id}",
            as_type="generation",
            model=model,
            input=_inp,
        ):
            _resp = llm.invoke(messages)
            _tok = getattr(_resp, "usage_metadata", {}) or {}
            # Thinking-mode models (e.g. qwen3) may return empty content when the
            # reasoning tokens consume the full max_tokens budget. Check
            # additional_kwargs for reasoning_content as a fallback, then fall
            # back to a stripped string repr so the span always has some output.
            _content = _resp.content
            if not _content:
                _ak = getattr(_resp, "additional_kwargs", {}) or {}
                _content = (
                    _ak.get("reasoning_content")
                    or _ak.get("thinking")
                    or None
                )
            if _content:
                import re as _re
                _content = (
                    _re.sub(r"<think>.*?</think>", "", str(_content), flags=_re.DOTALL).strip()
                    or _content
                )
            _lf.update_current_generation(
                output=_content or None,
                usage_details={
                    "input": _tok.get("input_tokens", 0),
                    "output": _tok.get("output_tokens", 0),
                },
            )
            return _resp
    except Exception:
        return llm.invoke(messages)


try:
    from langgraph.errors import GraphRecursionError as _GraphRecursionError
except ImportError:
    _GraphRecursionError = RecursionError

def _invoke_agent_with_trace(node_id: str, model: str, agent, messages: list, recursion_limit: int = 25):
    """Invoke a ReAct agent and record a Langfuse 4.x generation span when configured.

    Wraps the full agent.invoke() call (which includes the internal ReAct loop)
    in a single generation observation so it appears in Langfuse traces.
    Falls back to plain agent.invoke() when Langfuse is absent.
    On GraphRecursionError returns empty messages so the caller's direct-LLM
    fallback fires instead of propagating an exception.
    """
    _inp = [
        {"role": "system" if getattr(m, "type", "") == "system" else "user",
         "content": (m.content or "")[:1000]}
        for m in messages
    ]
    _cfg = {"recursion_limit": recursion_limit}
    if not os.environ.get("LANGFUSE_PUBLIC_KEY"):
        try:
            return agent.invoke({"messages": messages}, config=_cfg)
        except _GraphRecursionError:
            return {"messages": []}
    try:
        from langfuse import get_client as _lf_get
        import re as _re
        _lf = _lf_get()
        with _lf.start_as_current_observation(
            name=f"agent-{node_id}",
            as_type="generation",
            model=model,
            input=_inp,
        ):
            _out = agent.invoke({"messages": messages}, config=_cfg)
            _msgs = _out.get("messages") or []
            # Walk backwards to find the last AI message with real prose.
            # qwen3/Ollama may embed tool results as inline JSON in AIMessages,
            # so skip messages that are non-AI, empty, or pure JSON objects.
            _final_content = ""
            for _m in reversed(_msgs):
                if getattr(_m, "type", "") != "ai":
                    continue
                _mc = _re.sub(r"<think>.*?</think>", "",
                              str(getattr(_m, "content", "") or ""),
                              flags=_re.DOTALL).strip()
                if _mc and not (_mc.startswith("{") or _mc.startswith("[")):
                    _final_content = _mc[:2000]
                    break
            _lf.update_current_generation(output=_final_content or None)
            return _out
    except _GraphRecursionError:
        return {"messages": []}
    except Exception:
        try:
            return agent.invoke({"messages": messages}, config=_cfg)
        except _GraphRecursionError:
            return {"messages": []}

`

const OUTPUT_FIELD_HELPER = `def _output_field(result: Any, path: str) -> Any:
    """The part of a tool's result an output_map names. 'result' and '' name the whole of it."""
    value = result
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except ValueError:
            pass
    if not path or (path == 'result' and not (isinstance(value, dict) and path in value)):
        return result
    return _resolve(value, path)

`

const hasOutputMap = (spec: RawSpec): boolean =>
  get<Node[]>(spec, 'nodes', []).some((n) => n.type === 'tool_invoke' && truthy(get(n, 'output_map', null)))

/** A node's input_map as a Python expression: a $. path is looked up in the state, anything else is passed as written. */
function inputExpression(value: unknown): string {
  if (typeof value === 'string') return value.startsWith('$.') ? `_resolve(state, ${repr(value)})` : repr(value)
  if (Array.isArray(value)) return `[${value.map(inputExpression).join(', ')}]`
  if (isObject(value)) return `{${Object.entries(value).map(([k, v]) => `${repr(k)}: ${inputExpression(v)}`).join(', ')}}`
  return repr(value)
}

/** An output_map, written {field of the result: state key}, as [state key, field] pairs. */
function outputEntries(outputMap: unknown): [stateKey: string, field: string][] {
  return Object.entries(dictOrEmpty(outputMap, 'output_map')).map(([field, to]) => [
    text(to, 'an output_map value').replace(/^\$\.(state\.)?/, ''),
    field.replace(/^\$\.(state\.|subgraph\.)?/, ''),
  ])
}

const storesOf = (spec: RawSpec) => dictOrEmpty(get(spec, 'memory_stores', null), 'spec.memory_stores')
const hasQdrantStore = (spec: RawSpec): boolean =>
  Object.values(storesOf(spec)).some((s) => get(dict(s, 'a memory store'), 'backend', null) === 'qdrant')
const flowConfigOf = (spec: RawSpec) => dictOrEmpty(get(spec, 'flow_config', null), 'spec.flow_config')
const checkpointOf = (spec: RawSpec) => dictOrEmpty(get(flowConfigOf(spec), 'checkpoint', null), 'flow_config.checkpoint')
const toolsOf = (spec: RawSpec) => dictOrEmpty(get(spec, 'tools', null), 'spec.tools')
const harnessMetaOf = (spec: RawSpec) => dictOrEmpty(get(spec, 'harness_meta', null), 'spec.harness_meta')
const harnessInputKeyOf = (spec: RawSpec) => get<unknown>(harnessMetaOf(spec), 'input_key', 'input')
/** Whether the code needs the harness state: any harness node does, whatever harness_meta says. */
const usesHarness = (spec: RawSpec): boolean =>
  truthy(get(harnessMetaOf(spec), 'enabled', null)) || get<Node[]>(spec, 'nodes', []).some((n) => wiring.HARNESS_NODE_TYPES.has(n.type))
const nodesOf = (spec: RawSpec) => get<Node[]>(spec, 'nodes', [])
const hasHarnessNodes = (spec: RawSpec): boolean => nodesOf(spec).some((n) => wiring.HARNESS_NODE_TYPES.has(n.type))
const hasControlState = (spec: RawSpec): boolean => wiring.hasControlState(nodesOf(spec))
/** An agent whose tool calls a person approves pauses too. */
const approvesTools = (n: Node): boolean => n.type === 'agent_role' && dictOrEmpty(get(n, 'config', null), 'config')['tool_approval'] === 'human'
const pauses = (spec: RawSpec): boolean => nodesOf(spec).some((n) => n.type === 'hitl_breakpoint' || approvesTools(n))
/** Whether the graph needs a checkpointer: asked for, or a pause that could not be resumed without one. */
const checkpointed = (spec: RawSpec): boolean => truthy(get(checkpointOf(spec), 'enabled', null)) || pauses(spec)
const pausesUnasked = (spec: RawSpec): boolean => pauses(spec) && !truthy(get(checkpointOf(spec), 'enabled', null))
const stateSchemaOf = (spec: RawSpec) => dictOrEmpty(get(spec, 'state_schema', null), 'spec.state_schema')

function header(spec: RawSpec): string {
  const name = str(get(spec, 'name', get(spec, 'id', 'unknown')))
  const fid = str(get(spec, 'id', 'unknown'))
  const nc = get<unknown[]>(spec, 'nodes', []).length
  const ec = get<unknown[]>(spec, 'edges', []).length
  return `"""
LangGraph code generated by buildaharness-adapter v${ADAPTER_VERSION}
Flow   : ${name}  (${fid})
Nodes  : ${nc}  |  Edges: ${ec}

Install:
  pip install langgraph${LG_MIN} langchain-openai${LCX_OPENAI_MIN} \\
              langchain-core langchain-community
Run:
  python -m <this_module>
"""
`
}

/** Marketplace tools with a real implementation: tool id → [import lines or null, the expression that builds it]. */
const BUILTIN_TOOLS = new Map<string, [string | null, string]>([
  ['web_search', ['from langchain_community.tools import DuckDuckGoSearchRun', 'DuckDuckGoSearchRun()']],
  ['slack_notifier', ['from langchain_community.tools.slack.base import SlackTool', 'SlackTool()']],
  ['github_issues', [`from langchain_community.agent_toolkits.github.toolkit import GitHubToolkit
from langchain_community.utilities.github import GitHubAPIWrapper`, 'GitHubToolkit.from_github_api_wrapper(GitHubAPIWrapper()).get_tools()[0]']],
  ['sql_query', [`from langchain_community.tools.sql_database.tool import QuerySQLDatabaseTool
from langchain_community.utilities import SQLDatabase`, "QuerySQLDatabaseTool(db=SQLDatabase.from_uri(os.environ['DATABASE_URL']))"]],
])

function imports(spec: RawSpec): string {
  const nodes = get<Node[]>(spec, 'nodes', [])
  const types = new Set(nodes.map((n) => n.type))
  const tools = toolsOf(spec)
  const lines = [
    pausesUnasked(spec) ? 'import json, operator, os, re, uuid' : 'import json, operator, os, re',
    'from typing import Any, TypedDict, Annotated',
    'from langchain_openai import ChatOpenAI',
    'from langchain_core.messages import HumanMessage, SystemMessage',
    'from langchain_core.tools import tool',
    'from langgraph.graph import StateGraph, START, END',
  ]
  if (pauses(spec)) lines.push('from langgraph.types import interrupt')
  if (failRoutes(nodes).size) lines.push('from langgraph.errors import GraphInterrupt')
  if (types.has('agent_role')) lines.push('from langgraph.prebuilt import create_react_agent')
  if (checkpointed(spec)) lines.push('from langgraph.checkpoint.memory import MemorySaver')
  if (hasQdrantStore(spec)) {
    lines.push('from qdrant_client import QdrantClient')
    lines.push('from langchain_openai import OpenAIEmbeddings')
  }
  for (const tid of Object.keys(tools)) {
    const line = BUILTIN_TOOLS.get(tid)?.[0]
    if (line) lines.push(line)
  }
  lines.push('')
  return lines.join('\n')
}

const helpers = (spec: RawSpec): string =>
  HELPERS + (hasQdrantStore(spec) ? QDRANT_HELPER : '') + (hasOutputMap(spec) ? OUTPUT_FIELD_HELPER : '')

const TYPE_MAP = new Map<unknown, string>([
  ['string', 'str'],
  ['number', 'float'],
  ['integer', 'int'],
  ['boolean', 'bool'],
  ['object', 'dict'],
  ['array', 'list'],
])

const NOT_STATE_NODES = new Set(['input', 'output', 'annotation', 'condition', 'parallel_fork'])

const HARNESS_KEY_TYPES: Record<wiring.KeyUse, string> = {
  read: 'object',
  // nodes of parallel branches may write it in the same step; unset it reads None (type(None)() is None)
  written: 'Annotated[type(None), lambda a, b: b]',
  appended: 'Annotated[list, operator.add]',
}

/** The annotation of a JSON Schema type list such as ["string", "null"]; Any when a member says nothing more. */
function unionType(types: unknown[]): string {
  const members = new Set(types.filter((t) => t !== 'null').map((t) => TYPE_MAP.get(hashable(t, 'a state_schema type'))))
  if (!members.size || members.has(undefined)) return 'Any'
  if (types.includes('null')) members.add('None')
  return [...members].join(' | ')
}

function stateTypedDict(spec: RawSpec, warnings: string[]): string {
  const properties = get<unknown>(stateSchemaOf(spec), 'properties', null)
  const fields: [name: string, type: string, comment: string][] = []
  const declared = new Set<unknown>()
  if (truthy(properties)) {
    for (const [field, definition] of Object.entries(dict(properties, 'state_schema.properties'))) {
      declared.add(field)
      const pdef = dict(definition, 'a state_schema property')
      const reducer = get<unknown>(pdef, 'reducer', 'replace')
      const rawType = get<unknown>(pdef, 'type', 'string')
      const desc = get<unknown>(pdef, 'description', '')
      const comment = truthy(desc) ? `  # ${str(desc)}` : ''
      const mapped = () => (Array.isArray(rawType) ? unionType(rawType) : (TYPE_MAP.get(hashable(rawType, 'a state_schema type')) ?? 'Any'))
      let pyType: string
      if (reducer === 'append') pyType = 'Annotated[list, operator.add]'
      else if (reducer === 'merge') pyType = 'dict'
      else if (reducer === 'last_wins') {
        const base = mapped()
        pyType = `Annotated[${base}, lambda a, b: b]`
      } else pyType = mapped()
      fields.push([field, pyType, comment])
    }
  }

  // output keys the schema does not declare: LangGraph drops updates to keys missing from the TypedDict
  const extra = new Map<unknown, string>()
  const isNew = (key: unknown) => truthy(key) && !declared.has(hashable(key, 'an output key')) && !extra.has(key)
  for (const node of get<Node[]>(spec, 'nodes', [])) {
    if (NOT_STATE_NODES.has(node.type)) continue
    const outKey = get<unknown>(node, 'output_key', null)
    if (isNew(outKey)) extra.set(outKey, `  # intermediate output from '${str(node.id)}'`)
    const outField = get<unknown>(dictOrEmpty(get(node, 'config', null), 'config'), 'output_field', null)
    if (isNew(outField)) extra.set(outField, `  # agent_role output from '${str(node.id)}'`)
    if (node.type === 'tool_invoke' || node.type === 'subgraph') {
      for (const [key] of outputEntries(get(node, 'output_map', null))) {
        if (isNew(key)) extra.set(key, `  # output_map of '${str(node.id)}'`)
      }
    }
  }
  for (const [id, { key }] of failRoutes(get<Node[]>(spec, 'nodes', []))) {
    if (isNew(key)) extra.set(key, `  # error of '${str(id)}', for its fail_branch`)
  }
  for (const [key, comment] of extra) fields.push([str(key), 'object', comment])

  // what the harness nodes read and write; LangGraph would drop it otherwise
  const nodeIds = new Set<unknown>(get<Node[]>(spec, 'nodes', []).map((n) => n.id))
  const harnessKeys = new Set<unknown>()
  for (const node of get<Node[]>(spec, 'nodes', [])) {
    if (!wiring.HARNESS_NODE_TYPES.has(node.type)) continue
    for (const [key, use] of wiring.harnessStateKeys(node, harnessInputKeyOf(spec))) {
      if (!isNew(key) || harnessKeys.has(key)) continue
      harnessKeys.add(key)
      if (nodeIds.has(key)) {
        // LangGraph refuses a state key with a node's name
        warnings.push(`state key '${str(key)}' of harness node '${str(node.id)}' is also a node id — it is not part of the state`)
        continue
      }
      fields.push([str(key), HARNESS_KEY_TYPES[use], `  # of harness node '${str(node.id)}'`])
    }
  }

  // a plain string: which HarnessRunState is this run's
  if (hasHarnessNodes(spec)) fields.push(['_harness_run', 'Annotated[str, lambda a, b: b]', '  # id of the run\'s harness state'])

  const lines = ['# ─── State ───────────────────────────────────────────────────────────────────', '']
  if (fields.every(([name]) => isName(name))) {
    lines.push('class FlowState(TypedDict, total=False):')
    if (!truthy(properties)) lines.push('    pass')
    for (const [name, type, comment] of fields) lines.push(`    ${name}: ${type}${comment}`)
  } else {
    // a name such as my-field or class cannot be written as a class attribute
    lines.push('FlowState = TypedDict(', "    'FlowState',", '    {')
    for (const [name, type, comment] of fields) lines.push(`        ${repr(name)}: ${type},${comment}`)
    lines.push('    },', '    total=False,', ')')
  }
  lines.push('')
  return lines.join('\n')
}

function memoryStores(spec: RawSpec): string {
  const stores = storesOf(spec)
  if (!truthy(stores)) return ''
  const lines = [
    '# ─── Memory stores ───────────────────────────────────────────────────────────',
    '# _STORES dict is initialised above in helpers.',
    '# Replace _store_get/_store_set with your real backend (Qdrant, Redis, etc.).',
    '',
  ]
  for (const [sid, definition] of Object.entries(stores)) {
    const sdef = dict(definition, 'a memory store')
    const stype = get<unknown>(sdef, 'type', 'key_value')
    const backend = get<unknown>(sdef, 'backend', 'memory')
    const conn = get<unknown>(sdef, 'connection_env', '')
    const desc = get<unknown>(sdef, 'description', '')
    lines.push(
      `# store '${str(sid)}': type=${str(stype)}, backend=${str(backend)}` +
        (truthy(conn) ? `, conn_env=${str(conn)}` : '') +
        (truthy(desc) ? `  # ${str(desc)}` : ''),
    )
  }
  lines.push('')
  return lines.join('\n')
}

// parameter names LangChain or the stub's own body give another meaning
const RESERVED_PARAMS = new Set(['self', 'cls', 'config', 'run_manager', 'callbacks', 'args', 'kwargs', 'json', 'schema'])

interface StubSignature {
  decorator: string
  params: string
  /** The arguments as entries of a dict literal. */
  passed: string
}

/** The parameters of a tool stub, from the tool's input_schema; without one it takes `query`. */
function stubSignature(tool: Record<string, any>): StubSignature {
  const schema = get<unknown>(tool, 'input_schema', null)
  const properties = isObject(schema) ? get<unknown>(schema, 'properties', null) : null
  if (!isObject(schema) || !isObject(properties)) return { decorator: '@tool', params: 'query: str', passed: "'query': query" }
  const names = Object.keys(properties)
  if (!names.every((n) => isName(n) && /^[A-Za-z]\w*$/.test(n) && !RESERVED_PARAMS.has(n))) {
    // such a name cannot be a Python parameter: LangChain takes the schema itself
    return { decorator: `@tool(args_schema=${repr(schema)})`, params: '**kwargs', passed: '**kwargs' }
  }
  const required = new Set(iterate(orList(get(schema, 'required', null)), 'input_schema.required'))
  const param = (name: string) => {
    const property = dictOrEmpty(properties[name], 'an input_schema property')
    const given = get<unknown>(property, 'type', null)
    const rawType = Array.isArray(given) ? given.find((t) => t !== 'null') : given
    const type = (typeof rawType === 'string' ? TYPE_MAP.get(rawType) : undefined) ?? 'Any'
    if (required.has(name)) return `${name}: ${type}`
    if (has(property, 'default')) return `${name}: ${type} = ${repr(property['default'])}`
    return type === 'Any' ? `${name}: Any = None` : `${name}: ${type} | None = None`
  }
  // Python wants the parameters without a default first
  const ordered = [...names.filter((n) => required.has(n)), ...names.filter((n) => !required.has(n))]
  return { decorator: '@tool', params: ordered.map(param).join(', '), passed: names.map((n) => `${repr(n)}: ${n}`).join(', ') }
}

function toolStubs(spec: RawSpec): string {
  const tools = toolsOf(spec)
  if (!truthy(tools)) return ''
  const lines = ['# ─── Tools ───────────────────────────────────────────────────────────────────', '']
  for (const [tid, definition] of Object.entries(tools)) {
    const tdef = dict(definition, 'a tool')
    const vid = safeId(tid)
    const desc = get<unknown>(tdef, 'description', tid)
    const ref = get<unknown>(tdef, 'tool_ref', tid)
    const source = get<unknown>(tdef, 'source', 'npm')
    const impl = BUILTIN_TOOLS.get(tid)
    const { decorator, params, passed } = stubSignature(tdef)
    if (impl) {
      const expr = impl[1]
      lines.push(`# tool_ref: ${str(ref)}  source: ${str(source)}`, `${vid} = ${str(expr)}`, '')
    } else if (source === 'local' && contains(ref, ':', 'tool_ref')) {
      // a local tool: import module:function when the code runs, so the agent gets the real signature
      const path = text(ref, 'tool_ref')
      const at = path.lastIndexOf(':')
      const modName = path.slice(0, at)
      const fnName = path.slice(at + 1)
      lines.push(
        `# tool_ref: ${str(ref)}  source: ${str(source)}`,
        'try:',
        `    import importlib as _im_${vid}`,
        `    from langchain_core.tools import StructuredTool as _ST_${vid}`,
        `    _raw_${vid} = getattr(_im_${vid}.import_module(${repr(modName)}), ${repr(fnName)})`,
        `    ${vid} = _ST_${vid}.from_function(_raw_${vid}, name=${repr(tid)}, description=${pyStr(desc)})`,
        'except (ImportError, AttributeError):',
        '    # fallback stub when local module is unavailable',
        `    ${decorator}`,
        `    def ${vid}(${params}) -> str:`,
        `        ${pyStr(desc)}`,
        `        return json.dumps({'error': 'Local tool ${str(tid)} not available'${passed ? `, ${passed}` : ''}})`,
        '',
      )
    } else {
      lines.push(
        `# tool_ref: ${str(ref)}  source: ${str(source)}`,
        '# Stub — replace raise with real logic.',
        decorator,
        `def ${vid}(${params}) -> str:`,
        `    ${pyStr(desc)}`,
        `    raise NotImplementedError(${repr(`Implement ${str(tid)}`)})`,
        '',
      )
    }
  }
  return lines.join('\n')
}

/** A node function around a body written without indentation. */
function nodeFunction(label: unknown, vid: string, body: string): string {
  const indented = splitLines(rstrip(body))
    .map((line) => (ALL_SPACE.test(line) ? '' : `    ${line}`))
    .join('\n')
  return `# ${str(label)}\ndef node_${vid}(state: FlowState) -> dict:\n${indented}\n`
}

// ─── Harness nodes ───────────────────────────────────────────────────────────

function verificationGate(node: Node): string {
  const config = dictOrEmpty(get(node, 'harness_config', null), 'harness_config')
  // harness.verificationGate expects a list; the Python iterates whatever it is given
  const layers = get<unknown>(config, 'enabled_layers', null)
  if (!truthy(layers)) return wiring.verificationGate(node)
  const list = iterate(layers, 'enabled_layers').map((l) => hashable(l, 'an enabled layer'))
  return wiring.verificationGate({ ...node, harness_config: { ...config, enabled_layers: list } })
}

type HarnessCompiler = (node: Node, model: any) => string

const HARNESS_COMPILERS = new Map<string, HarnessCompiler>([
  ['gather_evidence', (n) => harness.gatherEvidence(n, 'evidence_store')],
  ['apply_tool_reliability', (n) => harness.applyToolReliability(n, 'evidence_store', 'diagnostics')],
  ['update_world_model', (n, model) => harness.updateWorldModel(n, 'world_model', 'evidence_store', model)],
  ['world_model', (n) => harness.worldModelNode(n, 'world_model')],
  ['hypothesis_set', (n) => harness.hypothesisSet(n, 'world_model', 'evidence_store', 'hypothesis_set')],
  ['control_state', (n) => harness.controlState(n, 'diagnostics', 'world_model')],
  ['task_graph_node', (n) => harness.taskGraph(n, 'task_graph')],
  ['verification_gate', verificationGate],
  ['recovery_node', (n) => harness.recovery(n, 'strategy_state')],
  ['evidence_store_node', (n) => harness.evidenceStore(n, 'evidence_store', 'tool_manifest')],
  ['experience_store_node', (n) => harness.experienceStore(n, '_harness_state.experience_store', 'strategy_state')],
  ['reviewer_pass', wiring.reviewerPass],
  ['process_concept', (n) => harness.processConcept(n, '_harness_state')],
])

// ─── Node functions ──────────────────────────────────────────────────────────

interface Context {
  spec: RawSpec
  failRoutes: Map<unknown, FailRoute>
  contexts: Map<unknown, any[]>
  outputKeys: Map<unknown, unknown>
  warnings: string[]
}

/** The function for one node; null for nodes that need none (condition nodes get a router instead). */
function nodeCode(node: Node, { spec, failRoutes, contexts, outputKeys, warnings }: Context): string | null {
  const ntype: string = node.type
  const nid: string = node.id
  const vid = safeId(nid)
  const label = get<unknown>(node, 'label', nid)

  const modelDefault = get<unknown>(dictOrEmpty(get(spec, 'model_defaults', null), 'spec.model_defaults'), 'model', 'gpt-4o-mini')
  const agentsById = new Map<unknown, unknown>(
    iterate(orList(get(spec, 'agents', null)), 'spec.agents').map((a) => {
      const agent = dict(a, 'an agent')
      if (!has(agent, 'id')) throw new SpecError('every agent needs an id')
      return [hashable(agent['id'], 'an agent id'), agent]
    }),
  )
  const agentOf = (ref: unknown) => dictOrEmpty(agentsById.get(hashable(ref, 'an agent reference')), 'an agent')
  const tools = toolsOf(spec)

  // context_from: comment lines at the head of the body
  const ctxSources = contexts.get(nid) ?? []
  const ctxLines: string[] = []
  if (ctxSources.length) {
    ctxLines.push(`# context_from: ${str(ctxSources)}  (ADR-001 — shared LG state)`)
    for (const src of ctxSources) {
      const srcKey = outputKeys.get(hashable(src, 'a context_from source'))
      if (truthy(srcKey)) ctxLines.push(`#   → state[${repr(srcKey)}]  (output_key of '${str(src)}')`)
      else {
        ctxLines.push(`#   → '${str(src)}' has no output_key — nothing explicit to inject`)
        warnings.push(
          `context_from on edge to '${nid}': source '${str(src)}' has no output_key — nothing to inject (ADR-001)`,
        )
      }
    }
  }
  // the gate goes first: before a pause for approval, and outside a retry that would swallow it
  const gate = hasControlState(spec) && wiring.acts(node) ? `_check_action(state, ${repr(nid)})\n` : ''
  const ctx = (ctxLines.length ? `${ctxLines.join('\n')}\n` : '') + gate
  // the state as data, without the harness run's id
  const hidden = hasHarnessNodes(spec)
  const visible = (mapping: string) => (hidden ? `{k: v for k, v in ${mapping}.items() if k != '_harness_run'}` : mapping)
  const unroutable = (type: string, target: unknown) => {
    if (!failRoutes.has(nid)) warnings.push(`${type} '${str(nid)}': fail_branch.target='${str(target)}' is not part of the graph — the error is raised`)
  }

  const compiler = HARNESS_COMPILERS.get(ntype)
  if (compiler) {
    dictOrEmpty(get(node, 'harness_config', null), 'harness_config')
    if (svc.serviceMode()) {
      compiler(node, modelDefault) // the node's settings are checked as in local mode; the text is not used
      const body = svc.serviceBody(node, { run: RUN_OF_STATE, inputKey: harnessInputKeyOf(spec), appends: true, model: modelDefault, checkpointed: checkpointed(spec) })
      return nodeFunction(label, vid, `${ctx}${body}`)
    }
    const body = wiring.harnessBody(node, { core: compiler(node, modelDefault), inputKey: harnessInputKeyOf(spec), appends: true, repr })
    return nodeFunction(label, vid, `${ctx}_harness_state = harness_state(state.get('_harness_run', ''))\n${body}`)
  }

  if (ntype === 'input' || ntype === 'output' || ntype === 'annotation' || ntype === 'condition') return null

  if (ntype === 'parallel_fork') {
    const body = `${ctx}return {}  # passthrough — fan-out via add_edge`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'llm_call') {
    const sysP = get<unknown>(node, 'system_prompt', 'You are a helpful assistant.')
    const promptTmpl = get<unknown>(node, 'prompt_template', '{{$.state.input}}')
    const outKey = get<unknown>(node, 'output_key', null)
    const model = get<unknown>(node, 'model', modelDefault)
    const params = dictOrEmpty(get(node, 'model_params', null), 'model_params')
    const temp = get<unknown>(params, 'temperature', 0.7)
    const maxTok = get<unknown>(params, 'max_tokens', 1024)
    const struct = get<unknown>(node, 'structured_output', null)
    const failBranch = dictOrEmpty(get(node, 'fail_branch', null), 'fail_branch')
    const fbTarget = get<unknown>(failBranch, 'target', '')
    const fbRetry = get<unknown>(dictOrEmpty(get(failBranch, 'retry', null), 'fail_branch.retry'), 'max_attempts', 3)

    if (!truthy(outKey) && !truthy(struct)) {
      warnings.push(
        `llm_call '${nid}' has no output_key and no structured_output — result will be discarded (ADR-001)`,
      )
    }

    let ret: string
    // with structured_output the model returns JSON; a field named like output_key is taken out of it
    if (truthy(outKey) && truthy(struct)) ret = `try:
    _resp_val = (
        json.loads(_strip_code_fence(response.content))
        if isinstance(response.content, str)
        else response.content
    )
    if isinstance(_resp_val, dict) and ${repr(outKey)} in _resp_val:
        _resp_val = _resp_val[${repr(outKey)}]
except Exception:
    _resp_val = None
return {${repr(outKey)}: _resp_val}`
    else if (truthy(outKey)) ret = `return {${repr(outKey)}: response.content}`
    else if (truthy(struct)) ret = `try:
    _spread = (
        json.loads(_strip_code_fence(response.content))
        if isinstance(response.content, str)
        else response.content
    )
    _spread = _spread if isinstance(_spread, dict) else {}
except Exception:
    _spread = {}
return _spread`
    else ret = 'return {}'

    const coreLines = [
      `llm = _make_llm(${repr(model)}, temperature=${str(temp)}, max_tokens=${str(maxTok)})`,
      'messages = [',
      `    SystemMessage(content=${pyStr(sysP)}),`,
      `    HumanMessage(content=_render(${pyStr(promptTmpl)}, state)),`,
      ']',
      `response = _invoke_with_trace(${repr(nid)}, ${repr(model)}, llm, messages)`,
      ret,
    ]
    const core = coreLines.join('\n')

    let body: string
    if (truthy(fbTarget)) {
      warnings.push(`llm_call '${nid}': fail_branch.target='${str(fbTarget)}' → retry wrapper emitted`)
      unroutable('llm_call', fbTarget)
      body = `${ctx}${retried(core, fbRetry, fbTarget, failRoutes.get(nid))}`
    } else body = `${ctx}${core}`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'tool_invoke') {
    const toolId = hashable(get<unknown>(node, 'tool_id', ''), 'tool_id')
    const toolVar = has(tools, toolId) ? safeId(toolId) : '_missing_tool'
    const inputMap = get<unknown>(node, 'input_map', null)
    const outputMap = get<unknown>(node, 'output_map', null)
    const failBranch = dictOrEmpty(get(node, 'fail_branch', null), 'fail_branch')
    const fbTarget = get<unknown>(failBranch, 'target', '')
    const fbRetry = get<unknown>(dictOrEmpty(get(failBranch, 'retry', null), 'fail_branch.retry'), 'max_attempts', 3)

    // without an input_map: the state as `query`, or the state fields a tool without `query` names as its parameters
    const schema = has(tools, toolId) ? get<unknown>(dict(tools[toolId as string], 'a tool'), 'input_schema', null) : null
    const properties = isObject(schema) ? get<unknown>(schema, 'properties', null) : null
    const names = isObject(properties) && !has(properties, 'query') ? Object.keys(properties) : null
    const defaultIn = names ? `{k: state[k] for k in ${repr(names)} if k in state}` : `{'query': str(${visible('state')})}`
    const inExpr = truthy(inputMap) ? inputExpression(inputMap) : defaultIn
    const outExpr = truthy(outputMap)
      ? `{${outputEntries(outputMap).map(([key, field]) => `${repr(key)}: _output_field(result, ${repr(field)})`).join(', ')}}`
      : "{'result': result}"

    let body: string
    if (truthy(fbTarget)) {
      warnings.push(`tool_invoke '${nid}': fail_branch → '${str(fbTarget)}', retry wrapper emitted`)
      unroutable('tool_invoke', fbTarget)
      const core = `result = ${toolVar}.invoke(${inExpr})\nreturn ${outExpr}`
      body = `${ctx}${retried(core, fbRetry, fbTarget, failRoutes.get(nid))}`
    } else body = `${ctx}result = ${toolVar}.invoke(${inExpr})
return ${outExpr}
`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'registered_node') {
    const lines = pythonNodeStep(node as Record<string, any>, (path) => `_resolve(state, ${repr(path)})`, (updates) => `return ${updates}`)
    return nodeFunction(label, vid, `${ctx}${lines.join('\n')}\n`)
  }

  if (ntype === 'map_nodes') {
    const lines = pythonMapStep(node as Record<string, any>, {
      resolve: (path) => `_resolve(state, ${repr(path)})`,
      result: (updates) => `return ${updates}`,
      ask: ({ system, user, maxTokens, temperature }) => [
        `_llm = _make_llm(${repr(modelDefault)}, temperature=${temperature}, max_tokens=${maxTokens})`,
        `_response = _invoke_with_trace(${repr(nid)}, ${repr(modelDefault)}, _llm, [SystemMessage(content=${pyStr(system)}), HumanMessage(content=${user})])`,
        '_text = _response.content if isinstance(_response.content, str) else str(_response.content)',
      ],
    })
    return nodeFunction(label, vid, `${ctx}${lines.join('\n')}\n`)
  }

  if (ntype === 'transform') {
    const mode = get<unknown>(node, 'mode', 'mapping')
    const fnRef = get<unknown>(node, 'fn_ref', '')
    const mapping = get<unknown>(node, 'mapping', null)

    let body: string
    if (mode === 'fn_ref' && truthy(fnRef)) {
      const [modName, fnName] = reference(fnRef, 'transform')
      body = `${ctx}# fn_ref: ${str(fnRef)}
import importlib
_mod  = importlib.import_module(${repr(modName)})
return _mod.__dict__[${repr(fnName)}](dict(state))
`
    } else if (truthy(mapping)) {
      const mapLines = [`${ctx}out: dict = {}`]
      for (const entry of iterate(mapping, 'mapping')) {
        const m = dict(entry, 'a mapping entry')
        const frm = get<unknown>(m, 'from', '')
        const to = get<unknown>(m, 'to', '')
        let toK = to
        if (contains(to, '.', 'mapping.to')) {
          const parts = text(to, 'mapping.to').split('.')
          toK = parts[parts.length - 1]
        }
        mapLines.push(`out[${repr(toK)}] = _resolve(state, ${repr(frm)})`)
      }
      mapLines.push('return out')
      body = mapLines.join('\n')
    } else body = `${ctx}return {}  # no mapping defined`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'hitl_breakpoint') {
    const prompt = get<unknown>(node, 'prompt', 'Please review and provide input.')
    const given = get<unknown>(node, 'output_key', null)
    const outKey = truthy(given) ? given : `${safeId(nid)}_resume`
    const resumeSch = dictOrEmpty(get(node, 'resume_schema', null), 'resume_schema')
    const timeoutS = get<unknown>(node, 'timeout_seconds', 86400)
    const onTimeout = get<unknown>(node, 'on_timeout', 'raise')
    const fields = iterate(orList(get(resumeSch, 'properties', null)), 'resume_schema.properties').map(repr).join(', ')
    const body = `${ctx}# interrupt(): suspends execution; resumed via graph.update_state()
# timeout_seconds=${str(timeoutS)}, on_timeout=${repr(onTimeout)}
resume_payload = interrupt({
    'prompt': _render(${pyStr(prompt)}, state),
    'resume_schema_fields': [${fields}],
})
return {${repr(outKey)}: resume_payload}
`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'memory_read') {
    const storeId = get<unknown>(node, 'store_id', '')
    const mode = get<unknown>(node, 'retrieval_mode', 'key_value')
    const keyExpr = get<unknown>(node, 'key_expr', '')
    const qExpr = get<unknown>(node, 'query_expr', '')
    const topK = get<unknown>(node, 'top_k', 5)
    const minSc = get<unknown>(node, 'min_score', null)
    const outKey = get<unknown>(node, 'output_key', 'retrieved')

    let body: string
    if (mode === 'semantic') {
      const stores = storesOf(spec)
      hashable(storeId, 'store_id')
      const storeDef = dict(has(stores, storeId) ? stores[storeId as string] : {}, 'a memory store')
      const backend = get<unknown>(storeDef, 'backend', '')
      const embModel = get<unknown>(storeDef, 'embedding_model', 'nomic-embed-text')
      const minScVal = truthy(minSc) ? pyFloat(Number(minSc)) : '0.0'
      if (backend === 'qdrant') body = `${ctx}# memory_read: semantic retrieval from Qdrant store ${repr(storeId)}
query = _resolve(state, ${repr(qExpr)})
results = _qdrant_search(
    query=str(query),
    collection=${repr(storeId)},
    embedding_model=${repr(embModel)},
    top_k=${str(topK)},
    min_score=${minScVal},
)
return {${repr(outKey)}: results}
`
      else {
        const minScComment = truthy(minSc) ? `# filter: min_score=${str(minSc)}
` : ''
        body = `${ctx}# memory_read: semantic retrieval from store ${repr(storeId)}
query = _resolve(state, ${repr(qExpr)})
# TODO: replace _store_get with your vector store:
#   results = your_vector_store.similarity_search(query, k=${str(topK)})
${minScComment}results = _store_get(${repr(storeId)}, str(query))
return {${repr(outKey)}: results}
`
      }
    } else {
      // key_expr first; some specs give only query_expr
      const kvExpr = truthy(keyExpr) ? keyExpr : qExpr
      body = `${ctx}# memory_read: key-value retrieval from store ${repr(storeId)}
key   = _resolve(state, ${repr(kvExpr)})
value = _store_get(${repr(storeId)}, key)
return {${repr(outKey)}: value}
`
    }
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'memory_write') {
    const storeId = get<unknown>(node, 'store_id', '')
    const keyExpr = get<unknown>(node, 'key_expr', '')
    const valExpr = get<unknown>(node, 'value_expr', '')
    const writeMode = get<unknown>(node, 'write_mode', 'upsert')
    const tier = get<unknown>(node, 'tier', 'short')
    const overwrite = writeMode === 'upsert' || writeMode === 'overwrite'
    const body = `${ctx}# memory_write: store=${repr(storeId)}, tier=${repr(tier)} (ADR-001 RFC-2)
key   = _resolve(state, ${repr(keyExpr)})
value = _resolve(state, ${repr(valExpr)})
_store_set(${repr(storeId)}, key, value, overwrite=${str(overwrite)})
return {}
`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'parallel_join') {
    const waitFor = get<unknown>(node, 'wait_for', 'all')
    const reducer = get<unknown>(node, 'join_reducer', 'merge')
    const outKey = get<unknown>(node, 'output_key', null)
    const joinFnRef = get<unknown>(node, 'join_fn_ref', '')
    const useFnRef = reducer === 'fn_ref' && truthy(joinFnRef)

    let mExpr: string
    if (useFnRef) {
      // dict(state), so the join function can pick keys by name
      const [modName, fnName] = reference(joinFnRef, 'join')
      mExpr = `importlib.import_module(${repr(modName)}).__dict__[${repr(fnName)}](dict(state))`
    } else if (reducer === 'append') mExpr = `[v for v in ${visible('state')}.values() if v is not None]`
    else mExpr = hidden ? visible('state') : '{k: v for k, v in state.items()}'

    const ret = truthy(outKey) ? `return {${repr(outKey)}: merged}` : 'return merged if isinstance(merged, dict) else {}'
    const body =
      `${ctx}# parallel_join: wait_for=${repr(waitFor)}, reducer=${repr(reducer)}
# LangGraph already merges parallel branch state; apply extra logic here.
` +
      (useFnRef ? 'import importlib\n' : '') +
      `merged = ${mExpr}
${ret}
`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'agent_role') {
    const cfg = dictOrEmpty(get(node, 'config', null), 'config')
    const agentRef = get<unknown>(cfg, 'agent_ref', '')
    const taskDesc = get<unknown>(cfg, 'task_description', 'Complete the task.')
    const expected = get<unknown>(cfg, 'expected_output', '')
    const outField = get<unknown>(cfg, 'output_field', `${safeId(nid)}_result`)
    const memAcc = get<unknown>(cfg, 'memory_access', 'isolated')
    const toolAppr = get<unknown>(cfg, 'tool_approval', 'auto')

    const agentDef = agentOf(agentRef)
    const model = get<unknown>(agentDef, 'model', modelDefault)
    const role = get<unknown>(agentDef, 'role', truthy(agentRef) ? agentRef : 'specialist')
    const goal = get<unknown>(agentDef, 'goal', '')
    const agentTools = iterate(orList(get(agentDef, 'tools', null)), 'agent.tools')
      .filter((t) => has(tools, hashable(t, 'an agent tool')))
      .map(safeId)
    const toolsArg = agentTools.length ? `[${agentTools.join(', ')}]` : '[]'
    const maxIter = get<unknown>(agentDef, 'max_iter', 3)
    if (typeof maxIter !== 'number' && typeof maxIter !== 'boolean') throw new SpecError('agent.max_iter must be a number')
    const limit = Number(maxIter) * 2 + 1
    const recursionLimitVal = Number.isInteger(Number(maxIter)) ? String(limit) : pyFloat(limit)

    warnings.push(
      `agent_role '${nid}': expanded to ReAct sub-graph via create_react_agent (LangGraph has no native Agent primitive — ADR-001 Q10)`,
    )

    let hitlLines = ''
    if (toolAppr === 'human') hitlLines = `# tool_approval=human — pause for approval before tool calls (ADR-001 Q29)
_approval = interrupt({'prompt': 'Approve tool calls for ${str(agentRef)}?', 'agent': ${repr(agentRef)}})
if not _approval.get('approved', True):
    return {${repr(outField)}: 'Tool call rejected by human reviewer.'}
`

    const systemMsg = strip(`You are ${str(role)}. ${str(goal)}`)

    // context from the context_from sources, read from the shared state
    let ctxInject = ''
    let systemExpr: string
    if (ctxSources.length) {
      ctxInject = '_ctx_parts = []\n'
      for (const src of ctxSources) {
        const srcKey = outputKeys.get(src)
        if (truthy(srcKey)) {
          const prefix = `${text(srcKey, 'an output key')}: `
          ctxInject += `if state.get(${repr(srcKey)}): _ctx_parts.append(${repr(prefix)} + str(state[${repr(srcKey)}]))
`
        }
      }
      ctxInject += `_ctx_str = ('\\n\\nContext from prior steps:\\n' + '\\n\\n'.join(_ctx_parts)) if _ctx_parts else ''
`
      systemExpr = `${pyStr(systemMsg)} + _ctx_str`
    } else systemExpr = pyStr(systemMsg)

    const body = `${ctx}${hitlLines}# agent_role → agent_ref=${repr(agentRef)}, memory_access=${repr(memAcc)}
# Expands to ReAct sub-graph in LangGraph (ADR-001 Q10)
_llm   = _make_llm(${repr(model)})
_agent = create_react_agent(_llm, ${toolsArg})
_task  = _render(${pyStr(taskDesc)}, state)
${ctxInject}# _invoke_agent_with_trace wraps the full ReAct loop in a Langfuse generation span.
_out   = _invoke_agent_with_trace(${repr(nid)}, ${repr(model)}, _agent, [SystemMessage(content=${systemExpr}), HumanMessage(content=_task)], recursion_limit=${recursionLimitVal})
# expected_output: ${repr(expected)}
# Extract final response: search backwards for last AIMessage with real text.
# Some models (e.g. qwen3/Ollama) may embed tool calls as inline JSON in content
# rather than using structured tool_calls, leaving no subsequent text message.
_final = ''
for _msg in reversed(list(_out.get('messages') or [])):
    if getattr(_msg, 'type', '') != 'ai': continue  # only AI messages
    _mc = re.sub(r'<think>.*?</think>', '', str(getattr(_msg, 'content', '') or ''), flags=re.DOTALL).strip()
    if not _mc or len(_mc) < 20: continue
    # Skip JSON-looking content: covers structured tool calls, malformed inline calls,
    # and tool-result echoes — qwen3/Ollama may produce any of these variants.
    if _mc.startswith('{') or _mc.startswith('['): continue
    _final = _mc; break
if not _final:
    # Fallback: model produced no usable prose via ReAct — invoke LLM directly.
    # Strip everything from 'Before drafting:' to end so the model writes prose immediately.
    _fb_task = re.sub(r'Before drafting:.*', '', _task, flags=re.DOTALL).strip()
    _fb_task = re.sub(r'call the \\w+ tool[^.]*\\.\\s*', '', _fb_task, flags=re.DOTALL)
    _fb = _invoke_with_trace(${repr(nid)}, ${repr(model)}, _llm, [SystemMessage(content=${systemExpr}), HumanMessage(content=_fb_task)])
    _raw = str(_fb.content or '')
    # Strip qwen3 EOS artefacts: </think>, <|endoftext|>, hallucinated role turns
    _raw = re.sub(r'<think>.*?</think>', '', _raw, flags=re.DOTALL)
    _raw = re.sub(r'<\\|endoftext\\|>.*', '', _raw, flags=re.DOTALL)
    _raw = re.sub(r'\\n(Human|User|Assistant):.*', '', _raw, flags=re.DOTALL)
    _final = _raw.strip()
return {${repr(outField)}: _final}
`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'agent_debate') {
    const cfg = dictOrEmpty(get(node, 'config', null), 'config')
    const aRefs = orList(get(cfg, 'agents', null))
    const maxRounds = get<unknown>(cfg, 'max_rounds', 10)
    const termCond = get<unknown>(dictOrEmpty(get(cfg, 'termination_condition', null), 'termination_condition'), 'expr', '')
    const outField = get<unknown>(cfg, 'output_field', 'debate_transcript')
    const initMsg = get<unknown>(cfg, 'initial_message', '{{$.state.input}}')

    const refs = iterate(aRefs, 'config.agents')
    const initLines = refs
      .map((ref) => {
        const model = get<unknown>(agentOf(ref), 'model', modelDefault)
        return `_models[${repr(ref)}] = _make_llm(${repr(model)})`
      })
      .join('\n')
    const rolesMap = new Map<unknown, unknown>(refs.map((ref) => [ref, get<unknown>(agentOf(ref), 'role', ref)]))

    let termSnippet: string = 'pass  # no termination — runs max_rounds'
    if (truthy(termCond)) {
      let wanted = 'DONE'
      if (contains(termCond, ' contains ', 'termination_condition.expr')) {
        wanted = terminationKeyword(text(termCond, 'termination_condition.expr'))
      }
      termSnippet = `if ${repr(wanted)} in _last:
            break`
    }

    warnings.push(
      `agent_debate '${nid}': synthesised as turn loop (MS Agent Framework AgentGroupChat is the native equivalent)`,
    )

    const body = `${ctx}# agent_debate: ${str(maxRounds)} rounds, agents=${str(aRefs)}
_models: dict = {}
${initLines}
_roles  = ${repr(rolesMap)}
_log:  list[str] = []
_last = _render(${pyStr(initMsg)}, state)
for _round in range(${str(maxRounds)}):
    for _ref in ${repr(aRefs)}:
        _llm = _models.get(_ref)
        if not _llm:
            continue
        _role = _roles.get(_ref, _ref)
        _resp = _llm.invoke([HumanMessage(content=f'You are {_role}. {_last}')])
        _last = _resp.content
        _log.append(f'[{_role}]: {_last}')
        ${termSnippet}
return {${repr(outField)}: chr(10).join(_log)}
`
    return nodeFunction(label, vid, body)
  }

  if (ntype === 'subgraph') {
    const flowRef = get<unknown>(node, 'flow_ref', '')
    const givenInput = get<unknown>(node, 'input_map', null)
    const inputMap = truthy(givenInput) ? givenInput : {}
    const outputs = outputEntries(get(node, 'output_map', null))
    const subVar = `${safeId(flowRef)}_compiled`
    warnings.push(
      `subgraph '${nid}': compile flow_ref=${repr(flowRef)} separately and inject as globals()[${repr(subVar)}] to wire this subgraph`,
    )
    const inRepr = repr(inputMap)

    const compiledLines: string[] = []
    const stubLines: string[] = []
    for (const [key, field] of outputs) {
      compiledLines.push(`    ${repr(key)}: ${field ? `_resolve(_sub_out, ${repr(field)})` : '_sub_out'}`)
      // the stub reads the child's field from this state, then the key itself, then response_draft
      stubLines.push(
        `    ${repr(key)}: (state.get(${repr(field)}) or state.get(${repr(key)}) or state.get('response_draft', ''))`,
      )
    }

    // a subflow with a harness has its own run id, which must not replace this flow's
    const compiledRet = compiledLines.length ? `{\n${compiledLines.join(',\n')}\n}` : visible('_sub_out')
    const stubRet = stubLines.length ? `{\n${stubLines.join(',\n')}\n}` : '{}'

    const body = `${ctx}# subgraph: flow_ref=${repr(flowRef)}
# Inject compiled sub-graph: globals()[${repr(subVar)}] = compile_langgraph(sub_spec)
_sub = globals().get(${repr(subVar)})
if _sub is not None:
    _sub_inputs = {k: _resolve(state, v) for k, v in ${inRepr}.items()}
    _sub_out = _sub.invoke(_sub_inputs)
    return ${compiledRet}
# Subgraph not compiled — best-effort from available state
return ${stubRet}
`
    return nodeFunction(label, vid, body)
  }

  warnings.push(`Unknown node type '${ntype}' for '${nid}' — stub node emitted`)
  const body = `${ctx}return {}  # stub for unsupported type '${ntype}'
`
  return nodeFunction(`${str(label)} (${ntype})`, vid, body)
}

// ─── Condition routers ───────────────────────────────────────────────────────

const OPERATORS = new Map<unknown, string>([
  ['eq', '=='],
  ['neq', '!='],
  ['gt', '>'],
  ['gte', '>='],
  ['lt', '<'],
  ['lte', '<='],
  ['contains', 'in'],
  ['exists', 'is not None'],
])

const ORDERING = new Set(['<', '<=', '>', '>='])

const ungrouped = (e: Expression): Expression => (e.kind === 'group' ? ungrouped(e.item) : e)

/**
 * The expression with a `is not None` guard before every ordering comparison of a $. path (or null), so a missing value
 * makes it false instead of raising. The guarded comparison goes in as a 'string' node, which toPython copies as it is;
 * its parts come from toPython, so nothing is unescaped. Only paths are written twice, so the code cannot blow up.
 */
function orderedSafe(e: Expression, lookup: (path: string) => string): Expression {
  const safe = (x: Expression) => orderedSafe(x, lookup)
  if (e.kind === 'or' || e.kind === 'and') return { ...e, items: e.items.map(safe) }
  if (e.kind === 'not' || e.kind === 'group') return { ...e, item: safe(e.item) }
  if (e.kind !== 'compare') return e
  const compare = { ...e, left: safe(e.left), right: safe(e.right) }
  if (!ORDERING.has(e.op)) return compare
  const guards = [e.left, e.right]
    .map(ungrouped)
    .filter((x) => x.kind === 'path' || (x.kind === 'literal' && x.value === 'null'))
    .map((x) => `${toPython(x, lookup)} is not None`)
  if (!guards.length) return compare
  return { kind: 'string', text: `(${[...guards, toPython(compare, lookup)].join(' and ')})` }
}

/** A branch condition as a Python test of `state`; 'True' when it has no expression. */
function branchTest(cond: Record<string, any>): string {
  const expr = get<unknown>(cond, 'expr', '')
  const op = get<unknown>(cond, 'op', 'eq')
  const value = get<unknown>(cond, 'value', '')
  const pyOp = OPERATORS.get(hashable(op, 'condition.op')) ?? '=='
  if (!truthy(expr)) return 'True'

  const parsed = parseExpression(text(expr, 'condition.expr'))
  const lookup = (path: string) => `_resolve(state, ${repr(path)})`
  if (parsed?.kind !== 'path') return parsed ? toPython(orderedSafe(parsed, lookup), lookup) : 'True'
  // a path alone is compared with op and value; with neither, it is true when the value is
  const lhs = lookup(parsed.text)
  if (!Object.prototype.hasOwnProperty.call(cond, 'op') && !Object.prototype.hasOwnProperty.call(cond, 'value')) return lhs
  if (op === 'exists') return `${lhs} is not None`
  if (op === 'contains') return `${repr(value)} in (${lhs} or '')`
  if (!ORDERING.has(pyOp)) return `${lhs} ${pyOp} ${repr(value)}`
  return value === null ? 'False' : `${lhs} is not None and ${lhs} ${pyOp} ${repr(value)}`
}

/**
 * The router of a `conditional` edge and its wiring; null when it cannot be written: a branch without an expression
 * (such as a fn_ref condition), or a source or target that is not part of the graph.
 */
function edgeRouter(edge: any, name: string, nodes: Node[], start: string): string[] | null {
  const types = new Map<unknown, unknown>(nodes.map((n) => [n.id, n.type]))
  const src = edgeFrom(edge)
  const fromInput = types.get(src) === 'input'
  if (!fromInput && (!types.has(src) || NOT_GRAPH_NODES.has(types.get(src) as string))) return null
  const targets = new Set<string>()
  const lines = [`# conditional edge from '${str(src)}'`, `def ${name}(state: FlowState) -> str:`]
  const failed = failRoutes(nodes).get(src)
  if (failed) lines.push(`    if state.get(${repr(failed.key)}) is not None:`, '        return []  # the fail_branch takes over')
  for (const entry of iterate(orList(get(edge, 'branches', null)), 'branches')) {
    const b = dict(entry, 'a branch')
    const cond = dictOrEmpty(get(b, 'condition', null), 'condition')
    const target = destinationOf(types, get<unknown>(b, 'to', get<unknown>(b, 'target', '')))
    if (!truthy(get(cond, 'expr', '')) || target === null) return null
    targets.add(target)
    lines.push(`    if ${branchTest(cond)}:`, `        return ${repr(target)}`)
  }
  const fallback = get<unknown>(edge, 'default_target', '')
  const last = truthy(fallback) ? destinationOf(types, fallback) : '__end__'
  if (last === null) return null
  targets.add(last)
  lines.push(`    return ${repr(last)}  # default_target`)
  lines.push(`graph.add_conditional_edges(${fromInput ? start : repr(src)}, ${name}, ${repr([...targets])})`, '')
  return lines
}

/** The router function of a condition node, used by add_conditional_edges. */
function conditionRouter(node: Node): string {
  const nid: string = node.id
  const vid = safeId(nid)
  const branches = orList(get(node, 'branches', null))
  const fallback = get<unknown>(node, 'default_target', '')
  const label = get<unknown>(node, 'label', nid)

  const lines = [`# ${str(label)} — condition router`, `def route_${vid}(state: FlowState) -> str:`]

  for (const entry of iterate(branches, 'branches')) {
    const b = dict(entry, 'a branch')
    const target = get<unknown>(b, 'target', '')
    const pyCond = branchTest(dictOrEmpty(get(b, 'condition', null), 'condition'))

    lines.push(`    if ${pyCond}:`)
    lines.push(`        return ${repr(safeId(target))}`)
  }

  if (truthy(fallback)) lines.push(`    return ${repr(safeId(fallback))}  # default_target`)
  else lines.push("    return '__end__'")

  lines.push('')
  return lines.join('\n')
}

// ─── Graph assembly and entry point ──────────────────────────────────────────

function graphAssembly(spec: RawSpec, sortedNodes: Node[], warnings: string[]): string {
  const nodes = get<Node[]>(spec, 'nodes', [])
  const edges = get<any[]>(spec, 'edges', [])
  const forward = forwardEdges(nodes, edges)
  const checkpoint = checkpointOf(spec)

  const lines: string[] = [
    '# ─── Graph ───────────────────────────────────────────────────────────────────',
    '',
    'graph = StateGraph(FlowState)',
    '',
    '# Nodes',
  ]
  for (const n of sortedNodes) {
    if (NOT_GRAPH_NODES.has(n.type)) continue
    const vid = safeId(n.id)
    lines.push(`graph.add_node(${repr(n.id)}, node_${vid})`)
  }
  lines.push('', '# Edges')

  const inputNode = nodes.find((n) => n.type === 'input')
  const inputId: unknown = inputNode ? inputNode.id : null
  const outputs = new Set<unknown>(nodes.filter((n) => n.type === 'output').map((n) => n.id))

  // a flow with harness nodes starts by giving the run its harness state; a resume does not come this way again
  let start = 'START'
  if (hasHarnessNodes(spec) && inputNode && edges.some((e) => edgeFrom(e) === inputNode.id)) {
    start = "'_harness_start'"
    lines.push(`graph.add_node(${start}, _harness_start)`, `graph.add_edge(START, ${start})`)
  }

  // START → the first real nodes (or END when the input leads straight to an output)
  if (inputNode) {
    for (const succ of forward.get(inputNode.id) ?? []) {
      lines.push(outputs.has(succ) ? `graph.add_edge(${start}, END)` : `graph.add_edge(${start}, ${repr(succ)})`)
    }
  }

  const added = new Set<string>()
  const conditions = new Set<unknown>(nodes.filter((n) => n.type === 'condition').map((n) => n.id))
  const addOnce = (from: unknown, to: unknown, line: string) => {
    const key = JSON.stringify([from, to])
    if (!added.has(key)) {
      lines.push(line)
      added.add(key)
    }
  }
  const endIfOutput = (target: unknown) => (outputs.has(hashable(target, 'an edge target')) ? '__end__' : target)

  // a node with a fail_branch is wired through one router: its normal successors, or the target when it failed
  const failing = failRoutes(nodes)
  const types = new Map<unknown, unknown>(nodes.map((n) => [n.id, n.type]))

  let edgeRouters = 0
  for (const e of edges) {
    const src = edgeFrom(e)
    const etype = get<unknown>(e, 'type', 'direct')
    // condition nodes route through their own add_conditional_edges
    if (conditions.has(hashable(src, 'an edge source'))) continue
    if (etype === 'conditional') {
      const router = edgeRouter(e, `edge_route_${(edgeRouters += 1)}_${safeId(src)}`, nodes, start)
      if (router) {
        lines.push(...router)
        continue
      }
    }
    // direct edges from the input are wired through START, above
    if (src === inputId && etype !== 'conditional') continue
    if (etype === 'direct' && failing.has(src)) continue

    if (etype === 'direct') {
      const tgt = edgeTo(e)
      if (outputs.has(hashable(tgt, 'an edge target'))) addOnce(src, '__end__', `graph.add_edge(${repr(src)}, END)`)
      else addOnce(src, tgt, `graph.add_edge(${repr(src)}, ${repr(tgt)})`)
    } else if (etype === 'conditional') {
      // branches written on the edge itself, not on a condition node
      const branches = orList(get(e, 'branches', null))
      const defaultTgt = get<unknown>(e, 'default_target', '')
      const mapping = new Map<unknown, unknown>()
      for (const entry of iterate(branches, 'branches')) {
        const b = dict(entry, 'a branch')
        const tgt = get<unknown>(b, 'to', get<unknown>(b, 'target', ''))
        // the Python computes the default label even when the branch has one
        const label = hashable(get<unknown>(b, 'label', safeId(tgt)), 'a branch label')
        mapping.set(label, endIfOutput(tgt))
      }
      if (truthy(defaultTgt)) mapping.set('__default__', endIfOutput(defaultTgt))
      lines.push(`# conditional edge from '${str(src)}' — wire router function manually`)
      warnings.push(
        `ConditionalEdge from '${str(src)}': generate a router function and use add_conditional_edges(${repr(src)}, router, ${repr(mapping)})`,
      )
    }
  }

  for (const [src, { key, destination }] of failing) {
    const successors = edges
      .filter((e) => edgeFrom(e) === src && (get<unknown>(e, 'type', 'direct') === 'direct' || conditions.has(edgeTo(e))))
      .map((e) => (types.get(edgeTo(e)) === 'output' ? '__end__' : edgeTo(e)))
    const normal = [...new Set(successors.length ? successors : ['__end__'])]
    const name = `fail_route_${safeId(src)}`
    lines.push(
      `# fail_branch of '${str(src)}'`,
      `def ${name}(state: FlowState):`,
      `    if state.get(${repr(key)}) is not None:`,
      `        return ${repr(destination)}`,
      `    return ${repr(normal.length === 1 ? normal[0] : normal)}`,
      `graph.add_conditional_edges(${repr(src)}, ${name}, ${repr([...new Set([...normal, destination])])})`,
    )
  }

  lines.push('')
  lines.push('# Condition routers')
  for (const n of nodes) {
    if (n.type !== 'condition') continue
    const nid: string = n.id
    const vid = safeId(nid)
    const branches = orList(get(n, 'branches', null))
    const fallback = get<unknown>(n, 'default_target', '')
    const mapping = new Map<string, unknown>()
    const route = (target: unknown) => {
      const key = safeId(target)
      mapping.set(key, endIfOutput(target))
    }
    for (const entry of iterate(branches, 'branches')) {
      const tgt = get<unknown>(dict(entry, 'a branch'), 'target', '')
      if (truthy(tgt)) route(tgt)
    }
    if (truthy(fallback)) route(fallback)

    // the condition node is a passthrough node of its own
    lines.push(`graph.add_node(${repr(nid)}, lambda s: {})`)
    // incoming edges, except from other condition nodes: add_edge there would fan out
    for (const predEdge of edges.filter((e) => edgeTo(e) === nid)) {
      const src = edgeFrom(predEdge)
      if (src !== inputId && !conditions.has(hashable(src, 'an edge source')) && !failing.has(src)) addOnce(src, nid, `graph.add_edge(${repr(src)}, ${repr(nid)})`)
    }
    const mappingJson = `{${[...mapping].map(([k, v]) => `${dumps(k)}: ${dumps(v)}`).join(', ')}}`
    lines.push(`graph.add_conditional_edges(${repr(nid)}, route_${vid}, ${mappingJson})`)
  }

  lines.push('', '# Compile')
  if (truthy(get(checkpoint, 'enabled', null))) {
    const backend = get<unknown>(checkpoint, 'backend', 'memory')
    lines.push(`_checkpointer = MemorySaver()  # checkpoint.backend='${str(backend)}'`)
    lines.push('compiled = graph.compile(checkpointer=_checkpointer)')
  } else if (pauses(spec)) {
    lines.push(
      '# the flow pauses: a resume continues from the checkpoint (kept in memory), so invoke it with a thread_id',
      '_checkpointer = MemorySaver()',
      'compiled = graph.compile(checkpointer=_checkpointer)',
    )
  } else lines.push('compiled = graph.compile()')

  lines.push('')
  return lines.join('\n')
}

const LANGFUSE_SETUP = `# ─── Langfuse tracing setup ───────────────────────────────────────────────────
try:
    import os as _os
    from langfuse import Langfuse as _Langfuse
    from langfuse import observe as _lf_observe
    _langfuse = _Langfuse(
        public_key=_os.environ.get("LANGFUSE_PUBLIC_KEY", ""),
        secret_key=_os.environ.get("LANGFUSE_SECRET_KEY", ""),
        host=_os.environ.get("LANGFUSE_HOST", "http://localhost:3001"),
    )
    _LF_ENABLED = True
except Exception:
    _lf_observe = lambda *a, **kw: (lambda f: f)
    _LF_ENABLED = False
`

function entrypoint(spec: RawSpec): string {
  const stateSchema = stateSchemaOf(spec)
  const required = orList(get(stateSchema, 'required', null))
  const props = get<unknown>(stateSchema, 'properties', null)
  const telemetry = dictOrEmpty(get(flowConfigOf(spec), 'telemetry', null), 'flow_config.telemetry')

  const example = new Map<unknown, string>(
    iterate(required, 'state_schema.required').map((f) => {
      hashable(f, 'a required field')
      const all = dictOrEmpty(props, 'state_schema.properties')
      const pdef = dict(has(all, f) ? all[f as string] : {}, 'a state_schema property')
      const type = get<unknown>(pdef, 'type', 'str')
      return [f, `<${str(type)}>`]
    }),
  )
  // without the setting each call is a run of its own, as it was before the pause needed a thread
  const unasked = pausesUnasked(spec)
  const threadParam = unasked ? ', thread_id: str | None = None' : ''
  const threadDoc = unasked
    ? `

    A pause ends the call early. To resume it, pass a thread_id here and then call
    compiled.invoke(Command(resume=...), config={"configurable": {"thread_id": thread_id}}).
    `
    : ''
  const configArg = truthy(get(checkpointOf(spec), 'enabled', null))
    ? ', config={"configurable": {"thread_id": "run-1"}}'
    : unasked
      ? ', config={"configurable": {"thread_id": thread_id or uuid.uuid4().hex}}'
      : ''
  const flowName = get<unknown>(spec, 'name', get<unknown>(spec, 'id', 'flow'))

  const parts: string[] = ['# ─── Entry point ──────────────────────────────────────────────────────────────', '']

  if (truthy(get(telemetry, 'enabled', null)) && get(telemetry, 'provider', null) === 'langfuse') {
    parts.push(LANGFUSE_SETUP)
    parts.push(`
@_lf_observe(name=${repr(flowName)})`)
  }

  parts.push(
    `def run_flow(inputs: dict${threadParam}) -> dict:
    """Execute the compiled flow and return the final state.${threadDoc}"""
    final: dict = {}
    for chunk in compiled.stream(inputs, stream_mode="updates"${configArg}):
        for _node_id, _update in chunk.items():
            if isinstance(_update, dict):
                final.update(_update)
    return final


if __name__ == "__main__":
    import json as _json
    _inputs = ${repr(example)}
    print("Running flow with inputs:", _inputs)
    _result = run_flow(_inputs)
    print("Final state:", _json.dumps(_result, default=str, indent=2))
`,
  )
  return parts.join('\n')
}

// ─── Public API ──────────────────────────────────────────────────────────────

export function compileLangGraph(input: RawSpec, options: svc.HarnessOptions = {}): CompileResult {
  return svc.withHarnessMode(options.harnessNodes, () => compileLangGraphIn(input))
}

function compileLangGraphIn(input: RawSpec): CompileResult {
  checkShape(input)
  if (svc.serviceMode()) svc.checkServiceSupported(input)
  const spec = prepareForCodegen(svc.serviceMode() ? svc.forService(input) : input)
  const warnings: string[] = []
  const nodes = get<Node[]>(spec, 'nodes', [])
  const edges = get<any[]>(spec, 'edges', [])
  if (!truthy(nodes)) return { code: `# Empty spec — no nodes to compile.
`, warnings: [] }

  const sortedNodes = topoSort(nodes, edges)
  const context: Context = { spec, failRoutes: failRoutes(nodes), contexts: contextMap(edges), outputKeys: outputKeyMap(nodes), warnings }

  const parts: string[] = [
    header(spec),
    imports(spec),
    helpers(spec),
    usesHarness(spec) ? harnessPreamble(spec) : '',
    hasControlState(spec) ? actionGate() : '',
    stateTypedDict(spec, warnings),
    memoryStores(spec),
    toolStubs(spec),
  ]

  const nodeFns: string[] = ['# ─── Node functions ──────────────────────────────────────────────────────────', '']
  for (const node of sortedNodes) {
    if (node.type === 'condition') nodeFns.push(conditionRouter(node))
    const fn = nodeCode(node, context)
    if (fn) nodeFns.push(fn)
  }
  parts.push(nodeFns.join('\n'))

  parts.push(graphAssembly(spec, sortedNodes, warnings))
  parts.push(entrypoint(spec))

  return { code: parts.filter(Boolean).join('\n'), warnings }
}
