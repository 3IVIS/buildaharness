// @vitest-environment node
// The compiler must generate exactly the golden files.
import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { SpecError } from './check-shape'
import { compileCrewAI } from './crewai'
import type { RawSpec } from './types'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..')
const flows = ['flows', 'packages/compiler/fixtures/flows'].flatMap((dir) =>
  readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.json')).map((f) => ({ name: f.replace(/\.json$/, ''), path: join(ROOT, dir, f) })),
)

describe('CrewAI output matches the golden files', () => {
  it('has a flow for every golden file', () => {
    const goldens = readdirSync(join(ROOT, 'packages/compiler/fixtures/golden/crewai')).map((f) => f.replace(/\.py\.golden$/, ''))
    expect(flows.map((f) => f.name).sort()).toEqual(goldens.sort())
  })

  it.each(flows)('$name', ({ name, path }) => {
    const golden = readFileSync(join(ROOT, 'packages/compiler/fixtures/golden/crewai', `${name}.py.golden`), 'utf8')
    expect(compileCrewAI(JSON.parse(readFileSync(path, 'utf8'))).code).toBe(golden)
  })
})

// Branches the golden flows do not reach. The expected hashes and warnings were first produced by the Python compiler
// (compile_crewai) from the same specs and change with intended changes; the snippets show what each case is about.
const CASES: { name: string; spec: RawSpec; sha256: string; warnings: string[]; snippets: string[] }[] = [
  {
    name: "hybrid mode: fn_refs, memory, conditions, joins, breakpoints and the post-crew transforms",
    spec: {"id": "h", "harness_meta": {"enabled": true}, "memory_stores": {"kb-1": {"backend": "qdrant", "embedding_model": "embed", "top_k": 3}, "pg": {"backend": "postgres"}, "rd": {"backend": "redis"}, "mem": {"backend": "memory"}}, "agents": [{"id": "Senior Writer"}], "nodes": [{"id": "load", "type": "transform", "mode": "fn_ref", "fn_ref": "pkg.mod:load"}, {"id": "fork", "type": "parallel_fork", "targets": ["read-q", "read-p"]}, {"id": "read-q", "type": "memory_read", "store_id": "kb-1", "retrieval_mode": "semantic", "query_expr": "$.state.question", "output_key": "chunks"}, {"id": "read-p", "type": "memory_read", "store_id": "pg", "query_expr": "session"}, {"id": "read-r", "type": "memory_read", "store_id": "rd", "output_key": "profile"}, {"id": "read-m", "type": "memory_read", "store_id": "mem", "query_expr": "$.state.k"}, {"id": "join", "type": "parallel_join"}, {"id": "world", "type": "world_model"}, {"id": "route", "type": "condition", "branches": [{"condition": {"expr": "$.state.a == 'x' && true"}, "target": "ask"}, {"target": "agent"}], "default_target": "agent"}, {"id": "ask", "type": "hitl_breakpoint", "prompt": "Approve\u00a0this? 🎉 Approve\u00a0this? 🎉 Approve\u00a0this? 🎉 Approve\u00a0this? 🎉 Approve\u00a0this? 🎉 Approve\u00a0this? 🎉 Approve\u00a0this? 🎉 Approve\u00a0this? 🎉 it's \"done\"\n"}, {"id": "agent", "type": "agent_role", "config": {"agent_ref": "Senior Writer", "task_description": "Use {{$.state.chunks}}", "output_field": "draft"}}, {"id": "after", "type": "transform", "mode": "fn_ref", "fn_ref": "post"}, {"id": "save-r", "type": "memory_write", "store_id": "rd", "key_expr": "$.state.user", "value_expr": "$.state.profile"}, {"id": "save-p", "type": "memory_write", "store_id": "pg", "key_expr": "session", "tier": "long"}, {"id": "llm", "type": "llm_call", "prompt_template": "Sum up {{$.state.draft}}"}], "edges": [{"from": "load", "to": "fork"}, {"from": "fork", "to": "read-q"}, {"from": "read-q", "to": "read-p"}, {"from": "read-p", "to": "read-r"}, {"from": "read-r", "to": "read-m"}, {"from": "read-m", "to": "join"}, {"from": "join", "to": "world"}, {"from": "world", "to": "route"}, {"from": "route", "to": "ask"}, {"from": "ask", "to": "agent"}, {"from": "agent", "to": "after"}, {"from": "after", "to": "save-r"}, {"from": "save-r", "to": "save-p"}, {"from": "save-p", "to": "llm"}]},
    sha256: "fc2e91a26a572ae2e0275f5cebca13945809ddb1bd8427580971efc7c7ce6ee5",
    warnings: [],
    snippets: ["def _post_crew(crew_response: str) -> None:", "_fn_ref('post', 'transform')", "    # transform fn_ref: post (Python, hybrid mode)", "_flow_state['_route_route'] = 'ask'", "[hybrid stub]", "(redis, upsert) [hybrid Python]", "_q_read_q", "tasks=[task_agent, task_llm],"],
  },
  {
    name: "hybrid mode without an agent has no post-crew function",
    spec: {"harness_meta": {"enabled": true}, "nodes": [{"id": "t", "type": "transform", "mode": "fn_ref", "fn_ref": "a:b"}]},
    sha256: "2e2dad788a90e376ad4598a92bbeba8c1ef97c4f55e4318d02f65311fc7b60cf",
    warnings: [],
    snippets: ["_fn_ref('a', 'b')", "tasks=[],"],
  },
  {
    name: "hybrid mode with no fn_ref after the agent has no post-crew function",
    spec: {"harness_meta": {"enabled": true}, "nodes": [{"id": "t", "type": "transform", "mode": "fn_ref", "fn_ref": "a:b:c"}, {"id": "r", "type": "agent_role", "config": {}}], "edges": [{"from": "t", "to": "r"}]},
    sha256: "3a148815ffdc2508bd66818963eb9694345a5211ed685839210c88583bd0fdb7",
    warnings: [],
    snippets: ["_fn_ref('a:b', 'c')"],
  },
  {
    name: "local tools, with and without an input schema",
    spec: {"tools": {"find-it": {"source": "local", "tool_ref": "pkg.search:find", "description": "Finds", "input_schema": {"q": {"type": "string"}, "n": {"type": "integer"}, "ratio": {"type": "number"}, "deep": {"type": "boolean"}, "other": "x", "tags": {"type": "array", "items": {"type": "integer"}}, "raw": {"type": "array"}}}, "plain": {"source": "local", "tool_ref": "pkg:run"}, "web_search": {}, "stub": {"source": "mcp", "tool_ref": "x:y"}}, "agents": [{"id": "a", "tools": ["find-it", "ghost"], "memory_config": {"short": true}, "allow_delegation": true}], "memory_stores": {"kb": {"backend": "qdrant"}}, "nodes": [{"id": "use", "type": "tool_invoke", "tool_id": "find-it", "fail_branch": {"target": "use"}}]},
    sha256: "cc10ddb8dbafdc82347c8c873d2fd3012db212730a5678b36a7c5762cdd30fdd",
    warnings: ["tool_invoke 'use': fail_branch.target='use' noted above"],
    snippets: ["class _Find_itInput(_BM):", "    def _run(self, q, n, ratio, deep, other, tags=None, raw=None) -> str:", "        from pkg import run as _fn", "tools=[kb_search_tool],"],
  },
  {
    name: "task mode: harness nodes with parallel and context, unknown types and agents, a manager",
    spec: {"flow_config": {"process_type": "hierarchical", "manager_agent_ref": "boss"}, "agents": [{"id": "boss"}], "nodes": [{"id": "first", "type": "llm_call", "output_key": "found"}, {"id": "fork", "type": "parallel_fork"}, {"id": "gate", "type": "verification_gate"}, {"id": "r", "type": "agent_role", "config": {"agent_ref": "ghost", "task_description": "{{$.state.found}}"}}, {"id": "odd", "type": "mystery"}], "edges": [{"from": "first", "to": "fork"}, {"from": "fork", "to": "gate"}, {"from": "gate", "to": "r"}, {"from": "r", "to": "odd"}, {"from": "first", "to": "gate", "context_from": ["first", "first"]}]},
    sha256: "c2ef55cd9dac553990b377f0214799a4d4a40503699782be404ed89bd5385df2",
    warnings: ["hierarchical process: the branches of a parallel_fork run one after another", "agent_role 'r': agent_ref 'ghost' not in agents[]", "Unknown node type 'mystery' for 'odd' — stub task emitted"],
    snippets: ["    context=[task_first],", "branches run one after another", "    agents=[_executor],", "    manager_agent=boss,"],
  },
  {
    name: "a harness flow without fn_refs keeps every step in the crew",
    spec: {"harness_meta": {"enabled": true}, "nodes": [{"id": "ask", "type": "hitl_breakpoint"}, {"id": "w", "type": "memory_write"}, {"id": "j", "type": "parallel_join"}, {"id": "c", "type": "condition"}, {"id": "g", "type": "control_state"}, {"id": "l", "type": "llm_call"}]},
    sha256: "0faab9c8d7ac65e4c4b5b9c9c00f575d7029e1fb7ce4ab3eb207944b8daa90f4",
    warnings: ["condition 'c': CrewAI has no router of its own; the generated code evaluates it and skips the tasks of the branches not taken"],
    snippets: ["task_ask = _StateTask(", "task_w = _CodeTask("],
  },
  {
    name: "a flow with fn_refs but no harness does too",
    spec: {"nodes": [{"id": "t", "type": "transform", "mode": "fn_ref", "fn_ref": "a:b"}, {"id": "ask", "type": "hitl_breakpoint"}, {"id": "l", "type": "llm_call"}]},
    sha256: "0d7ebc3c5540fbd3ffc24fd92a370f8af6afdb0253f6d4e56cf3065de41acb53",
    warnings: [],
    snippets: ["task_t = _CodeTask(", "task_ask = _StateTask(", "tasks=[task_t, task_ask, task_l],"],
  },
  {
    name: "no process, tracing, tiers and kickoff inputs",
    spec: {"flow_config": {"process_type": "consensual", "checkpoint": {"enabled": true, "backend": "postgres"}, "telemetry": {"enabled": true, "provider": "langfuse"}}, "state_schema": {"required": ["q", "missing", "q"], "properties": {"q": {"type": "integer"}}}, "nodes": [{"id": "b", "type": "memory_write", "tier": "user"}, {"id": "a", "type": "memory_write", "tier": "odd"}, {"id": "c", "type": "memory_write", "tier": "user"}]},
    sha256: "ea84e742a3a4f0a6134f9ad3f7394400dc96a1bea68cec7568d9023882f2d6ae",
    warnings: [],
    snippets: ["inputs={'q': '<integer>', 'missing': '<str>'},", "    memory=True,  # checkpoint.backend=postgres", "# process_type=consensual"],
  },
  {
    name: "text is quoted as Python repr() does",
    spec: {"agents": [{"id": "a", "role": "r", "backstory": "nbsp\u00a0 zero\u200b sep\u2028 \u0000\u007f é 🎉 \u{e0001}", "goal": "it's \"both\"", "max_iter": 1.5e-07}], "nodes": [{"id": "in", "type": "input"}]},
    sha256: "493a77af10a009ad04282c4dfc1ad266c0480361ba34c8aa6a03ea054708a338",
    warnings: [],
    snippets: ["backstory='nbsp\\xa0 zero\\u200b sep\\u2028 \\x00\\x7f é 🎉 \\U000e0001',", "max_iter=1.5e-07,"],
  },
  {
    name: "an empty spec",
    spec: {"nodes": []},
    sha256: "70cfa67d0f162e3ba02f6912a201b665ca9d82f2b40e592d11350be25671f7ff",
    warnings: [],
    snippets: ["# Empty spec"],
  },
]

describe('CrewAI branches outside the golden flows', () => {
  it.each(CASES)('$name', ({ spec, sha256, warnings, snippets }) => {
    const result = compileCrewAI(spec)
    for (const snippet of snippets) expect(result.code).toContain(snippet)
    expect(createHash('sha256').update(result.code).digest('hex')).toBe(sha256)
    expect(result.warnings).toEqual(warnings)
  })
})

// the Python compiler raises on each of these
const BAD: [string, RawSpec][] = [
  ["a tool that is not an object", {"tools": {"t": "x"}, "nodes": [{"id": "a", "type": "input"}]}],
  ["tools set to null", {"tools": null, "nodes": [{"id": "a", "type": "input"}]}],
  ["a memory store that is not an object", {"memory_stores": {"s": 1}, "nodes": [{"id": "a", "type": "input"}]}],
  ["a list of types in a tool input schema", {"tools": {"t": {"source": "local", "tool_ref": "a:b", "input_schema": {"q": {"type": ["string", "null"]}}}}, "nodes": [{"id": "a", "type": "input"}]}],
  ["an agent without an id", {"agents": [{}], "nodes": [{"id": "a", "type": "input"}]}],
  ["a null prompt template", {"nodes": [{"id": "a", "type": "llm_call", "prompt_template": null}]}],
  ["a null node config", {"nodes": [{"id": "a", "type": "agent_role", "config": null}]}],
  ["a list as an edge end", {"nodes": [{"id": "a", "type": "input"}], "edges": [{"from": ["a"], "to": "a"}]}],
  ["a flow_config that is null", {"flow_config": null, "nodes": [{"id": "a", "type": "input"}]}],
  ["a branch target that is a number", {"nodes": [{"id": "a", "type": "condition", "branches": [{"target": 1}]}]}],
  ["a number as the output key of a breakpoint", {"nodes": [{"id": "a", "type": "hitl_breakpoint", "output_key": 1}]}],
] as [string, RawSpec][]

describe('CrewAI input the Python compiler cannot read', () => {
  it.each(BAD)('refuses %s', (_name, spec) => {
    expect(() => compileCrewAI(spec)).toThrow(SpecError)
  })
})
