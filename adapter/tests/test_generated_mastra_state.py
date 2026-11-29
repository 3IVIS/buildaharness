"""Runs generated Mastra code and checks that every step keeps the state and that only the chosen path runs.

The flows call no model unless a scripted one is given. Skipped when mastra-runner is not built.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path
from typing import Any

import pytest

from compiler import compile_crewai, compile_mastra
from tests.exports.scripted_model import scripted_model
from tests.test_generated_mastra_maf import RUNNER, RUNNER_BUILT, TESTS, flow

# Runs the workflow through the real runner, answering every pause with the next of the given payloads.
DRIVER = """
import { readFileSync } from 'node:fs'
const { executeWorkflow } = await import(process.argv[2] + '/executor.js')
const { jobStore } = await import(process.argv[2] + '/job-store.js')

const report = (r) => process.stdout.write(`RESULT ${JSON.stringify(r)}\\n`, () => process.exit(0))
const code = readFileSync(process.argv[3], 'utf8')
const inputs = JSON.parse(process.argv[4])
const answers = JSON.parse(process.argv[5])
const events = []
const emit = jobStore.emit.bind(jobStore)
jobStore.emit = (id, event) => { events.push(event); emit(id, event) }

jobStore.create('t')
await executeWorkflow('t', code, inputs)
const job = jobStore.get('t')
let state = job.status === 'done' ? JSON.parse(job.result) : null
let paused = job.status === 'suspended' ? job._run : null
let pauses = 0
let status = job.status
while (paused && pauses < answers.length) {
  const result = await paused.run.resume({ step: paused.stepId, resumeData: answers[pauses++] })
  status = result.status
  if (result.status === 'suspended') paused = { run: paused.run, stepId: result.suspended[0][0] }
  else {
    paused = null
    state = result.result ?? null
  }
}
const ran = events.filter((e) => e.status === 'done' && !e.node_id.startsWith('_')).map((e) => e.node_id)
const failed = events.filter((e) => e.status === 'error').map((e) => e.node_id)
report({ status, state, ran, failed, pauses })
"""


def run(spec: dict, inputs: dict, tmp_path: Path, answers: list | None = None, base_url: str = "") -> dict:
    """{"status", "state", "ran": ids of the steps that ran, in order, "failed", "pauses", "warnings"}."""
    if not RUNNER_BUILT:
        pytest.skip("mastra-runner is not built")
    code, warnings = compile_mastra(spec)
    (tmp_path / "workflow.js").write_text(code)
    (tmp_path / "driver.mjs").write_text(DRIVER)
    command = ["node", "--experimental-vm-modules", str(tmp_path / "driver.mjs"), (RUNNER / "dist").as_uri()]
    command += [str(tmp_path / "workflow.js"), json.dumps(inputs), json.dumps(answers or [])]
    env = {"PATH": os.environ["PATH"], "MASTRA_EXEC_TIMEOUT_MS": "30000"}
    if base_url:
        env |= {"OPENAI_BASE_URL": base_url, "OPENAI_API_KEY": "scripted"}
    done = subprocess.run(command, capture_output=True, text=True, timeout=90, env=env, cwd=TESTS, check=False)
    lines = [line for line in done.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, done.stderr[-3000:]
    result = json.loads(lines[-1][7:])
    assert not result["failed"], done.stdout[-3000:]
    return {**result, "warnings": warnings}


# ─── every step keeps the state ──────────────────────────────────────────────


def copy(node_id: str, source: str, target: str) -> dict:
    mapping = [{"from": f"$.state.{source}", "to": f"$.state.{target}"}]
    return {"id": node_id, "type": "transform", "mode": "mapping", "mapping": mapping}


# The runner's final output merges what every step returned, so a lost key only shows to a step that reads it later.


def test_a_mapping_transform_keeps_the_state(tmp_path: Path) -> None:
    result = run(flow([copy("a", "message", "first"), copy("b", "message", "second")]), {"message": "hi"}, tmp_path)
    assert result["state"] == {"message": "hi", "first": "hi", "second": "hi"}


def test_a_mapping_reads_nested_values_its_own_output_and_missing_paths(tmp_path: Path) -> None:
    mapping = [
        {"from": "$.state.deep.value", "to": "$.state.found"},
        {"from": "$.output.found", "to": "$.state.again"},
        {"from": "$.state.nothing.at.all", "to": "$.state.missing"},
    ]
    node = {"id": "m", "type": "transform", "mapping": mapping}
    state = run(flow([node]), {"deep": {"value": 4}}, tmp_path)["state"]
    assert state == {"deep": {"value": 4}, "found": 4, "again": 4, "missing": None}


def test_a_mapping_source_is_not_run_as_code(tmp_path: Path) -> None:
    mapping = [{"from": "process.env.NODE_ENV", "to": "$.state.leak"}]
    node = {"id": "m", "type": "transform", "mapping": mapping}
    assert run(flow([node]), {}, tmp_path)["state"]["leak"] == "process.env.NODE_ENV"


def test_a_human_step_keeps_the_state(tmp_path: Path) -> None:
    pause = {"id": "review", "type": "hitl_breakpoint", "output_key": "human-answer"}
    spec = flow([copy("a", "message", "before"), pause, copy("b", "before", "after")])
    result = run(spec, {"message": "hi"}, tmp_path, answers=[{"decision": "yes"}])
    assert result["status"] == "success", result
    expected = {"message": "hi", "before": "hi", "human-answer": {"decision": "yes"}, "after": "hi"}
    assert result["state"] == expected


def test_a_debate_keeps_the_state(tmp_path: Path) -> None:
    debate = {"id": "d", "type": "agent_debate", "config": {"agents": ["x"], "max_rounds": 1, "output_field": "talk"}}
    spec = flow([debate, copy("b", "message", "after")], agents=[{"id": "x", "role": "X"}])
    with scripted_model() as (url, _):
        state = run(spec, {"message": "hi"}, tmp_path, base_url=url)["state"]
    assert state == {"message": "hi", "talk": "[X]: SCRIPTED-REPLY", "after": "hi"}


def test_a_node_the_export_cannot_do_keeps_the_state(tmp_path: Path) -> None:
    node = {"id": "u", "type": "a2a_call"}
    state = run(flow([node, copy("b", "message", "after")]), {"message": "hi"}, tmp_path)["state"]
    assert state == {"message": "hi", "after": "hi"}


def test_no_step_reads_a_value_mastra_does_not_pass() -> None:
    nodes: list[dict[str, Any]] = [
        {"id": "l", "type": "llm_call"},
        {"id": "t", "type": "tool_invoke", "tool_id": "s"},
        {"id": "r", "type": "memory_read", "store_id": "n", "key_expr": "k"},
        {"id": "w", "type": "memory_write", "store_id": "n", "key_expr": "k", "value_expr": "v"},
        {"id": "g", "type": "agent_role", "config": {}},
        {"id": "f", "type": "transform", "mode": "fn_ref", "fn_ref": "m:f"},
        {"id": "j", "type": "parallel_join", "join_reducer": "fn_ref", "join_fn_ref": "m:f"},
    ]
    code, _ = compile_mastra(flow(nodes, tools={"s": {"tool_ref": "s", "source": "local"}}))
    assert "triggerData" not in code


# ─── only the chosen path runs ───────────────────────────────────────────────


def when(expr: str, target: str) -> dict:
    return {"condition": {"type": "expr", "expr": expr}, "target": target}


def route(node_id: str, *branches: dict, default: str = "") -> dict:
    return {"id": node_id, "type": "condition", "branches": list(branches), "default_target": default}


def step(node_id: str) -> dict:
    """Leaves a trace in state, took_<id>."""
    return copy(node_id, "n", f"took_{node_id}")


def graph(nodes: list[dict], *paths: str, **extra: Any) -> dict:
    """A flow whose edges are written as paths: "start r a done"."""
    edges = [pair for path in paths for pair in zip(path.split(), path.split()[1:], strict=False)]
    return flow(nodes, list(dict.fromkeys(edges)), **extra)


def picked(result: dict, ids: list[str]) -> list[str]:
    return [i for i in result["ran"] if i in ids]


@pytest.mark.parametrize(("n", "expected"), [(5, "a"), (2, "b"), (0, "c")])
def test_only_the_first_matching_branch_runs(n: int, expected: str, tmp_path: Path) -> None:
    branches = when("$.state.n > 3", "a"), when("$.state.n > 1", "b")
    nodes = [route("r", *branches, default="c"), step("a"), step("b"), step("c")]
    spec = graph(nodes, "start r a done", "r b done", "r c done")
    assert picked(run(spec, {"n": n}, tmp_path), ["a", "b", "c"]) == [expected]


# ─── paths longer than one step ──────────────────────────────────────────────

TWO_ARMS = ["start first r a1 a2 a3 join last done", "r b1 b2 join"]
ARMS = ["first", "a1", "a2", "a3", "b1", "b2", "join", "last"]


def two_arms(*paths: str, default: str = "b1") -> dict:
    ids = [step(i) for i in ARMS]
    return graph([*ids, route("r", when("$.state.n > 1", "a1"), default=default)], *(paths or TWO_ARMS))


@pytest.mark.parametrize(
    ("n", "expected"), [(2, ["first", "a1", "a2", "a3", "join", "last"]), (0, ["first", "b1", "b2", "join", "last"])]
)
def test_long_branches_run_whole_and_meet_again(n: int, expected: list[str], tmp_path: Path) -> None:
    result = run(two_arms(), {"n": n}, tmp_path)
    assert picked(result, ARMS) == expected
    assert {k for k in result["state"] if k.startswith("took_")} == {f"took_{i}" for i in expected}
    assert result["warnings"] == []


@pytest.mark.parametrize(("n", "expected"), [(2, ["first", "a1", "a2"]), (0, ["first", "b1", "b2"])])
def test_long_branches_that_never_meet(n: int, expected: list[str], tmp_path: Path) -> None:
    spec = two_arms("start first r a1 a2 done", "r b1 b2 done")
    assert picked(run(spec, {"n": n}, tmp_path), ARMS) == expected


def test_a_branch_that_changes_what_was_decided_on_does_not_run_the_other_one(tmp_path: Path) -> None:
    flip = {"id": "a1", "type": "transform", "mapping": [{"from": "$.state.zero", "to": "$.state.n"}]}
    nodes = [route("r", when("$.state.n > 1", "a1"), default="b1"), flip, step("a2"), step("b1")]
    result = run(graph(nodes, "start r a1 a2 done", "r b1 done"), {"n": 2, "zero": 0}, tmp_path)
    assert picked(result, ["a1", "a2", "b1"]) == ["a1", "a2"]


@pytest.mark.parametrize(
    ("n", "m", "expected"),
    [(2, 2, ["a1", "x", "tail", "end"]), (2, 0, ["a1", "y", "tail", "end"]), (0, 2, ["b1", "end"])],
)
def test_a_condition_inside_a_branch(n: int, m: int, expected: list[str], tmp_path: Path) -> None:
    nodes = [
        route("r", when("$.state.n > 1", "a1"), default="b1"),
        route("inner", when("$.state.m > 1", "x"), default="y"),
        *(step(i) for i in ("a1", "x", "y", "tail", "b1", "end")),
    ]
    spec = graph(nodes, "start r a1 inner x tail end done", "inner y tail", "r b1 end")
    assert picked(run(spec, {"n": n, "m": m}, tmp_path), ["a1", "x", "y", "tail", "b1", "end"]) == expected


@pytest.mark.parametrize("n", [2, 0])
def test_forks_inside_a_branch(n: int, tmp_path: Path) -> None:
    nodes = [
        route("r", when("$.state.n > 1", "fork"), default="other"),
        {"id": "fork", "type": "parallel_fork"},
        {"id": "join", "type": "parallel_join"},
        *(step(i) for i in ("p", "q", "other", "end")),
    ]
    spec = graph(nodes, "start r fork p join end done", "fork q join", "r other end")
    result = run(spec, {"n": n}, tmp_path)
    expected = {"p", "q", "end"} if n > 1 else {"other", "end"}
    assert set(picked(result, ["p", "q", "other", "end"])) == expected
    assert ("join" in result["ran"]) == (n > 1)
    assert {k for k in result["state"] if k.startswith("took_")} == {f"took_{i}" for i in expected}
    assert result["state"]["n"] == n


@pytest.mark.parametrize("n", [2, 0])
def test_a_pause_inside_a_long_branch_resumes_where_it_was(n: int, tmp_path: Path) -> None:
    nodes = [
        route("r", when("$.state.n > 1", "a1"), default="b1"),
        {"id": "ask", "type": "hitl_breakpoint", "output_key": "said"},
        {"id": "ask2", "type": "hitl_breakpoint", "output_key": "said2"},
        *(step(i) for i in ("a1", "a2", "b1", "b2", "end")),
    ]
    spec = graph(nodes, "start r a1 ask a2 end done", "r b1 ask2 b2 end")
    result = run(spec, {"n": n}, tmp_path, answers=[{"decision": "go"}])
    assert result["status"] == "success", result
    arm = ["a1", "a2"] if n > 1 else ["b1", "b2"]
    assert picked(result, ["a1", "a2", "b1", "b2", "end"]) == [*arm, "end"]
    state = result["state"]
    assert state["said" if n > 1 else "said2"] == {"decision": "go"}
    assert {k for k in state if k.startswith("took_")} == {f"took_{i}" for i in [*arm, "end"]}


@pytest.mark.parametrize("again", [True, False])
def test_a_branch_back_runs_its_step_once_more_and_says_loops_are_not_carried_out(again: bool, tmp_path: Path) -> None:
    nodes = [step("draft"), step("end"), route("check", when("$.state.again == true", "draft"), default="end")]
    result = run(graph(nodes, "start draft check end done", "check draft"), {"again": again}, tmp_path)
    assert picked(result, ["draft", "end"]) == (["draft", "draft"] if again else ["draft", "end"])
    assert any("loops are not carried out" in w for w in result["warnings"])


def test_a_long_parallel_branch_is_reported_with_everything_behind_it(tmp_path: Path) -> None:
    nodes = [
        {"id": "fork", "type": "parallel_fork"},
        {"id": "join", "type": "parallel_join"},
        route("r", when("$.state.n > 1", "x"), default="end"),
        *(step(i) for i in ("p", "p2", "q", "x", "end")),
    ]
    spec = graph(nodes, "start fork p p2 r x join end done", "fork q join", "r end done")
    result = run(spec, {"n": 2}, tmp_path)
    assert picked(result, ["p", "p2", "q", "x", "end"]) == ["p", "q", "end"]
    unwired = [w.split("'")[1] for w in result["warnings"] if w.startswith("step ")]
    assert unwired == ["p2", "r", "x"]


@pytest.mark.parametrize(
    ("types", "zod", "example"),
    [
        (["string", "null"], "z.string().nullable()", "<string>"),
        (["null", "integer"], "z.number().int().nullable()", "<integer>"),
        (["string", "number"], "z.union([z.string(), z.number()])", "<string>"),
        (["null"], "z.null()", "<null>"),
    ],
)
def test_a_list_of_types_in_the_state_schema(types: list[str], zod: str, example: str) -> None:
    schema = {"type": "object", "properties": {"x": {"type": types}}, "required": ["x"]}
    spec = flow([{"id": "a", "type": "llm_call", "output_key": "y"}], state_schema=schema)
    assert f"x: {zod}," in compile_mastra(spec)[0]
    assert f"inputs={{'x': '{example}'}}" in compile_crewai(spec)[0]


def test_a_nullable_query_parameter_stays_the_default_query() -> None:
    tool = {"tool_ref": "s", "source": "local", "input_schema": {"properties": {"query": {"type": ["string", "null"]}}}}
    code, _ = compile_mastra(flow([{"id": "t", "type": "tool_invoke", "tool_id": "s"}], tools={"s": tool}))
    assert "inputSchema: z.object({ query: z.string() })," in code


def test_an_edge_back_is_reported(tmp_path: Path) -> None:
    nodes = [step("draft"), step("fix"), route("check", when("$.state.n > 1", "fix"))]
    result = run(graph(nodes, "start draft check fix draft"), {"n": 2}, tmp_path)
    assert picked(result, ["draft", "fix"]) == ["draft", "fix"]
    assert any("'fix' -> 'draft'" in w for w in result["warnings"])
