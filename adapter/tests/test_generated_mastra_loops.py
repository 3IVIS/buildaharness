"""Runs generated Mastra code for flows that go back to earlier steps, and for names that are not identifiers.

The flows go through the real runner and are skipped when mastra-runner is not built.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path
from typing import Any

import pytest

from compiler import CompilerError, compile_mastra
from tests.exports.scripted_model import scripted_model
from tests.test_generated_mastra_maf import flow, run_mastra
from tests.test_generated_mastra_state import copy, graph, picked, route, run, step, when


def parses(code: str, tmp_path: Path) -> None:
    file = tmp_path / "code.mjs"
    file.write_text(code)
    done = subprocess.run(["node", "--check", str(file)], capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stderr[-2000:]


# ─── loops ───────────────────────────────────────────────────────────────────


def count_up(node_id: str) -> dict:
    """Moves `queue` one on: n takes the head, queue the tail. Loops end when the head says stop."""
    mapping = [
        {"from": "$.state.queue.head", "to": "$.state.n"},
        {"from": "$.state.queue.tail", "to": "$.state.queue"},
    ]
    return {"id": node_id, "type": "transform", "mapping": mapping}


def queue(*values: Any) -> dict:
    items: Any = None
    for value in reversed(values):
        items = {"head": value, "tail": items}
    return {"queue": items}


def again_while_more(*extra: dict, default: str = "end") -> list[dict]:
    return [count_up("draft"), *extra, route("check", when("$.state.n == 'more'", "draft"), default=default)]


@pytest.mark.parametrize("rounds", [1, 2, 4])
def test_a_branch_back_goes_round_until_the_condition_leaves(rounds: int, tmp_path: Path) -> None:
    spec = graph([*again_while_more(), step("end")], "start draft check end done", "check draft")
    result = run(spec, queue(*["more"] * (rounds - 1), "stop"), tmp_path)
    assert result["status"] == "done", result
    assert picked(result, ["draft", "check", "end"]) == ["draft", "check"] * rounds + ["end"]
    assert result["state"]["n"] == "stop"
    assert result["warnings"] == []


def test_an_edge_back_from_a_later_step_is_followed(tmp_path: Path) -> None:
    # draft → check, check → fix, fix → draft (a plain edge)
    nodes = [*again_while_more(default="end"), step("fix"), step("end")]
    nodes[1] = route("check", when("$.state.n == 'more'", "fix"), default="end")
    spec = graph(nodes, "start draft check fix draft", "check end done")
    result = run(spec, queue("more", "stop"), tmp_path)
    assert picked(result, ["draft", "check", "fix", "end"]) == ["draft", "check", "fix", "draft", "check", "end"]
    assert result["warnings"] == []


def test_a_loop_that_never_leaves_is_stopped_at_the_limit(tmp_path: Path) -> None:
    nodes = [step("draft"), route("check", when("$.state.n > 1", "draft")), step("end")]
    code, _ = compile_mastra(graph(nodes, "start draft check end done", "check draft"))
    (tmp_path / "workflow.js").write_text(code)
    result = run_status(tmp_path / "workflow.js", {"n": 2})
    assert result["status"] == "error", result
    assert "step draft ran 25 times: the flow loops without end" in result["error"]


def test_twenty_five_rounds_are_allowed(tmp_path: Path) -> None:
    spec = graph([*again_while_more(), step("end")], "start draft check end done", "check draft")
    result = run(spec, queue(*["more"] * 24, "stop"), tmp_path)
    assert result["status"] == "done"
    assert picked(result, ["draft"]) == ["draft"] * 25


def test_a_pause_inside_a_loop_pauses_every_round_and_keeps_the_state(tmp_path: Path) -> None:
    ask = {"id": "ask", "type": "hitl_breakpoint", "output_key": "said"}
    nodes = [count_up("draft"), ask, route("check", when("$.state.said.decision == 'revise'", "draft"), default="end")]
    spec = graph([*nodes, step("end")], "start draft ask check end done", "check draft")
    answers = [{"decision": "revise"}, {"decision": "revise"}, {"decision": "ok"}]
    result = run(spec, queue("one", "two", "three"), tmp_path, answers=answers)
    assert result["status"] == "success", result
    assert result["pauses"] == 3
    assert result["state"]["n"] == "three"
    assert result["state"]["said"] == {"decision": "ok"}
    assert result["state"]["took_end"] == "three"


def test_a_step_after_a_loop_reads_the_context_of_a_step_inside_it(tmp_path: Path) -> None:
    writer = {"id": "writer", "type": "agent_role", "config": {"output_field": "draft-text"}}
    judge = {"id": "judge", "type": "agent_role", "config": {"output_field": "verdict"}}
    nodes = [writer, route("check", when("$.state.again == true", "writer"), default="judge"), judge]
    edges = [("start", "writer"), ("writer", "check"), ("check", "writer"), ("check", "judge"), ("judge", "done")]
    spec = flow(nodes, edges)
    spec["edges"][3]["context_from"] = ["writer", "writer"]
    with scripted_model() as (url, requests):
        result = run(spec, {"again": False}, tmp_path, base_url=url)
    assert result["status"] == "done", result
    assert "draft-text: SCRIPTED-REPLY" in json.dumps(requests[-1]["body"]["messages"])


def test_a_fork_and_join_inside_a_loop(tmp_path: Path) -> None:
    nodes = [
        count_up("draft"),
        {"id": "fork", "type": "parallel_fork"},
        {"id": "join", "type": "parallel_join"},
        *(step(i) for i in ("p", "p2", "q", "end")),
        route("check", when("$.state.n == 'more'", "draft"), default="end"),
    ]
    spec = graph(nodes, "start draft fork p p2 join check end done", "fork q join", "check draft")
    result = run(spec, queue("more", "stop"), tmp_path)
    ran = picked(result, ["draft", "p", "p2", "q", "join", "check", "end"])
    assert ran.count("join") == 2 and ran.count("p2") == 2 and ran[-1] == "end", ran
    # both branches' writes of the second round survive the first round's
    assert [result["state"][f"took_{i}"] for i in ("p", "p2", "q", "end")] == ["stop"] * 4


def test_a_branch_back_to_the_input_starts_over(tmp_path: Path) -> None:
    nodes = [count_up("draft"), route("check", when("$.state.n == 'more'", "start"), default="end"), step("end")]
    result = run(graph(nodes, "start draft check end done", "check start"), queue("more", "stop"), tmp_path)
    assert picked(result, ["draft", "end"]) == ["draft", "draft", "end"]


def test_a_cycle_without_a_condition_is_not_followed_and_says_so() -> None:
    spec = graph([step("a"), step("b")], "start a b done", "b a")
    assert any("'b' -> 'a'" in w and "no condition" in w for w in compile_mastra(spec)[1])
    routed = graph(
        [step("a"), step("b"), route("r", when("$.state.n > 1", "a"), default="a")], "start r a b done", "b a"
    )
    code, warnings = compile_mastra(routed)
    assert ".dowhile(" not in code
    assert any("'b' -> 'a'" in w and "no condition" in w for w in warnings)


def run_status(code: Path, inputs: dict) -> dict:
    """{"status", "error" or "output"} as the runner records the job."""
    from tests.test_generated_mastra_maf import RUNNER_BUILT, TESTS

    if not RUNNER_BUILT:
        pytest.skip("mastra-runner is not built")
    command = ["node", "--experimental-vm-modules", str(TESTS / "exports" / "run_mastra.mjs"), str(code)]
    done = subprocess.run([*command, json.dumps(inputs)], capture_output=True, text=True, timeout=90, check=False)
    lines = [line for line in done.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, done.stderr[-2000:]
    return json.loads(lines[-1][7:])


# ─── names that are not identifiers ──────────────────────────────────────────

NAMES = ["my-answer", "a.b", "x[0]", "$ref", "class", "1st"]


@pytest.mark.parametrize("name", NAMES)
def test_an_output_key_that_is_not_an_identifier(name: str, tmp_path: Path) -> None:
    nodes = [{"id": "ask", "type": "llm_call", "output_key": name}]
    schema = {"type": "object", "properties": {name: {"type": "string"}}}
    with scripted_model() as (url, _):
        result = run(flow(nodes, state_schema=schema), {"input": "hi"}, tmp_path, base_url=url)
    assert result["state"][name] == "SCRIPTED-REPLY", result


def test_every_kind_of_output_key_gives_code_that_parses(tmp_path: Path) -> None:
    key = "re-sult"
    agent = {"id": "g", "type": "agent_role", "config": {"output_field": key}}
    stores = {"v": {"type": "vector", "backend": "qdrant"}, "p": {"type": "key_value", "backend": "postgres"}}
    nodes: list[dict[str, Any]] = [
        {"id": "l", "type": "llm_call", "output_key": key, "structured_output": True},
        agent,
        {"id": "q", "type": "memory_read", "store_id": "v", "retrieval_mode": "semantic", "output_key": key},
        {"id": "m", "type": "memory_read", "store_id": "x", "retrieval_mode": "semantic", "output_key": key},
        {"id": "b", "type": "memory_read", "store_id": "p", "query_expr": "k", "output_key": key},
        {"id": "r", "type": "memory_read", "store_id": "n", "key_expr": "k", "output_key": key},
    ]
    code, _ = compile_mastra(flow(nodes, memory_stores=stores))
    parses(code, tmp_path)


def test_a_node_called_create_does_not_replace_the_function_that_makes_steps(tmp_path: Path) -> None:
    result = run(flow([copy("create", "message", "first")]), {"message": "hi"}, tmp_path)
    assert result["state"]["first"] == "hi"


# Where a spec string is written into code, each of these would leave the text it belongs to.
EVIL = "x*/\n;globalThis.__pwned__=1;//'\"`${globalThis.__pwned__=2} throw 1;/*"
NESTED = [[EVIL]]


@pytest.mark.parametrize(
    "node",
    [
        {"type": "llm_call", "output_key": NESTED},
        {"type": "llm_call", "label": NESTED},
        {"type": "llm_call", "description": NESTED},
        {"type": "llm_call", "fail_branch": {"target": NESTED}},
        {"type": "transform", "mode": "fn_ref", "fn_ref": NESTED},
        {"type": "memory_write", "store_id": NESTED},
        {"type": "memory_write", "store_id": "s", "tier": NESTED},
        {"type": "agent_role", "config": {"agent_ref": NESTED}},
        {"type": "subgraph", "flow_ref": NESTED},
    ],
)
def test_a_nested_value_where_a_name_belongs_is_refused(node: dict[str, Any]) -> None:
    with pytest.raises(CompilerError):
        compile_mastra(flow([{"id": "n", **node}]))


def test_spec_values_are_never_written_as_code(tmp_path: Path) -> None:
    nodes: list[dict[str, Any]] = [
        {"id": "l", "type": "llm_call", "label": EVIL},
        {"id": "t", "type": "tool_invoke", "tool_id": "s"},
        {"id": "h", "type": "hitl_breakpoint", "timeout_seconds": None, "prompt": EVIL},
        {"id": "g", "type": "agent_role", "config": {"agent_ref": "a"}},
    ]
    code, _ = compile_mastra(
        flow(
            nodes,
            name=EVIL,
            tools={"s": {"tool_ref": "s", "source": "local", "description": EVIL}},
            agents=[{"id": "a", "role": EVIL}],
            state_schema={"type": "object", "properties": {"p": {"type": "string", "description": EVIL}}},
        )
    )
    parses(code, tmp_path)
    # what is left of the text outside comments and literals would run when the module is loaded
    (tmp_path / "load.mjs").write_text(
        "const createStep = () => ({}); const createWorkflow = () => { const w = new Proxy({}, "
        "{ get: () => () => w }); return w }\n"
        + "\n".join(line for line in code.split("\n") if not line.startswith("import ")).replace(
            "const _openaiProvider = createOpenAI(", "const _openaiProvider = ("
        )
        + "\nif (globalThis.__pwned__) process.exit(3)\n"
    )
    stubs = "const z = new Proxy(function () {}, { get: () => z, apply: () => z });\n"
    (tmp_path / "load.mjs").write_text(stubs + (tmp_path / "load.mjs").read_text())
    done = subprocess.run(["node", str(tmp_path / "load.mjs")], capture_output=True, text=True, check=False)
    assert done.returncode == 0, done.stderr[-2000:]


def test_a_numeric_setting_that_is_null_uses_the_default(tmp_path: Path) -> None:
    nodes = [{"id": "ask", "type": "llm_call", "model_params": {"temperature": None, "max_tokens": None}}]
    code, _ = compile_mastra(flow(nodes))
    assert "temperature: 0.7" in code and "maxTokens: 512" in code
    parses(code, tmp_path)


def test_a_plain_flow_still_runs(tmp_path: Path) -> None:
    assert run_mastra(compile_mastra(flow([copy("a", "message", "b")]))[0], {"message": "hi"}, tmp_path)["b"] == "hi"
