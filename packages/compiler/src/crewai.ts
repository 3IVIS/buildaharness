// Compiles a FlowSpec to CrewAI Python code.
// The golden files in packages/compiler/fixtures/golden/crewai/ hold its output for every test flow.
//
// The input is the spec as written, not as a schema would normalise it: a missing key and a key with a default are
// different things to the generated code, so the compiler reads it the way the Python did. Where the Python raised on
// a value of the wrong kind, this raises SpecError; the helpers below say which kinds Python would have taken.
import { pythonMapStep, pythonNodeStep } from './registered-nodes.js'
import { checkShape, SpecError } from './check-shape.js'
import { prepareForCodegen } from './codegen-guard.js'
import { parseExpression, toPython } from './expression.js'
import * as harnessNodes from './harness-nodes.js'
import * as wiring from './harness-wiring.js'
import * as svc from './harness-service.js'
import { get, isName, truthy } from './python.js'
import type { CompileResult, RawSpec } from './types.js'

type Node = any
type Dict = Record<string, unknown>

export const ADAPTER_VERSION = '0.2.0'
export const CREWAI_MIN = '>=1.0.0'

// ─── Python behaviour ─────────────────────────────────────────────────────────
// repr() and str() are local: unlike the shared ones they escape every character Python calls unprintable (a
// non-breaking space in a prompt is common) and write small floats the Python way.

const UNPRINTABLE = /[\p{C}\p{Z}]/u

function reprString(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'"
  let out = ''
  for (const c of text) {
    const code = c.codePointAt(0) as number
    const hex = (width: number) => code.toString(16).padStart(width, '0')
    if (c === '\\' || c === quote) out += `\\${c}`
    else if (c === '\n') out += '\\n'
    else if (c === '\r') out += '\\r'
    else if (c === '\t') out += '\\t'
    else if (c !== ' ' && UNPRINTABLE.test(c)) out += code <= 0xff ? `\\x${hex(2)}` : code <= 0xffff ? `\\u${hex(4)}` : `\\U${hex(8)}`
    else out += c
  }
  return `${quote}${out}${quote}`
}

function reprNumber(value: number): string {
  if (value !== 0 && Math.abs(value) < 1e-4) return value.toExponential().replace(/e-(\d)$/, 'e-0$1')
  return String(value)
}

/** repr(): how Python writes a value as source text. */
function repr(value: unknown): string {
  if (value === null || value === undefined) return 'None'
  if (value === true) return 'True'
  if (value === false) return 'False'
  if (typeof value === 'string') return reprString(value)
  if (typeof value === 'number') return reprNumber(value)
  if (Array.isArray(value)) return `[${value.map(repr).join(', ')}]`
  return `{${Object.entries(value as Dict).map(([k, v]) => `${repr(k)}: ${repr(v)}`).join(', ')}}`
}

/** str(): what an f-string writes. */
const str = (value: unknown): string => (typeof value === 'string' ? value : repr(value))

const isDict = (value: unknown): value is Dict => value !== null && typeof value === 'object' && !Array.isArray(value)

/** A value Python calls .get() or .keys() on. */
function dict(value: unknown, where: string): Dict {
  if (!isDict(value)) throw new SpecError(`${where} must be an object`)
  return value
}

/** `value or {}`, then used as a dict. */
const dictOrEmpty = (value: unknown, where: string): Dict => (truthy(value) ? dict(value, where) : {})

/** What `for x in value` visits: items of a list, characters of a string, keys of a dict. */
function items(value: unknown, where: string): unknown[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string') return Array.from(value)
  if (isDict(value)) return Object.keys(value)
  throw new SpecError(`${where} must be a list`)
}

/** A value used as a dict key or set member: lists and objects cannot be, and True equals 1. */
function key(value: unknown, where: string): unknown {
  if (value !== null && typeof value === 'object') throw new SpecError(`${where} must be a single value`)
  return typeof value === 'boolean' ? Number(value) : value
}

/** `mapping.get(name, {})` where the name comes from the spec and need not be text. */
function entry(mapping: Dict, name: unknown, where: string): Dict {
  key(name, where)
  return dict(typeof name === 'string' ? get<unknown>(mapping, name, {}) : {}, `the entry ${where} names`)
}

/** `part in value`. */
function contains(value: unknown, part: string, where: string): boolean {
  if (typeof value === 'string' || Array.isArray(value)) return value.includes(part)
  if (isDict(value)) return Object.prototype.hasOwnProperty.call(value, part)
  throw new SpecError(`${where} must be text`)
}

/** A value Python needs to be a str: concatenation, .split(), re functions, str.join. */
function text(value: unknown, where: string): string {
  if (typeof value !== 'string') throw new SpecError(`${where} must be text`)
  return value
}

/** `' Stored in state.' + value if value else ''`. */
const storedIn = (value: unknown, where: string): string => (truthy(value) ? ' Stored in state.' + text(value, where) : '')

// ─── Utilities ────────────────────────────────────────────────────────────────

/** Any node or agent id as a Python identifier. */
export function safeId(id: unknown): string {
  const cleaned = items(id, 'an id')
    .map((c) => (c === '_' || /^[\p{L}\p{N}]+$/u.test(text(c, 'an id')) ? c : '_'))
    .join('')
  return cleaned.replace(/^[0-9]+/, '') || '_node'
}

/** Names the generated module uses itself; a variable of the same name would replace them. */
const TAKEN = new Set(
  'Agent Task Crew Process LLM BaseTool TaskOutput Future Callable os crew _executor _executor_model _inputs _sub _make_llm _flow_state _routes _fixed _stored _runs _took _again _loop _subflows _subflow_depth _subflow _output_tasks _debate _ends harness_state load_process list_processes get_current_step complete_step _check_action _new_harness_state _start_run _GatedTask _ACTS bool dict float int list str type'.split(' '),
)

/** The variable an agent or tool is held in: its id, with `_` added when Python or the module already uses the word. */
function varName(id: unknown): string {
  const name = safeId(id)
  return isName(name) && !TAKEN.has(name) ? name : `${name}_`
}

/** str.capitalize(); tool and store ids are ASCII (codegen guard). */
const capitalize = (s: string) => s.slice(0, 1).toUpperCase() + s.slice(1).toLowerCase()

/** `{{$.state.key}}` templates as the `{key}` placeholders CrewAI fills in. */
const crewaiTemplate = (value: unknown, where: string) => text(value, where).replace(/\{\{\$\.state\.([^}]+)\}\}/g, '{$1}')

/** `"module:function"` split at the last colon; a bare module gets the default function. */
function fnRefParts(fnRef: unknown, fallback = 'transform'): [unknown, string] {
  if (!contains(fnRef, ':', 'fn_ref')) return [fnRef, fallback]
  const ref = text(fnRef, 'fn_ref')
  const at = ref.lastIndexOf(':')
  return [ref.slice(0, at), ref.slice(at + 1)]
}

const isFnRefTransform = (n: Node): boolean =>
  get(n, 'type', null) === 'transform' && get(n, 'mode', null) === 'fn_ref' && truthy(get(n, 'fn_ref', null))

const hasFnRefs = (spec: RawSpec): boolean => get<Node[]>(spec, 'nodes', []).some(isFnRefTransform)

const harnessMetaEnabled = (spec: RawSpec): boolean =>
  truthy(get(dictOrEmpty(get(spec, 'harness_meta', null), 'spec.harness_meta'), 'enabled', null))

const edgeFrom = (e: any): unknown => get(e, 'from', get(e, 'source', ''))
const edgeTo = (e: any): unknown => get(e, 'to', get(e, 'target', ''))

// ─── Graph ────────────────────────────────────────────────────────────────────

/** Kahn's topological sort; nodes in a cycle follow in the order they are written. */
function topoSort(nodes: Node[], edges: any[]): Node[] {
  const byId = new Map<unknown, Node>(nodes.map((n) => [n.id, n]))
  const inDegree = new Map<unknown, number>(nodes.map((n) => [n.id, 0]))
  const adjacent = new Map<unknown, unknown[]>()
  for (const e of edges) {
    const from = edgeFrom(e)
    const to = edgeTo(e)
    // `to` is only looked up (and so only has to be a single value) when `from` is a node
    if (byId.has(key(from, 'edge.from')) && byId.has(key(to, 'edge.to'))) {
      adjacent.set(from, [...(adjacent.get(from) ?? []), to])
      inDegree.set(to, (inDegree.get(to) as number) + 1)
    }
  }
  const queue = [...inDegree].filter(([, d]) => d === 0).map(([id]) => id)
  const order: unknown[] = []
  for (let i = 0; i < queue.length; i++) {
    const id = queue[i]
    order.push(id)
    for (const to of adjacent.get(id) ?? []) {
      inDegree.set(to, (inDegree.get(to) as number) - 1)
      if (inDegree.get(to) === 0) queue.push(to)
    }
  }
  const seen = new Set(order)
  for (const n of nodes) if (!seen.has(n.id)) order.push(n.id)
  return order.map((id) => byId.get(id))
}

/** IDs of the nodes a parallel_fork points at directly. */
function parallelTargets(spec: RawSpec): Set<unknown> {
  const forks = new Set<unknown>(get<Node[]>(spec, 'nodes', []).filter((n) => n.type === 'parallel_fork').map((n) => n.id))
  const out = new Set<unknown>()
  for (const e of get<any[]>(spec, 'edges', [])) {
    if (forks.has(key(edgeFrom(e), 'edge.from'))) out.add(key(edgeTo(e), 'edge.to'))
  }
  return out
}

/** node id → the context_from ids on its incoming edges. */
function contextMap(edges: any[]): Map<unknown, unknown[]> {
  const context = new Map<unknown, unknown[]>()
  for (const e of edges) {
    const from = get<unknown>(e, 'context_from', [])
    const to = edgeTo(e)
    if (truthy(from) && truthy(to)) {
      const target = key(to, 'edge.to')
      context.set(target, [...(context.get(target) ?? []), ...items(from, 'edge.context_from')])
    }
  }
  return context
}

/** output_key / output_field → the node that produces it. */
function outputKeyToNode(nodes: Node[]): Map<unknown, string> {
  const mapping = new Map<unknown, string>()
  for (const n of nodes) {
    const output = get(n, 'type', null) === 'agent_role'
      ? get(dictOrEmpty(get(n, 'config', null), 'node.config'), 'output_field', null)
      : get(n, 'output_key', null)
    if (truthy(output)) mapping.set(key(output, 'output_key'), n.id)
  }
  return mapping
}

/** The nodes whose output this node's templates mention. */
function inferContext(node: Node, outputs: Map<unknown, string>): string[] {
  const templates: unknown[] = []
  if (node.type === 'llm_call') templates.push(get(node, 'prompt_template', ''), get(node, 'system_prompt', ''))
  else if (node.type === 'agent_role') templates.push(get(dictOrEmpty(get(node, 'config', null), 'node.config'), 'task_description', ''))

  const refs: string[] = []
  for (const template of templates) {
    for (const match of text(template, 'a template').matchAll(/\{\{\$\.state\.([\p{L}\p{N}_]+)/gu)) {
      const id = outputs.get(match[1])
      if (id !== undefined && id !== node.id && !refs.includes(id)) refs.push(id)
    }
  }
  return refs
}

// ─── Flows with steps CrewAI has no counterpart for ───────────────────────────
// A condition, transform, memory_read, memory_write, subgraph or agent_debate is carried out by Python, in its place
// among the tasks, and the state it reads is filled in as the tasks finish. (Harness flows with fn_refs use hybrid mode instead.)

const CODE_NODES = new Set(['condition', 'transform', 'memory_read', 'memory_write', 'subgraph', 'agent_debate', 'registered_node', 'map_nodes'])

const STEP_HEADER = `# ─── Flow state and routing ──────────────────────────────────────────────────
# CrewAI has no shared state and no router. Every task below is one of two Task classes: _StateTask fills its
# description from the state when its turn comes, _CodeTask runs Python instead of a model. Both are skipped when the
# conditions before them chose another branch.
import importlib as _imp
import json as _js
import re as _re_s
from collections.abc import Callable
from concurrent.futures import Future

from crewai.tasks.task_output import TaskOutput

_flow_state: dict = dict(_inputs)
_routes: dict = {}    # condition → the step it chose
_fixed: dict = {}     # step of a loop that has run on → whether it ran
_stored: set = set()  # tasks whose answer is already in the state


def _parsed(text: str):
    """A model's JSON answer, with or without a code fence; None when it is not JSON."""
    text = _re_s.sub(r'^\\x60{3}\\w*\\s*|\\s*\\x60{3}$', '', text.strip())
    try:
        return _js.loads(text)
    except ValueError:
        return None


def _resolve(path: str, state: dict | None = None):
    value = _flow_state if state is None else state
    for part in path.strip().removeprefix('$.state.').removeprefix('$.').split('.'):
        if isinstance(value, str):
            value = _parsed(value)
        value = value.get(part) if isinstance(value, dict) else None
    return value


def _value(expr: str):
    """A $. path is looked up in the state; any other text stands for itself."""
    return _resolve(expr) if expr.startswith('$') else expr


def _text(value) -> str:
    if value is None:
        return ''
    return value if isinstance(value, str) else _js.dumps(value, default=str, ensure_ascii=False)


def _render(template: str) -> str:
    def _one(match):
        return _text(_resolve(match[1]) if match[1] else _flow_state.get(match[2]))
    return _re_s.sub(r'\\{\\{\\s*\\$\\.state\\.([^}]+?)\\s*\\}\\}|\\{([A-Za-z_]\\w*)\\}', _one, template)


def _set(updates: dict) -> str:
    """Write into the state. Returns what was written, which is what later tasks get as context."""
    _flow_state.update(updates)
    written = {k: v for k, v in updates.items() if v is not None}
    return _text(written) if written else ''


def _call(module: str, fn: str) -> str:
    result = _imp.import_module(module).__dict__[fn](dict(_flow_state))
    if not isinstance(result, dict):
        return ''
    # a function may hand back the whole state; only what it changed is worth passing on
    return _set({k: v for k, v in result.items() if k not in _flow_state or _flow_state[k] != v})


def _eval_cond(expr: str) -> bool:
    """Evaluate a condition, written out as Python by the compiler, against _flow_state."""
    try:
        return bool(eval(expr, {"__builtins__": {}, "_resolve": _resolve}))
    except Exception as error:
        _flow_state.setdefault('_condition_errors', []).append(f'{expr} -> {type(error).__name__}: {error}')
        return False


def _choose(condition: str, target: str | None) -> str:
    _routes[condition] = target
    return ''


def _took(source: str, node: str) -> bool:
    """A condition goes on only to the step it chose, any other step to all that follow it."""
    return node not in _CHOICES.get(source, ()) or _routes.get(source) == node


def _runs(node: str, seen: dict | None = None) -> bool:
    """A step runs when a step before it ran and went on to it."""
    seen = dict(_fixed) if seen is None else seen
    if node not in seen:
        sources = _BEFORE.get(node, ())
        seen[node] = not sources or any(_took(source, node) and _runs(source, seen) for source in sources)
    return seen[node]


def _sync_state() -> None:
    """Put the answers of finished tasks into the state, in task order."""
    for task in crew.tasks:
        answered = task.output is not None and task.output.raw and task.output.agent != 'skipped'
        if task.state_key and task.id not in _stored and answered:
            _flow_state[task.state_key] = task.output.raw
            _stored.add(task.id)


def _or_done(task: Task, raw: str) -> str:
    """CrewAI fails a run in which no task answered; when that would happen, the last one says it is done."""
    if raw or task is not crew.tasks[-1] or any(t.output and t.output.raw for t in crew.tasks[:-1]):
        return raw
    return 'Done.'


class _StateTask(Task):
    node_id: str = ''
    template: str = ''
    state_key: str = ''

    def _prepare(self) -> bool:
        _sync_state()
        if not _runs(self.node_id):
            return False
        if self.template:
            self.description = _render(self.template)
        return True

    def _skipped(self) -> TaskOutput:
        self.output = TaskOutput(description=self.description, raw=_or_done(self, ''), agent='skipped')
        return self.output

    def execute_sync(self, agent=None, context=None, tools=None) -> TaskOutput:
        return super().execute_sync(agent, context, tools) if self._prepare() else self._skipped()

    def execute_async(self, agent=None, context=None, tools=None) -> Future:
        if self._prepare():
            return super().execute_async(agent, context, tools)
        done: Future = Future()
        done.set_result(self._skipped())
        return done


class _CodeTask(_StateTask):
    step: Callable[[], str]

    def execute_sync(self, agent=None, context=None, tools=None) -> TaskOutput:
        if not self._prepare():
            return self._skipped()
        self.output = TaskOutput(description=self.description, raw=_or_done(self, self.step()), agent='python')
        if self.callback:
            self.callback(self.output)
        return self.output


def _before_kickoff(inputs: dict | None) -> dict:
    _flow_state.clear()
    _flow_state.update(_inputs)
    _flow_state.update(inputs or {})
    _routes.clear()
    _fixed.clear()
    _stored.clear()
    for task in crew.tasks:
        task.output = None
    return inputs or {}


def _after_kickoff(result):
    _sync_state()
    return result
`

/** As the Microsoft export: a loop that never leaves is stopped. */
const MAX_RUNS_OF_A_STEP = 25

const LOOP_HELPERS = `
_MAX_RUNS = ${MAX_RUNS_OF_A_STEP}  # of one step of a loop


def _again(task: Task) -> str:
    """Run a task once more, with the agent, tools and context the crew would give it."""
    agent = crew._get_agent_to_use(task)
    tools = crew._prepare_tools(agent, task, task.tools or agent.tools or [])
    context = crew._get_context(task, [t.output for t in crew.tasks if t.output and t.output.raw])
    output = task.execute_sync(agent=agent, context=context, tools=tools)
    _stored.discard(task.id)
    _sync_state()
    return output.raw


def _loop(steps: list) -> str:
    """The crew has gone through the steps of a loop once. As long as one of them goes back, run on from there.

    steps holds (node id, its task or None) in order. Returns the last answer of the steps run here.
    """
    members = [node for node, _ in steps]
    ran = {node for node in members if _runs(node)}
    ever, runs, last = set(ran), dict.fromkeys(ran, 1), ''
    while again := {to for source, to in _BACK if source in ran and to in members and _took(source, to)}:
        ran = set()
        for node, task in steps:
            if node not in again and not any(s in ran and _took(s, node) for s in _BEFORE.get(node, ())):
                continue
            runs[node] = runs.get(node, 0) + 1
            if runs[node] > _MAX_RUNS:
                raise RuntimeError(f'step {node!r} ran {_MAX_RUNS} times: the flow loops without end')
            ran.add(node)
            ever.add(node)
            _fixed[node] = True
            _routes.pop(node, None)
            if task is not None:
                last = _again(task) or last
    # what follows the loop sees which of its steps ran at all
    _fixed.update({node: node in ever for node in members})
    return last
`

/** How deep subgraphs may go: a flow that reaches itself would otherwise never end. */
const MAX_SUBFLOW_DEPTH = 10

const SUBFLOW_HELPERS = `
# A subgraph runs the CrewAI export of the flow it names. Whoever runs this module provides those, by flow id:
#     _subflows = {'the-flow-id': pathlib.Path('the_flow.py').read_text()}
# The API server fills it in from the saved flows of the caller.
try:
    _subflows
except NameError:
    _subflows = {}
try:
    _subflow_depth
except NameError:
    _subflow_depth = 0


def _subflow(ref: str, inputs: dict, outputs: dict) -> str:
    """Run the flow ref as a crew of its own on inputs. outputs maps a key of this state to a field of its
    state; without any, its whole state is merged into this one."""
    code = _subflows.get(ref)
    if code is None:
        raise RuntimeError(f'subgraph {ref!r}: the CrewAI export of that flow is not in _subflows')
    if _subflow_depth >= ${MAX_SUBFLOW_DEPTH}:
        raise RuntimeError(f'subgraph {ref!r}: more than ${MAX_SUBFLOW_DEPTH} subgraphs inside one another')
    inputs = {name: value for name, value in inputs.items() if value is not None}
    child = {'_inputs': inputs, '_subflows': _subflows, '_subflow_depth': _subflow_depth + 1}
    exec(compile(code, f'<subgraph {ref}>', 'exec'), child)
    result = child['crew'].kickoff(inputs=dict(child.get('_flow_state') or inputs) or None)
    if after := child.get('_post_crew'):
        after(str(result))
    state = {**inputs, **(child.get('_flow_state') or {})}
    if '_stored' not in child:  # an export without Python steps keeps its answers on the tasks only
        state.update({name: task.output.raw for name, task in child.get('_output_tasks', {}).items() if task.output})
    return _set({name: _resolve(field, state) for name, field in outputs.items()} if outputs else state)
`

const DEBATE_HELPERS = `
def _ends(expr: str, last: str) -> bool:
    """A debate's termination condition, which sees the state and what was just said as last_message."""
    scope = {**_flow_state, 'last_message': last}
    try:
        return bool(eval(expr, {"__builtins__": {}, "_resolve": lambda path: _resolve(path, scope)}))
    except Exception as error:
        _flow_state.setdefault('_condition_errors', []).append(f'{expr} -> {type(error).__name__}: {error}')
        return False


def _debate(speakers: list, turns: int, opening: str, until: str | None, into: str) -> str:
    """The agents speak in turn, each in a task of its own that is given what was said before."""
    topic = _render(opening) or _text({k: v for k, v in _flow_state.items() if not k.startswith('_')})
    said: list = []
    for turn in range(turns):
        agent = speakers[turn % len(speakers)]
        task = Task(
            description=f'Take your turn in a discussion with the other participants. It is about:\\n{topic}',
            expected_output='What you say in this turn, answering what has been said so far.',
            agent=agent,
        )
        answer = task.execute_sync(agent=agent, context='\\n'.join(said)).raw
        said.append(f'[{agent.role}]: {answer}')
        if until and _ends(until, answer):
            break
    _flow_state[into] = '\\n'.join(said)
    return _flow_state[into]
`

const MEMORY_HELPERS = `
_memory: dict = {}  # in-process stores: they last as long as this module


def _redis():
    url = os.environ.get('REDIS_URL')
    if not url:
        return None
    import redis
    return redis.from_url(url, decode_responses=True)


def _remember(store: str, key, value, shared: bool) -> str:
    """shared: a redis store, which uses Redis when REDIS_URL is set and process memory otherwise."""
    if key is None or value is None:
        return ''
    client = _redis() if shared else None
    if client:
        client.setex(f'buildaharness:store:{store}:{key}', 86400, _js.dumps(value, default=str))
    else:
        _memory.setdefault(store, {})[str(key)] = value
    return ''


def _recall(store: str, key, shared: bool):
    client = _redis() if shared else None
    if not client:
        return _memory.get(store, {}).get(str(key))
    found = client.get(f'buildaharness:store:{store}:{key}')
    return None if found is None else _js.loads(found)
`

const QDRANT_SEARCH = `
def _qdrant_search(collection: str, embedding_model: str, query, limit: int, min_score: float | None) -> list:
    if query is None or query == '':
        return []
    base = os.environ.get('EMBED_BASE_URL') or os.environ.get('OPENAI_BASE_URL', '')
    embeddings = _OAIEmb(model=embedding_model, base_url=base or None,
                         api_key=os.environ.get('OPENAI_API_KEY', 'ollama'), check_embedding_ctx_length=False)
    client = _QdrantClient(url=os.environ.get('QDRANT_URL', 'http://localhost:6333'))
    try:
        found = client.query_points(collection_name=collection, query=embeddings.embed_query(_text(query)),
                                    limit=limit, score_threshold=min_score, with_payload=True)
    except Exception as error:
        if getattr(error, 'status_code', None) == 404 or "doesn't exist" in str(error):
            return []
        raise
    return [{'text': hit.payload.get('text', ''), 'source': hit.payload.get('source', ''), 'score': hit.score}
            for hit in found.points if hit.payload]
`

interface Routing {
  /** The nodes in an order in which every edge but a loop back goes forward. */
  order: Node[]
  /** node id → the nodes with a forward edge to it. */
  before: Map<string, string[]>
  /** condition id → the targets among which it chooses. */
  choices: Map<string, string[]>
  /** The edges that close a loop. */
  back: [string, string][]
  /** The steps of each loop, in order; they are next to each other in `order`. */
  loops: string[][]
}

const branchTargets = (node: Node): string[] =>
  [...items(get(node, 'branches', []), 'node.branches').map((b) => get<unknown>(dict(b, 'a branch'), 'target', '')), get<unknown>(node, 'default_target', '')]
    .filter(truthy)
    .map((t) => text(t, 'branch.target'))

/** The graph of a flow's edges and condition targets, with the edges that close a loop set apart. */
function routing(spec: RawSpec, warnings: string[]): Routing {
  const nodes = get<Node[]>(spec, 'nodes', [])
  const next = new Map<string, string[]>(nodes.map((n) => [n.id, []]))
  const link = (from: unknown, to: unknown) => {
    key(from, 'edge.from')
    key(to, 'edge.to')
    const out = next.get(from as string)
    if (out && next.has(to as string) && !out.includes(to as string)) out.push(to as string)
  }
  for (const e of get<any[]>(spec, 'edges', [])) link(edgeFrom(e), edgeTo(e))
  const conditions = nodes.filter((n) => n.type === 'condition')
  for (const node of conditions) for (const target of branchTargets(node)) link(node.id, target)

  // depth first from the entry nodes: an edge to a node still being visited closes a loop
  const entered = new Set([...next.values()].flat())
  const roots = [...nodes.filter((n) => n.type === 'input'), ...nodes.filter((n) => !entered.has(n.id)), ...nodes].map((n) => n.id as string)
  const open = new Set<string>()
  const done = new Set<string>()
  const back: [string, string][] = []
  const visit = (id: string) => {
    if (done.has(id) || open.has(id)) return
    open.add(id)
    for (const to of next.get(id) as string[]) {
      if (open.has(to)) back.push([id, to])
      else visit(to)
    }
    open.delete(id)
    done.add(id)
  }
  roots.forEach(visit)

  const closes = (from: string, to: string) => back.some(([f, t]) => f === from && t === to)
  const forward = [...next].flatMap(([from, out]) => out.filter((to) => !closes(from, to)).map((to) => ({ from, to })))
  const before = new Map<string, string[]>()
  for (const { from, to } of forward) before.set(to, [...(before.get(to) ?? []), from])

  const choices = new Map<string, string[]>(conditions.map((n) => [n.id, [...new Set(branchTargets(n).filter((t) => next.has(t)))]]))
  if (!back.length) return { order: topoSort(nodes, forward), before, choices, back, loops: [] }

  // a loop is a set of steps that all lead to each other; its steps are kept together, the loops in the flow's order
  const reach = new Map<string, Set<string>>()
  for (const id of next.keys()) {
    const seen = new Set<string>()
    const queue = [...(next.get(id) as string[])]
    while (queue.length) {
      const to = queue.pop() as string
      if (seen.has(to)) continue
      seen.add(to)
      queue.push(...(next.get(to) as string[]))
    }
    reach.set(id, seen)
  }
  const together = (a: string, b: string) => a === b || (reach.get(a)!.has(b) && reach.get(b)!.has(a))
  const groups: { id: string; members: Node[] }[] = []
  for (const node of nodes) {
    const group = groups.find((g) => together(g.id, node.id))
    if (group) group.members.push(node)
    else groups.push({ id: node.id, members: [node] })
  }
  const groupOf = (id: string) => groups.find((g) => together(g.id, id))!.id
  const between = [...next].flatMap(([from, out]) => out.map((to) => ({ from: groupOf(from), to: groupOf(to) }))).filter((e) => e.from !== e.to)

  const order: Node[] = []
  const loops: string[][] = []
  for (const group of topoSort(groups, between)) {
    const members = topoSort(group.members, forward)
    order.push(...members)
    const ids = members.map((n) => n.id as string)
    if (!back.some(([from]) => ids.includes(from))) continue
    loops.push(ids)
    if (!members.some((n) => n.type === 'condition')) {
      warnings.push(`the loop through '${ids.join("', '")}' has no condition that could leave it: the run stops with an error`)
    }
    for (const { from, to } of forward) {
      if (ids.includes(from) && !ids.includes(to) && !choices.has(from)) warnings.push(`'${from}' → '${to}' leaves a loop: '${to}' runs once, after the loop has ended`)
    }
  }
  for (const [from, to] of back) {
    warnings.push(`loop '${from}' → '${to}': CrewAI has no loops of its own; the generated code runs the steps again after the first time through, and stops with an error when one has run ${MAX_RUNS_OF_A_STEP} times`)
  }
  return { order, before, choices, back, loops }
}

/** What the steps need before the tasks: the runtime, the graph, and the memory functions the flow uses. */
/** The step runtime; in a gated flow a task that is to run passes the action gate first. */
const stepRuntime = (gated: boolean): string =>
  gated
    ? STEP_HEADER.replace(
        '        if not _runs(self.node_id):\n            return False\n',
        '        if not _runs(self.node_id):\n            return False\n        if self.node_id in _ACTS:\n            _check_action(self.node_id)\n',
      )
    : STEP_HEADER

function stepHeader(spec: RawSpec, graph: Routing): string {
  const memory = get<Node[]>(spec, 'nodes', []).some((n) => n.type === 'memory_read' || n.type === 'memory_write')
  const subgraphs = get<Node[]>(spec, 'nodes', []).some((n) => n.type === 'subgraph')
  const debates = get<Node[]>(spec, 'nodes', []).some((n) => n.type === 'agent_debate')
  const table = (map: Map<string, string[]>) => repr(Object.fromEntries(map))
  return [
    stepRuntime(wiring.hasControlState(get<Node[]>(spec, 'nodes', []))),
    `_BEFORE: dict = ${table(graph.before)}\n_CHOICES: dict = ${table(graph.choices)}\n`,
    graph.loops.length ? `_BACK: list = [${graph.back.map(([from, to]) => `(${repr(from)}, ${repr(to)})`).join(', ')}]\n${LOOP_HELPERS}` : '',
    memory ? MEMORY_HELPERS : '',
    memory && qdrantStores(spec).length ? QDRANT_SEARCH : '',
    subgraphs ? SUBFLOW_HELPERS : '',
    debates ? DEBATE_HELPERS : '',
  ]
    .filter(Boolean)
    .join('\n')
}

const withoutPrefix = (path: string, prefixes: string[]) => {
  const found = prefixes.find((prefix) => path.startsWith(prefix))
  return found ? path.slice(found.length) : path
}

const DEFAULT_TURNS = 10

/** The step of an agent_debate. max_rounds counts turns, as the FlowSpec reference says. */
function debateBody(spec: RawSpec, node: Node, warnings: string[]): string[] | null {
  const nid: string = node.id
  const cfg = dict(get(node, 'config', {}), 'node.config')
  const agentIds = new Set<unknown>(get<Node[]>(spec, 'agents', []).map((a) => key(a.id, 'agent.id')))
  const speakers: string[] = []
  for (const ref of items(get(cfg, 'agents', []), 'config.agents')) {
    if (agentIds.has(key(ref, 'config.agents'))) speakers.push(varName(ref))
    else warnings.push(`agent_debate '${nid}': agent '${str(ref)}' is not in agents[] and takes no turn`)
  }
  if (!speakers.length) {
    warnings.push(`agent_debate '${nid}': none of its agents is in agents[]; this step does nothing`)
    return null
  }
  const rounds = Number(get<unknown>(cfg, 'max_rounds', DEFAULT_TURNS) ?? DEFAULT_TURNS)
  const turns = Number.isFinite(rounds) ? Math.trunc(rounds) : DEFAULT_TURNS

  const condition = dictOrEmpty(get(cfg, 'termination_condition', null), 'config.termination_condition')
  const until = truthy(get<unknown>(condition, 'expr', '')) ? repr(pythonCondition(condition)) : 'None'
  if (truthy(condition) && until === 'None') warnings.push(`agent_debate '${nid}': only a termination_condition with an expr is carried out; the debate takes all ${turns} turns`)
  const selection = get<unknown>(cfg, 'speaker_selection', 'round_robin')
  if (selection !== 'round_robin') warnings.push(`agent_debate '${nid}': speaker_selection '${str(selection)}' is not carried out; the agents speak in the order listed`)

  warnings.push(`agent_debate '${nid}': CrewAI has no group chat; the generated code gives the agents their turns itself, at most ${turns} turns in all`)
  const opening = text(get(cfg, 'initial_message', '{{$.state.input}}'), 'config.initial_message')
  const named = get<unknown>(cfg, 'output_field', '')
  const into = truthy(named) ? text(named, 'config.output_field') : 'debate_transcript'
  return [`return _debate([${speakers.join(', ')}], ${turns}, ${repr(opening)}, ${until}, ${repr(into)})`]
}

/** The body of the function that carries out a code node, or null when there is nothing it can carry out. */
function stepBody(spec: RawSpec, node: Node, graph: Routing, warnings: string[]): string[] | null {
  const nid: string = node.id
  const stores = () => dictOrEmpty(get(spec, 'memory_stores', null), 'spec.memory_stores')

  if (node.type === 'condition') {
    const body: string[] = []
    for (const branch of items(get(node, 'branches', []), 'node.branches')) {
      const b = dict(branch, 'a branch')
      const cond = dict(get(b, 'condition', {}), 'branch.condition')
      const target = get<unknown>(b, 'target', '')
      if (!truthy(get<unknown>(cond, 'expr', ''))) {
        warnings.push(`condition '${nid}': the branch to '${str(target)}' has no expression and is never taken`)
        continue
      }
      body.push(`if _eval_cond(${repr(pythonCondition(cond))}):`, `    return _choose(${repr(nid)}, ${repr(target)})`)
    }
    const fallback = get<unknown>(node, 'default_target', '')
    body.push(`return _choose(${repr(nid)}, ${truthy(fallback) ? repr(fallback) : 'None'})`)
    warnings.push(`condition '${nid}': CrewAI has no router of its own; the generated code evaluates it and skips the tasks of the branches not taken`)
    // a person's answer at a console pause is not captured, so nothing sets such a field
    const read = [...JSON.stringify(get(node, 'branches', [])).matchAll(/\$\.(?:state\.)?([A-Za-z_]\w*)/g)].map((m) => m[1])
    for (const other of get<Node[]>(spec, 'nodes', [])) {
      const output = get<unknown>(other, 'output_key', '')
      if (other.type === 'hitl_breakpoint' && read.includes(output as string)) {
        warnings.push(`'${nid}' reads '${str(output)}', the output of hitl_breakpoint '${other.id}': the export does not capture a person's answer, so no branch can match on it`)
      }
    }
    return body
  }

  if (node.type === 'transform') {
    const mode = get<unknown>(node, 'mode', 'mapping')
    const fnRef = get<unknown>(node, 'fn_ref', '')
    if (mode === 'fn_ref' && truthy(fnRef)) {
      const [module, fn] = fnRefParts(fnRef)
      return [`# fn_ref: ${str(fnRef)}`, `return _call(${repr(module)}, ${repr(fn)})`]
    }
    const mapping = get<unknown>(node, 'mapping', [])
    if (truthy(mapping)) {
      if (!Array.isArray(mapping)) throw new SpecError('node.mapping must be a list')
      const pairs = mapping.map((pair) => {
        const m = dict(pair, 'a mapping entry')
        const to = text(get(m, 'to', ''), 'mapping.to').split('.').pop()
        return `${repr(to)}: _resolve(${repr(text(get(m, 'from', ''), 'mapping.from'))})`
      })
      return [`return _set({${pairs.join(', ')}})`]
    }
    warnings.push(`transform '${nid}': only mode=fn_ref and a mapping[] list are carried out in the CrewAI export; this step does nothing`)
    return null
  }

  if (node.type === 'registered_node') {
    return pythonNodeStep(node, (path) => `_resolve(${repr(path)})`, (updates) => `return _set(${updates})`)
  }

  if (node.type === 'map_nodes') {
    const model = get<unknown>(dictOrEmpty(get(spec, 'model_defaults', null), 'spec.model_defaults'), 'model', 'gpt-4o-mini')
    return pythonMapStep(node, {
      resolve: (path) => `_resolve(${repr(path)})`,
      result: (updates) => `return _set(${updates})`,
      ask: ({ system, user, maxTokens, temperature }) => [
        `_llm = _make_llm(${repr(model)}, temperature=${temperature}, max_tokens=${maxTokens})`,
        '_llm = LLM(model=_llm) if isinstance(_llm, str) else _llm',
        `_text = str(_llm.call([{'role': 'system', 'content': ${repr(system)}}, {'role': 'user', 'content': ${user}}]))`,
      ],
    })
  }

  if (node.type === 'agent_debate') return debateBody(spec, node, warnings)

  if (node.type === 'subgraph') {
    const ref = text(get(node, 'flow_ref', ''), 'node.flow_ref')
    const inputs = Object.entries(dictOrEmpty(get(node, 'input_map', null), 'node.input_map'))
      .map(([name, from]) => `${repr(name)}: _value(${repr(text(from, 'an input_map value'))})`)
    // output_map is {field of the subgraph's state: key of this one}
    const outputs = Object.entries(dictOrEmpty(get(node, 'output_map', null), 'node.output_map'))
      .map(([field, to]) => `${repr(withoutPrefix(text(to, 'an output_map value'), ['$.state.', '$.']))}: ${repr(withoutPrefix(field, ['$.state.', '$.subgraph.', '$.']))}`)
    warnings.push(`subgraph '${nid}': runs the CrewAI export of flow '${ref}', which has to be in _subflows when this code runs`)
    return [`return _subflow(${repr(ref)}, {${inputs.join(', ')}}, {${outputs.join(', ')}})`]
  }

  const storeId = get<unknown>(node, 'store_id', '')
  const store = entry(stores(), storeId, 'node.store_id')
  const backend = get<unknown>(store, 'backend', 'in_memory')
  const shared = backend === 'redis' ? 'True' : 'False'
  const read = node.type === 'memory_read'
  const semantic = read && get<unknown>(node, 'retrieval_mode', 'key_value') === 'semantic'
  const expression = (name: string) => text(get(node, name, ''), `node.${name}`)
  const search = semantic && backend === 'qdrant'
  if (!search && !semantic && backend !== 'in_memory' && backend !== 'redis') {
    warnings.push(`${node.type} '${nid}': backend '${str(backend)}' is not implemented in the CrewAI export; values are kept in process memory and lost when the run ends`)
  }
  if (!read) {
    return [`return _remember(${repr(storeId)}, _value(${repr(expression('key_expr'))}), _value(${repr(expression('value_expr'))}), ${shared})`]
  }
  const declared = get<unknown>(node, 'output_key', '')
  const into = repr(truthy(declared) ? declared : safeId(nid))
  if (search) {
    const topK = get<unknown>(node, 'top_k', null) ?? get<unknown>(store, 'top_k', 5)
    const model = get<unknown>(store, 'embedding_model', 'nomic-embed-text')
    const minScore = get<unknown>(node, 'min_score', null)
    return [`return _set({${into}: _qdrant_search(${repr(storeId)}, ${repr(model)}, _value(${repr(expression('query_expr'))}), ${repr(topK)}, ${repr(minScore)})})`]
  }
  if (semantic) {
    warnings.push(`memory_read '${nid}': semantic search is only implemented for qdrant; with backend '${str(backend)}' the step reads nothing`)
    return [`return _set({${into}: None})`]
  }
  const from = truthy(get<unknown>(node, 'key_expr', '')) ? 'key_expr' : 'query_expr'
  return [`return _set({${into}: _recall(${repr(storeId)}, _value(${repr(expression(from))}), ${shared})})`]
}

// ─── Sections ─────────────────────────────────────────────────────────────────

/** The shared flow state and fn_ref helpers of hybrid mode. */
const STATE_HEADER = `# ─── Hybrid state threading ─────────────────────────────────────────────────
# _flow_state is shared between Python fn_ref transforms and the CrewAI Crew.
# Pre-crew fn_refs run at exec() time; the Crew then sees the enriched state.
import json as _js
import importlib as _imp
import re as _re_s

_flow_state: dict = dict(_inputs)

def _sub_state(s: str) -> str:
    """Substitute {key} and {key.subkey} from _flow_state (superset of _inputs, enriched by fn_refs)."""
    if not s or '{' not in s:
        return s
    for _k, _v in _flow_state.items():
        if _v is None:
            continue
        if isinstance(_v, dict):
            # Resolve {k.subkey} dotted paths (e.g. {parking_slot.max_turns})
            for _nk, _nv in _v.items():
                _nv_s = str(_nv) if not isinstance(_nv, (dict, list)) else _js.dumps(_nv)
                s = s.replace('{' + _k + '.' + _nk + '}', _nv_s)
            # Render the whole dict as JSON for {k} (more useful than empty string)
            s = s.replace('{' + _k + '}', _js.dumps(_v))
        elif isinstance(_v, list):
            s = s.replace('{' + _k + '}', _js.dumps(_v))
        else:
            s = s.replace('{' + _k + '}', str(_v))
    # Remove any remaining unresolved {key} or {key.subkey} placeholders
    s = _re_s.sub(r'\\{[a-zA-Z_][a-zA-Z0-9_.]*\\}', '', s)
    return s

def _fn_ref(module: str, fn: str) -> None:
    """Import module.fn, call with _flow_state, merge dict result back."""
    global _flow_state
    try:
        _mod = _imp.import_module(module)
        _res = _mod.__dict__[fn](dict(_flow_state))
        if isinstance(_res, dict):
            _flow_state.update(_res)
    except Exception as _e:
        _flow_state.setdefault('_fn_ref_errors', []).append(
            f'{module}:{fn} -> {type(_e).__name__}: {_e}'
        )

def _eval_cond(expr: str) -> bool:
    """Evaluate a condition, written out as Python by the compiler, against _flow_state."""
    def _resolve(path: str):
        path = path.removeprefix('$.state.').removeprefix('$.')
        val = _flow_state
        for p in path.split('.'):
            val = val.get(p) if isinstance(val, dict) else None
        return val
    try:
        return bool(eval(expr, {"__builtins__": {}, "_resolve": _resolve}))
    except Exception:
        return False
`

const HARNESS_PREAMBLE = `# ─── Harness state ───────────────────────────────────────────────────────────
import sys as _sys, pathlib as _pl, os as _os
# __file__ is undefined when code is exec()'d — fall back to cwd (/app in container)
_sys.path.insert(0, str(_pl.Path(globals().get('__file__') or _os.getcwd()).resolve().parent
                        if globals().get('__file__') else _os.getcwd()))
from harness.runtime import build_harness_run_state as _build_harness_run_state

import contextvars as _contextvars, uuid as _uuid_run

# One HarnessRunState per run: a kickoff makes its own.
_harness_var = _contextvars.ContextVar('_harness_state', default=None)
_harness_latest = None


def _new_harness_state():
    global _harness_latest
    # seeded the way the TS initializeHarness seeds a run
    _harness_latest = _build_harness_run_state(_os.environ.get("HARNESS_RUN_ID") or _uuid_run.uuid4().hex)
    _harness_var.set(_harness_latest)
    return _harness_latest


def harness_state():
    """The HarnessRunState of the run in progress; outside one, that of the latest run."""
    run = _harness_var.get()
    if run is None:
        run = _harness_latest
    return run if run is not None else _new_harness_state()


try:
    from harness.process_tools import list_processes as _list_processes
    from harness.process_tools import load_process as _load_process
    from harness.process_tools import get_current_step as _get_current_step
    from harness.process_tools import complete_step as _complete_step
    from harness.process_registry import DEFAULT_REGISTRY as _concept_registry
    def list_processes(): return _list_processes(_concept_registry)
    def load_process(concept_id): return _load_process(concept_id, harness_state().task_graph, _concept_registry)
    def get_current_step(): return _get_current_step(harness_state().task_graph)
    def complete_step(step_id): return _complete_step(step_id, harness_state().task_graph)
except ImportError:
    pass

`

/** The before_kickoff callback that gives a run its harness state. */
const START_RUN = `def _start_run(inputs):
    _new_harness_state()
    return inputs

`

/** As START_RUN, in hybrid mode, whose first Python steps run when the module is loaded. */
const START_HYBRID_RUN = `_harness_kicked = False


def _start_run(inputs):
    global _harness_kicked
    # the Python steps that ran when this module was loaded belong to the first run
    if _harness_kicked:
        _new_harness_state()
    else:
        _harness_var.set(harness_state())
    _harness_kicked = True
    return inputs

`

/** In hybrid mode, where the other tasks are plain Tasks: one that passes the action gate before it asks a model. */
const GATED_TASK = `class _GatedTask(Task):
    gate_node: str = ''

    def execute_sync(self, agent=None, context=None, tools=None):
        _check_action(self.gate_node)
        return super().execute_sync(agent, context, tools)

    def execute_async(self, agent=None, context=None, tools=None):
        _check_action(self.gate_node)
        return super().execute_async(agent, context, tools)

`

/** The node-service preamble: the client's functions, and a run that starts with each kickoff. */
const SERVICE_PREAMBLE = `# ─── Harness state (node service) ────────────────────────────────────────────
${svc.SERVICE_IMPORT}

# One run in the node service for each kickoff; keep HARNESS_RUN_ID the same to find a run again.
def _new_harness_state():
    return _harness_new_run()


`

const SERVICE_START_HYBRID_RUN = `_harness_kicked = False


def _start_run(inputs):
    global _harness_kicked
    # the Python steps that ran when this module was loaded belong to the first run
    if _harness_kicked:
        _new_harness_state()
    else:
        _harness_run_id()
    _harness_kicked = True
    return inputs

`

/** The harness state of a run, and in a flow with a control_state node the gate its tasks and steps pass. */
function harnessSection(nodes: Node[], hybrid: boolean): string {
  const service = svc.serviceMode()
  const parts = service ? [SERVICE_PREAMBLE, hybrid ? SERVICE_START_HYBRID_RUN : START_RUN] : [HARNESS_PREAMBLE, hybrid ? START_HYBRID_RUN : START_RUN]
  if (wiring.hasControlState(nodes)) {
    parts.push(service ? svc.serviceActionGate('node_id: str', 'None') : wiring.actionGate('node_id: str', 'harness_state()'))
    if (hybrid) parts.push(GATED_TASK)
    else {
      // every task asks a model or acts, apart from the Python steps that only move or read values
      const free = (n: Node) => ['input', 'output', 'annotation', 'parallel_fork', 'condition', 'control_state'].includes(n.type) || (n.type === 'transform' && !isFnRefTransform(n))
      parts.push(`# the nodes whose task passes the gate\n_ACTS = frozenset(${repr(nodes.filter((n) => !free(n)).map((n) => n.id))})\n`)
    }
  }
  return parts.join('')
}

/** A control_state node, carried out in Python as in the other exports: a function of the state, over the run's harness. */
function controlStateFunction(spec: RawSpec, node: Node): string[] {
  dictOrEmpty(get(node, 'harness_config', null), 'node.harness_config')
  const inputKey = get<unknown>(dictOrEmpty(get(spec, 'harness_meta', null), 'spec.harness_meta'), 'input_key', 'input')
  const core = harnessNodes.controlState(node, 'diagnostics', 'world_model')
  const service = svc.serviceMode()
  const body = service
    ? svc.serviceBody(node, { run: 'None', inputKey, appends: false, model: null, checkpointed: false })
    : wiring.harnessBody(node, { core, inputKey, appends: false, repr })
  const lines = body.split('\n').map((line) => (line ? `    ${line}` : ''))
  while (lines[lines.length - 1] === '') lines.pop()
  return [`def _harness_node_${safeId(node.id)}(state: dict) -> dict:`, ...(service ? [] : ['    _harness_state = harness_state()']), ...lines, '']
}

function header(spec: RawSpec): string {
  const name = str(get(spec, 'name', get(spec, 'id', 'unknown')))
  const fid = str(get(spec, 'id', 'unknown'))
  const nc = get<unknown[]>(spec, 'nodes', []).length
  const ec = get<unknown[]>(spec, 'edges', []).length
  return `"""
CrewAI code generated by buildaharness-adapter v${ADAPTER_VERSION}
Flow   : ${name}  (${fid})
Nodes  : ${nc}  |  Edges: ${ec}
Requires: crewai${CREWAI_MIN}
"""

from crewai import Agent, Task, Crew, Process, LLM
from crewai.tools import BaseTool
import os
# crewai 1.x: ShortTermMemory/LongTermMemory/EntityMemory/UserMemory were
# removed.  Enable memory via Crew(memory=True); see gen_crew() below.


def _make_llm(model: str, temperature: float = None, max_tokens: int = None):
    """Return an LLM object with Ollama routing when OPENAI_BASE_URL is set, else model string.
    A temperature or token limit asked for needs an LLM object, so it is made without the base URL too."""
    _base_url = os.environ.get("OPENAI_BASE_URL", "")
    _api_key  = os.environ.get("OPENAI_API_KEY", "")
    _extra = {}
    if temperature is not None:
        _extra["temperature"] = temperature
    if max_tokens is not None:
        _extra["max_tokens"] = max_tokens
    if _base_url:
        return LLM(model=model, base_url=_base_url, api_key=_api_key or "ollama", timeout=300, **_extra)
    if _extra and model:
        return LLM(model=model, **_extra)
    return model or None
# _inputs is injected into this namespace by run_api before exec().
# The try/except guard preserves the injected value; standalone runs fall back to {}.
# _sub() resolves {key} placeholders (produced by crewai_template from {{$.state.key}})
# at task-creation time so the LLM never sees an unresolved placeholder.
try:
    _inputs
except NameError:
    _inputs = {}

def _sub(s: str) -> str:
    if not s or '{' not in s:
        return s
    for _k, _v in _inputs.items():
        s = s.replace('{' + _k + '}', str(_v))
    # Remove any remaining unresolved {key} placeholders — these come from
    # intermediate state fields (e.g. formatted_context, retrieved_chunks)
    # that are populated mid-run and are not available at crew.kickoff() time.
    import re as _re2
    s = _re2.sub('[{][a-zA-Z_][a-zA-Z0-9_]*[}]', '', s)
    return s
`
}

/** Built-in tools: tool id → [import line, the code that defines it]. */
const BUILTIN_TOOLS = new Map<string, [string, string]>([
  ['web_search', [
    'from ddgs import DDGS as _DDGS',
    [
      'class _WebSearchTool(BaseTool):',
      '    name: str = "web_search"',
      '    description: str = "Search the web for recent information on a topic"',
      '    def _run(self, query: str) -> str:',
      '        results = _DDGS().text(query, max_results=5)',
      "        parts = [r.get('title', '') + ': ' + r.get('body', '') for r in (results or [])]",
      "        return '\\n'.join(parts) or 'No results.'",
      'web_search = _WebSearchTool()',
    ].join('\n'),
  ]],
])

const PY_TYPES = new Map<unknown, string>([
  ['string', 'str'],
  ['integer', 'int'],
  ['number', 'float'],
  ['boolean', 'bool'],
])

/** A source=local tool with tool_ref 'module:function': [import lines, body lines]. */
function localTool(tid: string, tool: Dict): [string[], string[]] {
  const [modulePart, run] = fnRefParts(text(get(tool, 'tool_ref', ''), 'tool.tool_ref'), 'run')
  const module = str(modulePart)
  const vid = safeId(tid)
  const instance = varName(tid)
  const clsName = `_${capitalize(vid)}Tool`
  const desc = get<unknown>(tool, 'description', tid)
  const inputSchema = dictOrEmpty(get(tool, 'input_schema', null), 'tool.input_schema')

  const imports: string[] = []
  const body: string[] = []

  if (truthy(inputSchema)) {
    const schemaCls = `_${capitalize(vid)}Input`
    imports.push('from pydantic import BaseModel as _BM', 'from typing import Optional as _Opt, List as _List')
    body.push(`class ${schemaCls}(_BM):`)
    // _run is called by keyword; the arguments with a default have to come last
    const required: string[] = []
    const optional: string[] = []
    const fieldNames = Object.keys(inputSchema)
    for (const [fname, definition] of Object.entries(inputSchema)) {
      const fdef: Dict = isDict(definition) ? definition : {}
      const ftype = get<unknown>(fdef, 'type', 'string')
      if (ftype === 'array') {
        const itemType = get<unknown>(dictOrEmpty(get(fdef, 'items', null), 'input_schema items'), 'type', 'string')
        const item_t = PY_TYPES.get(key(itemType, 'input_schema items.type')) ?? 'str'
        body.push(`    ${fname}: _Opt[_List[${item_t}]] = None`)
        optional.push(`${fname}=None`)
      } else {
        const py_t = PY_TYPES.get(key(ftype, 'input_schema type')) ?? 'str'
        body.push(`    ${fname}: ${py_t}`)
        required.push(fname)
      }
    }
    const kwExpr = '{' + fieldNames.map((f) => `${repr(f)}: ${f}`).join(', ') + '}'
    body.push(
      `class ${clsName}(BaseTool):`,
      `    name: str = ${repr(tid)}`,
      `    description: str = ${repr(desc)}`,
      `    args_schema: type[_BM] = ${schemaCls}`,
      `    def _run(self, ${[...required, ...optional].join(', ')}) -> str:`,
      '        import json as _json',
      `        from ${module} import ${run} as _fn`,
      `        _kw = ${kwExpr}`,
      '        return _json.dumps(_fn(**{k: v for k, v in _kw.items() if v is not None}))',
      `${instance} = ${clsName}()`,
    )
  } else {
    body.push(
      `class ${clsName}(BaseTool):`,
      `    name: str = ${repr(tid)}`,
      `    description: str = ${repr(desc)}`,
      '    def _run(self, query: str) -> str:',
      '        import json as _json',
      `        from ${module} import ${run} as _fn`,
      '        return _json.dumps(_fn(query))',
      `${instance} = ${clsName}()`,
    )
  }
  return [imports, body]
}

/** The memory stores as [id, definition] pairs; every definition has to be an object. */
const memoryStores = (spec: RawSpec): [string, Dict][] =>
  Object.entries(dictOrEmpty(get(spec, 'memory_stores', null), 'spec.memory_stores')).map(([id, store]) => [id, dict(store, 'a memory store')])

const qdrantStores = (spec: RawSpec) => memoryStores(spec).filter(([, store]) => get(store, 'backend', null) === 'qdrant')

/** A BaseTool subclass for every Qdrant-backed memory store. */
function qdrantTools(spec: RawSpec): string {
  const lines: string[] = ['from qdrant_client import QdrantClient as _QdrantClient', 'from langchain_openai import OpenAIEmbeddings as _OAIEmb', '']
  for (const [store_id, store] of qdrantStores(spec)) {
    const emb_model = get<unknown>(store, 'embedding_model', 'nomic-embed-text')
    const top_k = get<unknown>(store, 'top_k', 5)
    const clsName = `_${capitalize(safeId(store_id))}SearchTool`
    const inst_name = `${safeId(store_id)}_search_tool`
    lines.push(
      `class ${clsName}(BaseTool):`,
      `    name: str = "${str(store_id)}_search"`,
      `    description: str = "Semantic search over the ${str(store_id)} knowledge base. Input: a plain-text query string."`,
      '    def _run(self, query: str) -> str:',
      "        _base = os.environ.get('EMBED_BASE_URL') or os.environ.get('OPENAI_BASE_URL', '')",
      "        _key  = os.environ.get('OPENAI_API_KEY', 'ollama')",
      `        _emb  = _OAIEmb(model=${repr(emb_model)}, base_url=_base or None, api_key=_key)`,
      '        _vec  = _emb.embed_query(query)',
      "        _cli  = _QdrantClient(url=os.environ.get('QDRANT_URL', 'http://localhost:6333'))",
      '        try:',
      '            # qdrant-client 1.x: search() removed; use query_points()',
      `            _res = _cli.query_points(collection_name=${repr(store_id)}, query=_vec,`,
      `                                     limit=${str(top_k)}, with_payload=True)`,
      '            _hits = _res.points',
      '        except Exception as _e:',
      '            _s = str(_e)',
      "            if getattr(_e, 'status_code', None) == 404 or \"doesn't exist\" in _s or 'Not found' in _s:",
      "                return 'No relevant results found.'",
      '            raise',
      "        parts = [h.payload.get('text', '') for h in _hits if h.payload]",
      "        return '\\n\\n'.join(parts) or 'No relevant results found.'",
      '',
      `${inst_name} = ${clsName}()`,
      '',
    )
  }
  return lines.join('\n')
}

function tools(spec: RawSpec): string {
  const defined = get<unknown>(spec, 'tools', {})
  const hasQdrant = qdrantStores(spec).length > 0
  if (!truthy(defined) && !hasQdrant) return "# (no tools defined)\n"

  const imports: string[] = []
  const body: string[] = ['# ─── Tools ──────────────────────────────────────────────────────────────────', '']
  for (const [tid, definition] of Object.entries(dict(defined, 'spec.tools'))) {
    const tool = dict(definition, 'a tool')
    const vid = safeId(tid)
    const desc = get<unknown>(tool, 'description', tid)
    const ref = get<unknown>(tool, 'tool_ref', tid)
    const builtin = BUILTIN_TOOLS.get(tid)
    if (builtin) {
      const [importLine, instance] = builtin
      imports.push(importLine)
      body.push(`# tool_ref: ${str(ref)}`, instance, '')
    } else if (get(tool, 'source', null) === 'local' && contains(ref, ':', 'tool.tool_ref')) {
      const [localImports, localBody] = localTool(tid, tool)
      imports.push(...localImports)
      body.push(`# tool_ref: ${str(ref)} (local)`, ...localBody, '')
    } else {
      body.push(
        `# tool_ref: ${str(ref)}`,
        '# Stub — replace _run with real logic.',
        `class _${capitalize(vid)}Tool(BaseTool):`,
        `    name: str = ${repr(tid)}`,
        `    description: str = ${repr(desc)}`,
        '    def _run(self, query: str) -> str:',
        `        raise NotImplementedError(${repr(`Implement ${tid}`)})`,
        '',
        `${varName(tid)} = _${capitalize(vid)}Tool()`,
        '',
      )
    }
  }
  const prefix = hasQdrant ? qdrantTools(spec) : ''
  return prefix + [...imports, ...(imports.length ? [''] : []), ...body].join('\n')
}

function agents(spec: RawSpec): string {
  const defined = get<Node[]>(spec, 'agents', [])
  const toolIds = new Set<unknown>(Object.keys(dict(get(spec, 'tools', {}), 'spec.tools')))
  const modelDefault = get<unknown>(dictOrEmpty(get(spec, 'model_defaults', null), 'spec.model_defaults'), 'model', 'gpt-4o-mini')
  const qdrantInstances = qdrantStores(spec).map(([sid]) => `${safeId(sid)}_search_tool`)

  const lines: string[] = ['# ─── Agents ─────────────────────────────────────────────────────────────────', '']

  for (const a of defined) {
    const vid = varName(a.id)
    const role = get<unknown>(a, 'role', a.id)
    const backstory = get<unknown>(a, 'backstory', '')
    const goal = get<unknown>(a, 'goal', '')
    const model = get<unknown>(a, 'model', '')
    const agentTools = items(get(a, 'tools', []), 'agent.tools').filter((t) => toolIds.has(key(t, 'agent.tools')))
    const memory = get<unknown>(a, 'memory_config', {})
    const useMemory = truthy(memory) && Object.values(dict(memory, 'agent.memory_config')).some(truthy)
    const max_iter = get<unknown>(a, 'max_iter', 10)
    const allow_d = get<unknown>(a, 'allow_delegation', false)

    lines.push(`${vid} = Agent(`)
    lines.push(`    role=${repr(role)},`)
    lines.push(`    backstory=${repr(backstory)},`)
    lines.push(`    goal=${repr(goal)},`)
    const effective_model = truthy(model) ? model : modelDefault
    if (truthy(effective_model)) lines.push(`    llm=_make_llm(${repr(effective_model)}),`)
    if (agentTools.length) lines.push(`    tools=[${agentTools.map(varName).join(', ')}],`)
    if (useMemory) lines.push('    memory=True,')
    lines.push(`    max_iter=${str(max_iter)},`)
    lines.push(`    allow_delegation=${str(allow_d)},`)
    lines.push('    verbose=True,')
    lines.push(')')
    lines.push('')
  }

  lines.push(
    '# Generic executor for non-agent nodes (llm_call, tool_invoke, transform, etc.)',
    '# CREWAI_EXECUTOR_MODEL overrides the spec model for the executor only —',
    '# use a smaller/faster model (e.g. mistral) to speed up classification tasks.',
    "_executor_model = os.environ.get('CREWAI_EXECUTOR_MODEL') or " + repr(modelDefault),
    '_executor = Agent(',
    '    role="Executor",',
    '    backstory="A general-purpose executor that runs non-agent workflow steps.",',
    '    goal="Complete the assigned step accurately and concisely.",',
    '    llm=_make_llm(_executor_model),',
    '    max_iter=1,',
  )
  if (qdrantInstances.length) lines.push(`    tools=[${qdrantInstances.join(', ')}],`)
  lines.push('    verbose=False,', ')', '')
  return lines.join('\n')
}

/** Harness node types (packages/compiler/src/harness-nodes.ts) → the description of the Task that stands for one. */
const HARNESS_DESCRIPTIONS = new Map<string, (nid: string) => string>([
  ['gather_evidence', (nid) => `Execute gather_evidence harness node '${nid}': collect tool output into the evidence store.`],
  ['apply_tool_reliability', (nid) => `Execute apply_tool_reliability harness node '${nid}': cap evidence reliability by tool envelope.`],
  ['update_world_model', (nid) => `Execute update_world_model harness node '${nid}': integrate evidence and recompute belief health.`],
  ['world_model', (nid) => `Execute world_model harness node '${nid}': snapshot current world model for canvas display.`],
  ['hypothesis_set', (nid) => `Execute hypothesis_set harness node '${nid}': generate and score hypotheses from evidence.`],
  ['control_state', (nid) => `Execute control_state harness node '${nid}': resolve control state from diagnostics.`],
  ['task_graph_node', (nid) => `Execute task_graph_node harness node '${nid}': validate task graph and select next task.`],
  ['verification_gate', (nid) => `Execute verification_gate harness node '${nid}': run multi-layer verification on the result.`],
  ['recovery_node', (nid) => `Execute recovery_node harness node '${nid}': initialise recovery strategy state.`],
  ['evidence_store_node', (nid) => `Execute evidence_store_node harness node '${nid}': initialise evidence store and tool manifest.`],
  ['experience_store_node', (nid) => `Execute experience_store_node harness node '${nid}': warm-start from prior experience.`],
  ['reviewer_pass', (nid) => `Execute reviewer_pass harness node '${nid}': adversarial reviewer pass and propagation queue drain.`],
  ['process_concept', (nid) => `Execute process_concept harness node '${nid}': seed task graph from process concept.`],
])

/** A branch condition as the Python that _eval_cond runs. */
function pythonCondition(cond: Record<string, unknown>): string {
  const parsed = parseExpression(text(get(cond, 'expr', ''), 'condition.expr'))
  const lookup = (path: string) => `_resolve(${repr(path)})`
  if (!parsed) return 'True'
  if (parsed.kind !== 'path') return toPython(parsed, lookup)
  const lhs = lookup(parsed.text)
  const own = (name: string) => Object.prototype.hasOwnProperty.call(cond, name)
  // a path alone is compared with op and value; with neither, it is true when the value is
  if (!own('op') && !own('value')) return lhs
  const op = String(get(cond, 'op', 'eq'))
  const value = repr(get<unknown>(cond, 'value', ''))
  if (op === 'exists') return `${lhs} is not None`
  if (op === 'contains') return `${value} in (${lhs} or '')`
  const sign = ({ neq: '!=', gt: '>', gte: '>=', lt: '<', lte: '<=' } as Record<string, string>)[op] ?? '=='
  return `${lhs} ${sign} ${value}`
}

/** The field name at the end of a `$.state.<key>` expression. */
function lastSegment(expression: unknown, where: string): unknown {
  if (contains(expression, '.', where)) return text(expression, where).split('.').pop()
  return truthy(expression) ? expression : ''
}

/**
 * `crewTasks` collects the variables of the tasks, in order, `copies` those of copied agents, and `deferred` the hybrid steps that have to run after the
 * Crew, for postCrew(). `graph` is given for a flow whose code nodes are carried out by Python.
 */
function tasks(spec: RawSpec, sortedNodes: Node[], warnings: string[], hybrid: boolean, graph: Routing | null, crewTasks: string[], copies: string[], deferred: string[]): string {
  const agentIds = new Set<unknown>(get<Node[]>(spec, 'agents', []).map((a) => key(a.id, 'agent.id')))
  // CrewAI's manager runs every task of a hierarchical crew, and one agent cannot run two tasks at once
  const hierarchical = get(dictOrEmpty(get(spec, 'flow_config', null), 'spec.flow_config'), 'process_type', null) === 'hierarchical'
  const forked = parallelTargets(spec)
  const parallel = hierarchical ? new Set<unknown>() : forked
  if (hierarchical && forked.size && !hybrid) warnings.push('hierarchical process: the branches of a parallel_fork run one after another')
  const contexts = contextMap(get<any[]>(spec, 'edges', []))
  const outputs = outputKeyToNode(get<Node[]>(spec, 'nodes', []))
  const stores = () => dictOrEmpty(get(spec, 'memory_stores', null), 'spec.memory_stores')
  /** state key → the task whose answer it is, in a flow without Python steps. */
  const answers = new Map<string, string>()
  /** Ids of the nodes that have a task so far: only these can be another task's context. */
  const emitted = new Set<unknown>()
  const gated = wiring.hasControlState(get<Node[]>(spec, 'nodes', []))
  const taskClass = graph ? '_StateTask' : gated ? '_GatedTask' : 'Task'
  /** Agents already given an async task: an agent cannot run two at once, so the next such task gets a copy. */
  const busy = new Set<string>()
  const asyncAgent = (name: string, vid: string) => {
    if (!busy.has(name)) {
      busy.add(name)
      return name
    }
    const copy = `_agent_for_${vid}`
    lines.push(`${copy} = ${name}.copy()`)
    copies.push(copy)
    return copy
  }

  const lines: string[] = ['# ─── Tasks ──────────────────────────────────────────────────────────────────', '# Ordered by execution sequence (topological sort of spec edges).', '']

  // Hybrid steps run when the module is loaded, before the Crew. From the first fn_ref that follows the first agent_role
  // on, fn_refs, memory writes and conditions wait until the Crew has answered, so that each runs once and sees it.
  const firstAgent = sortedNodes.findIndex((n) => n.type === 'agent_role')
  let deferring = false

  /** After the last step of a loop, a task that runs the loop on. */
  const closeLoop = (last: Node | undefined) => {
    const at = graph && last ? graph.loops.findIndex((ids) => ids[ids.length - 1] === last.id) : -1
    if (!graph || at === -1) return
    const ids = graph.loops[at] as string[]
    const steps = ids.map((id) => `(${repr(id)}, ${emitted.has(id) ? `task_${safeId(id)}` : 'None'})`)
    const n = at + 1
    lines.push(`def _step_loop_${n}() -> str:`, `    return _loop([${steps.join(', ')}])`, '')
    lines.push(`_loop_task_${n} = _CodeTask(`, `    description=${repr(`loop through ${ids.map((id) => `'${id}'`).join(', ')} (Python)`)},`, "    expected_output='Python step.',", '    agent=_executor,', `    step=_step_loop_${n},`, ')', '')
    crewTasks.push(`_loop_task_${n}`)
  }

  for (const [index, node] of sortedNodes.entries()) {
    closeLoop(sortedNodes[index - 1])
    if (hybrid && firstAgent !== -1 && index > firstAgent && isFnRefTransform(node)) deferring = true
    /** Where this node's hybrid Python goes. */
    const python = (type: string): string[] => {
      if (!deferring) return lines
      lines.push(`# ${node.id} (${type}) — runs in _post_crew(), after the Crew`, '')
      deferred.push(`# ${node.id} (${type})`)
      return deferred
    }
    const ntype: string = node.type
    const nid: string = node.id
    const vid = safeId(nid)
    const context = contexts.get(nid) ?? []
    const open = (kind: string) => {
      lines.push(`task_${vid} = ${kind}(`)
      if (graph) lines.push(`    node_id=${repr(nid)},`)
      if (kind === '_GatedTask') lines.push(`    gate_node=${repr(nid)},`)
      crewTasks.push(`task_${vid}`)
      emitted.add(nid)
    }
    const isParallel = parallel.has(nid)

    if (ntype === 'input' || ntype === 'output' || ntype === 'annotation') {
      lines.push(`# '${nid}' (${ntype}) — no Task needed`)
      continue
    }

    if (ntype === 'parallel_fork') {
      const tgts = get<unknown>(node, 'targets', [])
      lines.push(`# parallel_fork '${nid}' — ${hierarchical ? 'branches run one after another (hierarchical process)' : 'downstream tasks have async_execution=True'}`)
      lines.push(`# targets: ${str(tgts)}`)
      lines.push('')
      continue
    }

    /** Explicit context_from edges, then what the templates mention. */
    const mergedContext = (): unknown[] => {
      const inferred = inferContext(node, outputs)
      const all = [...context, ...inferred.filter((c) => !context.includes(c))]
      return [...new Map(all.map((c) => [key(c, 'edge.context_from'), c])).values()].filter((c) => emitted.has(c))
    }
    const contextLine = (ids: unknown[]) => {
      const ctx_vars = ids.map((c) => `task_${safeId(c)}`).join(', ')
      return `    context=[${ctx_vars}],`
    }

    // a hybrid Python step that acts passes the gate first
    const gate = (out: string[]) => {
      if (gated) out.push(`_check_action(${repr(nid)})`)
    }

    // ── control_state: carried out in Python, so that a BLOCKED run stops ─
    if (ntype === 'control_state') {
      lines.push(...controlStateFunction(spec, node))
      if (hybrid) {
        python(ntype).push(`_flow_state.update(_harness_node_${vid}(_flow_state))`, '')
        continue
      }
      lines.push(`def _step_${vid}() -> str:`, `    return _set(_harness_node_${vid}(_flow_state))`, '')
      open('_CodeTask')
      lines.push(`    description=${repr(`${ntype} '${nid}' (Python)`)},`, "    expected_output='Python step.',", '    agent=_executor,', `    step=_step_${vid},`)
      const sources = mergedContext()
      if (sources.length) lines.push(contextLine(sources))
      lines.push(')', '')
      continue
    }

    // ── harness node types ───────────────────────────────────────────────
    const harness = HARNESS_DESCRIPTIONS.get(ntype)
    if (harness) {
      if (hybrid) {
        // Python no-ops: their state is threaded through _flow_state, no LLM call is needed
        lines.push(`# harness node: ${nid} (${ntype}) — Python no-op in hybrid mode`, '# (harness logic handled by pre/post-crew fn_ref transforms)', '')
        continue
      }
      const desc = harness(nid)
      const expected = `Harness ${ntype} node executed; state updated in _harness_state.`
      const merged = mergedContext()
      const agent = isParallel ? asyncAgent('_executor', vid) : '_executor'
      open(taskClass)
      lines.push(`    description=${repr(desc)},`)
      lines.push(`    expected_output=${repr(expected)},`)
      lines.push(`    agent=${agent},`)
      lines.push('    # harness node — executed via Python harness middleware')
      if (isParallel) lines.push('    async_execution=True,  # parallel_fork branch')
      if (merged.length) lines.push(contextLine(merged))
      lines.push(')')
      lines.push('')
      continue
    }

    const merged = mergedContext()

    // ── steps Python carries out ─────────────────────────────────────────
    if (graph && CODE_NODES.has(ntype)) {
      const body = stepBody(spec, node, graph, warnings)
      if (!body) {
        lines.push(`# '${nid}' (${ntype}) — nothing to carry out, no Task`, '')
        continue
      }
      lines.push(`def _step_${vid}() -> str:`, ...body.map((line) => `    ${line}`), '')
      open('_CodeTask')
      lines.push(`    description=${repr(`${ntype} '${nid}' (Python)`)},`, "    expected_output='Python step.',", '    agent=_executor,', `    step=_step_${vid},`)
      if (merged.length) lines.push(contextLine(merged))
      lines.push(')', '')
      continue
    }

    /** `template` and `stateKey`: the text to fill in from the state and where the answer goes (Python-step flows). */
    const emitTask = (description: unknown, expected_output: unknown, agentVar: string, extra: string[] = [], template: unknown = '', stateKey: unknown = '') => {
      const agent = isParallel && !hybrid ? asyncAgent(agentVar, vid) : agentVar
      if (!graph && typeof stateKey === 'string' && stateKey) answers.set(stateKey, `task_${vid}`)
      open(taskClass)
      if (graph && typeof template === 'string' && template.includes('{')) lines.push(`    template=${repr(template)},`)
      if (graph && truthy(stateKey)) lines.push(`    state_key=${repr(text(stateKey, 'an output key'))},`)
      // in hybrid mode _sub_state, which the fn_ref transforms have enriched
      const subFn = hybrid ? '_sub_state' : '_sub'
      const desc_expr = contains(description, '{', 'a task description') ? `${subFn}(${repr(description)})` : repr(description)
      lines.push(`    description=${desc_expr},`)
      lines.push(`    expected_output=${repr(expected_output)},`)
      lines.push(`    agent=${agent},`)
      if (isParallel && !hybrid) lines.push('    async_execution=True,  # parallel_fork branch')
      lines.push(...extra.map((ln) => `    ${ln}`))
      // in hybrid mode dependencies are threaded through _flow_state, not Task.context
      if (merged.length && !hybrid) lines.push(contextLine(merged))
      lines.push(')')
      lines.push('')
    }

    if (ntype === 'agent_role') {
      const cfg = dict(get(node, 'config', {}), 'node.config')
      const agent_ref = get<unknown>(cfg, 'agent_ref', '')
      const known = agentIds.has(key(agent_ref, 'config.agent_ref'))
      const agentVar = known ? varName(agent_ref) : '_executor'
      if (truthy(agent_ref) && !known) warnings.push(`agent_role '${nid}': agent_ref '${str(agent_ref)}' not in agents[]`)

      const taskDesc = crewaiTemplate(get(cfg, 'task_description', 'Execute agent task.'), 'config.task_description')
      const expected = get<unknown>(cfg, 'expected_output', 'Task result.')
      const out_field = get<unknown>(cfg, 'output_field', '')
      const humanInput = get<unknown>(cfg, 'tool_approval', 'auto') === 'human'

      const extra: string[] = []
      if (truthy(out_field) && !graph) extra.push(`# output_field=${repr(out_field)} — capture via callback or post-process`)
      if (humanInput) extra.push('human_input=True,  # tool_approval=human')
      emitTask(taskDesc, expected, agentVar, extra, get(cfg, 'task_description', ''), out_field)
      continue
    }

    if (ntype === 'agent_debate') {
      const cfg = dict(get(node, 'config', {}), 'node.config')
      const a_refs = get<unknown>(cfg, 'agents', [])
      const max_rounds = get<unknown>(cfg, 'max_rounds', 10)
      const out_field = get<unknown>(cfg, 'output_field', '')
      const a_vars = items(a_refs, 'config.agents')
        .filter((a) => agentIds.has(key(a, 'config.agents')))
        .map((a) => `[${varName(a)}]`)
        .join(' + ')
      lines.push(
        `# agent_debate '${nid}' — synthesised as an inner sequential Crew`,
        '# (CrewAI has no native GroupChat; production should use a loop)',
        `_debate_crew_${vid} = Crew(`,
        `    agents=${a_vars || '[]'},`,
        '    tasks=[],  # populate debate turn tasks at runtime',
        '    process=Process.sequential,',
        '    verbose=True,',
        `    # max_rounds=${str(max_rounds)}`,
        ')',
      )
      emitTask(`Orchestrate a ${str(max_rounds)}-round debate between agents ${str(a_refs)}.`, 'Debate transcript and verdict.' + storedIn(out_field, 'config.output_field'), '_executor', [`# invoke _debate_crew_${vid}.kickoff() inside the agent callback`], '', out_field)
      warnings.push(`agent_debate '${nid}': not carried out in a harness flow with fn_ref transforms, whose Python steps run when the module is loaded and after the Crew; a model is asked to stand in for the debate`)
      continue
    }

    if (ntype === 'hitl_breakpoint') {
      const prompt = get<unknown>(node, 'prompt', 'Please review and provide input.')
      const timeout_s = get<unknown>(node, 'timeout_seconds', 86400)
      const out_key = get<unknown>(node, 'output_key', '')
      if (hybrid) {
        // must not pause an automated run: only record that the flow passed here
        if (typeof prompt !== 'string' && !Array.isArray(prompt)) throw new SpecError('node.prompt must be text')
        const start = typeof prompt === 'string' ? Array.from(prompt).slice(0, 80).join('') : prompt.slice(0, 80)
        lines.push(`# hitl_breakpoint: ${nid} — flagged in _flow_state (hybrid, no console pause)`, `_flow_state.setdefault('_hitl_flags', []).append({'node': ${repr(nid)}, 'prompt': ${repr(start)}})`, '')
        continue
      }
      emitTask(prompt, 'Human reviewer decision.' + storedIn(out_key, 'node.output_key'), '_executor', ['human_input=True,  # hitl_breakpoint', `# timeout_seconds=${str(timeout_s)} — enforce at orchestration layer`], prompt)
      continue
    }

    if (ntype === 'llm_call') {
      const system = crewaiTemplate(get(node, 'system_prompt', ''), 'node.system_prompt')
      const prompt = crewaiTemplate(get(node, 'prompt_template', ''), 'node.prompt_template')
      const out_key = get<unknown>(node, 'output_key', '')
      const branch = dictOrEmpty(get(node, 'fail_branch', null), 'node.fail_branch')
      const desc = [system, prompt].filter(Boolean).join('\n\n') || 'Call LLM with configured prompt.'
      const extra: string[] = []
      const target = get<unknown>(branch, 'target', null)
      if (truthy(target)) {
        const retry = dictOrEmpty(get(branch, 'retry', null), 'fail_branch.retry')
        const max_a = get<unknown>(retry, 'max_attempts', 3)
        extra.push(`# fail_branch → target=${repr(target)}, max_attempts=${str(max_a)}`)
        extra.push(`# Use Task(max_retries=${str(max_a)}) or wrap crew.kickoff() in a try/except`)
        warnings.push(`llm_call '${nid}': fail_branch.target='${str(target)}' noted above`)
      }
      const written = [get(node, 'system_prompt', ''), get(node, 'prompt_template', '')].filter(Boolean).join('\n\n')
      emitTask(desc, 'LLM-generated text.' + storedIn(out_key, 'node.output_key'), '_executor', extra, written, out_key)
      continue
    }

    if (ntype === 'tool_invoke') {
      const tool_id = get<unknown>(node, 'tool_id', '')
      const tool_ref = truthy(tool_id) ? `[${varName(tool_id)}]` : '[]'
      const branch = dictOrEmpty(get(node, 'fail_branch', null), 'node.fail_branch')
      const extra: string[] = [`tools=${tool_ref},`]
      const target = get<unknown>(branch, 'target', null)
      if (truthy(target)) {
        const retry = dictOrEmpty(get(branch, 'retry', null), 'fail_branch.retry')
        const max_a = get<unknown>(retry, 'max_attempts', 3)
        extra.push(`# fail_branch → target=${repr(target)}, max_attempts=${str(max_a)}`)
        warnings.push(`tool_invoke '${nid}': fail_branch.target='${str(target)}' noted above`)
      }
      emitTask(`Invoke tool '${str(tool_id)}' with the current state inputs.`, 'Tool invocation result.', '_executor', extra)
      continue
    }

    // memory, transform and condition nodes reach this point in hybrid mode only, as do agent_debate and subgraph
    if (ntype === 'memory_read') {
      const store_id = get<unknown>(node, 'store_id', '')
      const retrieval_mode = get<unknown>(node, 'retrieval_mode', 'key_value')
      const declared = get<unknown>(node, 'output_key', '')
      const out_key = truthy(declared) ? declared : safeId(nid)
      const queryExpr = get<unknown>(node, 'query_expr', '')
      const backend = get<unknown>(entry(stores(), store_id, 'node.store_id'), 'backend', '')

      // read in Python, so that _flow_state is filled before the Crew runs
      const qkey = lastSegment(queryExpr, 'node.query_expr')
      gate(lines)
      if (retrieval_mode === 'semantic' && backend === 'qdrant') {
        const inst_name = `${safeId(store_id)}_search_tool`
        lines.push(`# memory_read: ${nid} → ${str(store_id)} (qdrant, semantic) [hybrid Python]`, 'try:', `    _q_${vid} = str(_flow_state.get(${repr(qkey)}, '') or '') if ${repr(qkey)} else ''`, `    if _q_${vid}:`, `        _flow_state[${repr(out_key)}] = ${inst_name}._run(_q_${vid})`, '    else:', `        _flow_state.setdefault(${repr(out_key)}, None)`, 'except Exception as _me:', "    _flow_state.setdefault('_fn_ref_errors', []).append(", `        f'memory_read:${nid} -> {type(_me).__name__}: {_me}')`, `    _flow_state.setdefault(${repr(out_key)}, None)`, '')
      } else if (backend === 'postgres') {
        lines.push(`# memory_read: ${nid} → ${str(store_id)} (postgres, key_value) [hybrid Python]`, `_flow_state.setdefault(${repr(out_key)}, _inputs.get(${repr(out_key)}) or None)`, '')
      } else if (backend === 'redis') {
        const key_suffix = truthy(qkey) ? qkey : 'session_id'
        lines.push(`# memory_read: ${nid} → ${str(store_id)} (redis, key_value) [hybrid Python]`, 'try:', '    import redis as _redis_mod, json as _rjson', "    _redis_r = _redis_mod.from_url(os.environ.get('REDIS_URL', 'redis://localhost:6379'))", `    _rkey_${vid} = str(_flow_state.get(${repr(key_suffix)}, '') or '')`, `    _rval_${vid} = _redis_r.get(f'profile:{_rkey_${vid}}') if _rkey_${vid} else None`, `    _flow_state[${repr(out_key)}] = _rjson.loads(_rval_${vid}) if _rval_${vid} else None`, 'except Exception as _me:', "    _flow_state.setdefault('_fn_ref_errors', []).append(", `        f'memory_read:${nid} -> {type(_me).__name__}: {_me}')`, `    _flow_state.setdefault(${repr(out_key)}, None)`, '')
      } else {
        lines.push(`# memory_read: ${nid} → ${str(store_id)} (${str(backend)}, ${str(retrieval_mode)}) [hybrid stub]`, `_flow_state.setdefault(${repr(out_key)}, None)`, '')
      }
      continue
    }

    if (ntype === 'memory_write') {
      const store_id = get<unknown>(node, 'store_id', '')
      const key_expr = get<unknown>(node, 'key_expr', '')
      const val_expr = get<unknown>(node, 'value_expr', '')
      const backend = get<unknown>(entry(stores(), store_id, 'node.store_id'), 'backend', '')
      const write_mode = get<unknown>(node, 'write_mode', 'upsert')

      const kkey = lastSegment(key_expr, 'node.key_expr')
      const vkey = lastSegment(val_expr, 'node.value_expr')
      const out = python(ntype)
      gate(out)
      if (backend === 'redis') {
        out.push(`# memory_write: ${nid} → ${str(store_id)} (redis, ${str(write_mode)}) [hybrid Python]`, 'try:', '    import redis as _redis_mod, json as _wjson', "    _redis_w = _redis_mod.from_url(os.environ.get('REDIS_URL', 'redis://localhost:6379'))", `    _wkey_${vid} = str(_flow_state.get(${repr(kkey)}, '') or '') if ${repr(kkey)} else ''`, `    _wval_${vid} = _flow_state.get(${repr(vkey)})`, `    if _wkey_${vid} and _wval_${vid} is not None:`, `        _redis_w.set(f'profile:{_wkey_${vid}}', _wjson.dumps(_wval_${vid}, default=str))`, "        _flow_state.setdefault('_memory_write_log', []).append(", `            {'store': ${repr(store_id)}, 'key': _wkey_${vid}, 'status': 'written'})`, 'except Exception as _me:', "    _flow_state.setdefault('_fn_ref_errors', []).append(", `        f'memory_write:${nid} -> {type(_me).__name__}: {_me}')`, '')
      } else {
        // Postgres and others: run_api's output handler takes the snapshot from _flow_state
        out.push(`# memory_write: ${nid} → ${str(store_id)} (${str(backend)}, ${str(write_mode)}) [hybrid Python]`, '# session_snapshot persists via cross-turn state injection', "_flow_state.setdefault('_memory_write_log', []).append(", `    {'store': ${repr(store_id)}, 'key': _flow_state.get(${repr(kkey)}), 'status': 'captured'})`, '')
      }
      continue
    }

    if (ntype === 'transform') {
      const mode = get<unknown>(node, 'mode', 'mapping')
      const fn_ref = get<unknown>(node, 'fn_ref', '')
      const mapping = get<unknown>(node, 'mapping', [])
      const isFnRef = mode === 'fn_ref' && truthy(fn_ref)
      if (hybrid && isFnRef) {
        // Python, not an LLM task: it runs at exec() time, before the tasks resolve their placeholders
        const parts = fnRefParts(fn_ref)
        const out = python(ntype)
        gate(out)
        out.push(`# transform fn_ref: ${str(fn_ref)} (Python, hybrid mode)`, `_fn_ref(${repr(parts[0])}, ${repr(parts[1])})`, '')
        continue
      }
      let desc: string
      if (isFnRef) desc = `Transform state using function ref '${str(fn_ref)}'.`
      else if (truthy(mapping)) {
        if (!Array.isArray(mapping)) throw new SpecError('node.mapping must be a list')
        const pairs = mapping
          .slice(0, 4)
          .map((pair) => dict(pair, 'a mapping entry'))
          .map((m) => `${str(get(m, 'from', ''))}→${str(get(m, 'to', ''))}`)
          .join('; ')
        desc = `Map state fields: ${pairs}.`
      } else desc = 'Transform the current state.'
      emitTask(desc, 'Transformed state fields populated.', '_executor')
      continue
    }

    if (ntype === 'condition') {
      const branches = items(get(node, 'branches', []), 'node.branches')
      const def_target = get<unknown>(node, 'default_target', '')
      // evaluated in Python; later steps read the route from _flow_state
      const out = python(ntype)
      out.push(`# condition: ${nid} (Python evaluation, hybrid mode)`)
      for (const branch of branches) {
        const b = dict(branch, 'a branch')
        const cond = dict(get(b, 'condition', {}), 'branch.condition')
        const expr = get<unknown>(cond, 'expr', '')
        const target = get<unknown>(b, 'target', '')
        if (truthy(expr)) out.push(`if _eval_cond(${repr(pythonCondition(cond))}):`, `    _flow_state['_route_${vid}'] = ${repr(target)}`)
      }
      if (truthy(def_target)) out.push(`if '_route_${vid}' not in _flow_state:`, `    _flow_state['_route_${vid}'] = ${repr(def_target)}`)
      out.push('')
      continue
    }

    if (ntype === 'parallel_join') {
      if (hybrid) {
        lines.push(`# parallel_join: ${nid} — branches already merged in _flow_state (hybrid mode)`, '')
        continue
      }
      const wait_for = get<unknown>(node, 'wait_for', 'all')
      const reducer = get<unknown>(node, 'join_reducer', 'merge')
      emitTask(`Collect and merge parallel branch results (wait_for=${str(wait_for)}, reducer=${str(reducer)}).`, 'Merged state from all parallel branches.', '_executor')
      continue
    }

    if (ntype === 'subgraph') {
      const flow_ref = get<unknown>(node, 'flow_ref', '')
      emitTask(`Execute subgraph '${str(flow_ref)}' with the current state inputs.`, 'Subgraph execution result.', '_executor', [`# Load and kickoff a nested Crew for flow_ref='${str(flow_ref)}'`])
      warnings.push(`subgraph '${nid}': not carried out in a harness flow with fn_ref transforms, whose Python steps run when the module is loaded and after the Crew; a model is asked to stand in for flow_ref='${str(flow_ref)}'`)
      continue
    }

    warnings.push(`Unknown node type '${ntype}' for '${nid}' — stub task emitted`)
    emitTask(`Execute ${ntype} node '${nid}'.`, 'Result.', '_executor')
  }
  closeLoop(sortedNodes[sortedNodes.length - 1])
  if (answers.size) {
    lines.push('', '# state key → its task: read by a flow that runs this one as a subgraph', `_output_tasks = {${[...answers].map(([name, task]) => `${repr(name)}: ${task}`).join(', ')}}`, '')
  }

  return lines.join('\n')
}

const PROCESSES = new Map<unknown, string>([
  ['sequential', 'Process.sequential'],
  ['hierarchical', 'Process.hierarchical'],
  ['consensual', 'Process.sequential'], // no direct equivalent
])

function crewAndKickoff(spec: RawSpec, crewTasks: string[], copies: string[], hybrid: boolean, stepped: boolean, harnessed: boolean, post: string): string {
  const agentIds = new Set<unknown>(get<Node[]>(spec, 'agents', []).map((a) => key(a.id, 'agent.id')))
  const flowConfig = dict(get(spec, 'flow_config', {}), 'spec.flow_config')
  const processType = get<unknown>(flowConfig, 'process_type', 'sequential')
  const managerRef = get<unknown>(flowConfig, 'manager_agent_ref', '')
  const checkpoint = get<unknown>(flowConfig, 'checkpoint', {})
  const telemetry = get<unknown>(flowConfig, 'telemetry', {})
  const process_val = PROCESSES.get(key(processType, 'flow_config.process_type')) ?? 'Process.sequential'

  const manager = processType === 'hierarchical' && agentIds.has(key(managerRef, 'flow_config.manager_agent_ref')) ? varName(managerRef) : null
  // CrewAI refuses a manager that is also one of the agents
  const agentVars = [...get<Node[]>(spec, 'agents', []).map((a) => varName(a.id)), '_executor', ...copies].filter((a) => a !== manager)

  const lines: string[] = ['', '# ─── Crew ───────────────────────────────────────────────────────────────────', '', 'crew = Crew(', `    agents=[${agentVars.join(', ')}],`, `    tasks=[${crewTasks.join(', ')}],`, `    process=${process_val},`]
  if (manager) lines.push(`    manager_agent=${manager},`)
  else if (processType === 'hierarchical') lines.push('    manager_llm=_make_llm(_executor_model),  # no manager_agent_ref: CrewAI makes a manager')
  if (processType === 'consensual') lines.push('    # process_type=consensual → no direct equivalent; using sequential')

  // hybrid mode: no CrewAI memory or tracing, which need OpenAI; state is in _flow_state
  if (!hybrid) {
    const saved = dict(checkpoint, 'flow_config.checkpoint')
    const checkpointed = truthy(get(saved, 'enabled', null))
    if (checkpointed) {
      const backend = get<unknown>(saved, 'backend', 'memory')
      lines.push(`    memory=True,  # checkpoint.backend=${str(backend)}`)
    }
    const traced = dict(telemetry, 'flow_config.telemetry')
    if (truthy(get(traced, 'enabled', null))) {
      const provider = get<unknown>(traced, 'provider', '')
      lines.push(`    # telemetry.provider=${repr(provider)}`)
      if (provider === 'langfuse') lines.push('    # set CREWAI_TRACING_ENABLED=true or tracing=True below for Langfuse traces')
      lines.push('    tracing=True,  # telemetry.enabled=true in spec')
    }
  } else {
    lines.push('    # memory/tracing disabled in hybrid mode (state via _flow_state; Langfuse via adapter)')
  }

  const before = [...(harnessed ? ['_start_run'] : []), ...(stepped ? ['_before_kickoff'] : [])]
  if (before.length) lines.push(`    before_kickoff_callbacks=[${before.join(', ')}],`)
  if (stepped) lines.push('    after_kickoff_callbacks=[_after_kickoff],')
  lines.push('    verbose=True,', ')', '')

  // example kickoff inputs from state_schema.required
  const stateSchema = dict(get(spec, 'state_schema', {}), 'spec.state_schema')
  const required = items(get(stateSchema, 'required', []), 'state_schema.required')
  const properties = get<unknown>(stateSchema, 'properties', {})
  // field → [its name as first written, example]; a Map keeps a repeated name in its first place
  const examples = new Map<unknown, [unknown, string]>()
  for (const f of required) {
    const id = key(f, 'state_schema.required')
    const property = entry(dict(properties, 'state_schema.properties'), f, 'state_schema.required')
    // of a list of types, the first that is not null, as the API's initial state does
    const type = get<unknown>(property, 'type', 'str')
    const named = Array.isArray(type) ? (type.find((t) => t !== 'null') ?? 'null') : type
    examples.set(id, [examples.get(id)?.[0] ?? f, `<${str(named)}>`])
  }
  const example = '{' + [...examples.values()].map(([f, v]) => `${repr(f)}: ${repr(v)}`).join(', ') + '}'

  if (post) lines.push('', post)
  lines.push('', '# ─── Kickoff ─────────────────────────────────────────────────────────────────', '', "if __name__ == '__main__':", '    result = crew.kickoff(', `        inputs=${examples.size ? example : '{}'},`, '    )')
  if (post) lines.push('    _post_crew(str(result))')
  lines.push('    print(result)')
  return lines.join('\n')
}

/** The _post_crew() function: the hybrid steps that tasks() held back until the Crew has answered. */
function postCrew(sortedNodes: Node[], deferred: string[]): string {
  if (!deferred.length) return ''
  const agent_vid = safeId(sortedNodes.find((n) => n.type === 'agent_role').id)
  const lines: string[] = [
    '# ─── Post-crew steps ──────────────────────────────────────────────────────',
    '# Called by _run_crewai after crew.kickoff() to execute post-agent Python logic.',
    '',
    'def _post_crew(crew_response: str) -> None:',
    '    """Promote crew output to response_draft and run the steps that follow the agent."""',
    '    global _flow_state',
    "    # Prefer the agent_role task's raw output over the crew's last-task output",
    '    try:',
    `        _at = task_${agent_vid}`,
    "        if hasattr(_at, 'output') and _at.output:",
    "            _raw = getattr(_at.output, 'raw', None) or str(_at.output)",
    '            if _raw:',
    '                crew_response = _raw',
    '    except (NameError, AttributeError):',
    '        pass',
    "    if not _flow_state.get('response_draft'):",
    "        _flow_state['response_draft'] = crew_response",
  ]
  lines.push(...deferred.map((line) => (line ? `    ${line}` : line)))
  lines.push('')
  return lines.join('\n')
}

// ─── Public API ───────────────────────────────────────────────────────────────

export function compileCrewAI(input: RawSpec, options: svc.HarnessOptions = {}): CompileResult {
  return svc.withHarnessMode(options.harnessNodes, () => compileCrewAIIn(input))
}

function compileCrewAIIn(input: RawSpec): CompileResult {
  checkShape(input)
  if (svc.serviceMode()) svc.checkServiceSupported(input)
  const spec = prepareForCodegen(svc.serviceMode() ? svc.forService(input) : input)
  const warnings: string[] = []
  const nodes = get<Node[]>(spec, 'nodes', [])
  const edges = get<any[]>(spec, 'edges', [])
  if (!truthy(nodes)) return { code: "# Empty spec — no nodes to compile.\n", warnings: [] }

  const harnessEnabled = harnessMetaEnabled(spec)
  // Hybrid mode (fn_ref transforms run as Python beside the CrewAI tasks) only for harness flows that have them.
  const hybrid = harnessEnabled && hasFnRefs(spec)
  if (hybrid && nodes.some((n) => n.type === 'registered_node' || n.type === 'map_nodes')) {
    throw new SpecError('registered_node and map_nodes cannot be exported to CrewAI in a harness flow that also uses fn_ref transforms')
  }
  // a control_state node is a Python step too, and a flow that has one needs the harness state whatever harness_meta says
  const gated = wiring.hasControlState(nodes)
  const harnessed = harnessEnabled || gated
  const stepped = !hybrid && (gated || nodes.some((n) => CODE_NODES.has(n.type)))
  let sortedNodes = topoSort(nodes, edges)

  // built in the Python's order, so that bad input fails at the same place
  const head = header(spec)
  const toolSection = tools(spec)
  const agentSection = agents(spec)
  const graph = stepped ? routing(spec, warnings) : null
  if (graph) sortedNodes = graph.order
  const crewTasks: string[] = []
  const copies: string[] = []
  const deferred: string[] = []
  const taskSection = tasks(spec, sortedNodes, warnings, hybrid, graph, crewTasks, copies, deferred)
  const crewSection = crewAndKickoff(spec, crewTasks, copies, hybrid, stepped, harnessed, postCrew(sortedNodes, deferred))
  const stateHeader = hybrid ? STATE_HEADER : graph ? stepHeader(spec, graph) : ''

  const code = [head, harnessed ? harnessSection(nodes, hybrid) : '', stateHeader, toolSection, agentSection, taskSection, crewSection]
    .filter(Boolean)
    .join('\n\n')
  return { code, warnings }
}
