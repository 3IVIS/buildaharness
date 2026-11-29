"""Runs code generated for Mastra and Microsoft Agent Framework and checks what it does.

The flows here call no model. The Mastra ones go through the real runner and are skipped when it is not built
(`npm ci && npm run build` in mastra-runner).
"""

from __future__ import annotations

import asyncio
import importlib.util
import json
import os
import re
import subprocess
import sys
from itertools import pairwise
from pathlib import Path
from typing import Any

import pytest

from compiler import compile_maf, compile_mastra
from tests.exports.baseline import _environment
from tests.exports.scripted_model import scripted_model

TESTS = Path(__file__).resolve().parent
RUNNER = TESTS.parents[1] / "mastra-runner"
RUNNER_BUILT = (RUNNER / "dist" / "executor.js").is_file() and (RUNNER / "node_modules" / "@mastra").is_dir()


def flow(nodes: list[dict], edges: list[Any] | None = None, **extra: Any) -> dict:
    """input → the nodes in order → output, unless edges are given as (from, to) pairs or edge objects."""
    every = [{"id": "start", "type": "input"}, *nodes, {"id": "done", "type": "output"}]
    if edges is None:
        ids = [n["id"] for n in every]
        edges = list(pairwise(ids))
    edges = [e if isinstance(e, dict) else {"type": "direct", "from": e[0], "to": e[1]} for e in edges]
    return {"spec_version": "0.2.0", "id": "generated", "name": "generated", "nodes": every, "edges": edges, **extra}


def run_maf(code: str, inputs: dict) -> dict:
    namespace: dict = {}
    exec(compile(code, "<maf_generated>", "exec"), namespace)
    return asyncio.run(namespace["_run_flow_async"](dict(inputs)))


def run_mastra(code: str, inputs: dict, tmp_path: Path) -> dict:
    """The final state, as the runner reports it."""
    if not RUNNER_BUILT:
        pytest.skip("mastra-runner is not built")
    file = tmp_path / "workflow.js"
    file.write_text(code)
    command = ["node", "--experimental-vm-modules", str(TESTS / "exports" / "run_mastra.mjs"), str(file)]
    done = subprocess.run(
        [*command, json.dumps(inputs)],
        capture_output=True,
        text=True,
        timeout=90,
        env={"PATH": os.environ["PATH"], "MASTRA_EXEC_TIMEOUT_MS": "30000"},
        check=False,
    )
    lines = [line for line in done.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, done.stderr[-2000:]
    result = json.loads(lines[-1][7:])
    assert result["status"] == "done", result
    return json.loads(result["output"])


# ─── tool_invoke mappings ────────────────────────────────────────────────────

TOOL_NODE = {
    "id": "call",
    "type": "tool_invoke",
    "tool_id": "search",
    "input_map": {"topic": "$.state.message", "max-hits": "$.state.options.limit", "class": "news"},
    "output_map": {"result": "found"},
}
TOOLS = {
    "search": {
        "tool_ref": "search",
        "source": "local",
        "input_schema": {
            "type": "object",
            "properties": {"topic": {"type": "string"}, "max-hits": {"type": "integer"}, "class": {"type": "string"}},
            "required": ["topic"],
        },
    }
}
INPUTS = {"message": "owls", "options": {"limit": 3}}


@pytest.mark.parametrize("retried", [False, True], ids=["plain", "with-fail-branch"])
def test_maf_tool_gets_its_mapped_arguments_and_writes_the_mapped_key(retried: bool) -> None:
    node = {**TOOL_NODE, **({"fail_branch": {"target": "done"}} if retried else {})}
    code, _ = compile_maf(flow([node], tools=TOOLS))
    stub = 'return "Tool search is not yet configured in this runtime."'
    assert "async def search(self, *, topic: str, max_hits: Optional[int] = None, class_: Optional[str] = None)" in code
    state = run_maf(code.replace(stub, "return f'{topic}|{max_hits}|{class_}'"), INPUTS)
    assert state["found"] == "owls|3|news"


def test_maf_reads_a_field_of_the_tool_output() -> None:
    node = {**TOOL_NODE, "output_map": {"count": "$.state.hits"}}
    code, _ = compile_maf(flow([node], tools=TOOLS))
    stub = 'return "Tool search is not yet configured in this runtime."'
    assert run_maf(code.replace(stub, "return '{\"count\": 7}'"), INPUTS)["hits"] == 7


def test_maf_tool_without_an_input_map_gets_its_parameters_from_state() -> None:
    node = {"id": "call", "type": "tool_invoke", "tool_id": "search"}
    code, _ = compile_maf(flow([node], tools=TOOLS))
    stub = 'return "Tool search is not yet configured in this runtime."'
    assert run_maf(code.replace(stub, "return topic"), {"topic": "owls"})["result"] == "owls"


@pytest.mark.parametrize("retried", [False, True], ids=["plain", "with-fail-branch"])
def test_mastra_tool_gets_its_mapped_arguments_and_writes_the_mapped_key(retried: bool, tmp_path: Path) -> None:
    node = {**TOOL_NODE, **({"fail_branch": {"target": "done"}} if retried else {})}
    code, _ = compile_mastra(flow([node], tools=TOOLS))
    assert 'z.object({ "topic": z.string(), "max-hits": z.number().int().optional()' in code
    stub = 'throw new Error("Implement search tool")'
    body = "return { result: [context.topic, context['max-hits'], context['class']].join('|') }"
    state = run_mastra(code.replace(stub, body), INPUTS, tmp_path)
    assert state["found"] == "owls|3|news"
    assert state["message"] == "owls"


# ─── memory ──────────────────────────────────────────────────────────────────


def write(node_id: str, value_expr: str, **extra: Any) -> dict:
    return {
        "id": node_id,
        "type": "memory_write",
        "store_id": "notes",
        "key_expr": "$.state.who",
        "value_expr": value_expr,
        **extra,
    }


LOAD = {
    "id": "load",
    "type": "memory_read",
    "store_id": "notes",
    "retrieval_mode": "key_value",
    "key_expr": "$.state.who",
    "output_key": "recalled",
}


@pytest.mark.parametrize("backend", ["in_memory", None], ids=["in-memory", "undeclared-store"])
def test_mastra_memory_read_returns_what_was_written(backend: str | None, tmp_path: Path) -> None:
    stores: dict[str, Any] = {"memory_stores": {"notes": {"type": "key_value", "backend": backend}}} if backend else {}
    nodes = [write("save", "$.state.fact"), write("update", "$.state.newer.fact"), LOAD]
    code, _ = compile_mastra(flow(nodes, **stores))
    state = run_mastra(code, {"who": "ada", "fact": "old", "newer": {"fact": "S3CRET"}}, tmp_path)
    # the second write replaced the first, as upsert does
    assert state["recalled"] == "S3CRET"


def test_mastra_memory_read_of_a_key_never_written_keeps_the_value_in_state(tmp_path: Path) -> None:
    code, _ = compile_mastra(flow([LOAD]))
    assert run_mastra(code, {"who": "ada", "recalled": "given"}, tmp_path)["recalled"] == "given"
    assert run_mastra(code, {"who": "ada"}, tmp_path)["recalled"] is None


# ─── conditional edges ───────────────────────────────────────────────────────


def mark(node_id: str) -> dict:
    """A step that leaves a trace in state, took_<id>, and keeps the rest of it."""
    return {**LOAD, "id": node_id, "output_key": f"took_{node_id}"}


def when_yes(source: str, yes: str, otherwise: str) -> dict:
    branch = {"condition": {"type": "expr", "expr": "$.state.message == 'yes'"}, "to": yes}
    return {"type": "conditional", "from": source, "branches": [branch], "default_target": otherwise}


def took(state: dict) -> set[str]:
    return {key.removeprefix("took_") for key in state if key.startswith("took_")}


# a conditional edge from the input; one after a step; one whose default, or whose branch, is the output
ROUTED = {
    "from-input": (
        [mark("a"), mark("b")],
        [when_yes("start", "a", "b"), ("a", "done"), ("b", "done")],
        {"yes": {"a"}, "no": {"b"}},
    ),
    "after-a-step": (
        [mark("first"), mark("a"), mark("b")],
        [("start", "first"), when_yes("first", "a", "b"), ("a", "done"), ("b", "done")],
        {"yes": {"first", "a"}, "no": {"first", "b"}},
    ),
    "default-ends": (
        [mark("first"), mark("a")],
        [("start", "first"), when_yes("first", "a", "done"), ("a", "done")],
        {"yes": {"first", "a"}, "no": {"first"}},
    ),
    "branch-ends": (
        [mark("first"), mark("b")],
        [("start", "first"), when_yes("first", "done", "b"), ("b", "done")],
        {"yes": {"first"}, "no": {"first", "b"}},
    ),
}


@pytest.mark.parametrize("answer", ["yes", "no"])
@pytest.mark.parametrize("shape", ROUTED)
@pytest.mark.parametrize("runtime", ["maf", "mastra"])
def test_a_conditional_edge_picks_the_path(runtime: str, shape: str, answer: str, tmp_path: Path) -> None:
    nodes, edges, expected = ROUTED[shape]
    spec = flow(nodes, edges)
    if runtime == "maf":
        state = run_maf(compile_maf(spec)[0], {"message": answer})
    else:
        state = run_mastra(compile_mastra(spec)[0], {"message": answer}, tmp_path)
    assert took(state) == expected[answer]
    assert state["message"] == answer


# ─── ids that give the same identifier ───────────────────────────────────────

# a-b and a_b, ids Python or JavaScript cannot write, and keywords
CLASHING = ["a-b", "a_b", "1st", "2st", "class", "x.y"]


def clashing_flow() -> dict:
    tools = {tool: {"tool_ref": "t", "source": "local"} for tool in CLASHING}
    nodes: list[dict[str, Any]] = [
        {"id": f"n.{i}" if i == "x.y" else i, "type": "tool_invoke", "tool_id": i} for i in CLASHING
    ]
    for node in nodes:
        node["output_map"] = {"result": "from_" + node["tool_id"]}
    return flow(nodes, tools=tools)


def test_maf_ids_that_clash_stay_apart() -> None:
    code, _ = compile_maf(clashing_flow())
    # every stub answers with the id its message names
    code = re.sub(r'return "Tool (\S+) is not yet configured in this runtime\."', r'return "\1"', code)
    state = run_maf(code, {})
    assert {i: state["from_" + i] for i in CLASHING} == {i: i for i in CLASHING}


def test_mastra_ids_that_clash_stay_apart(tmp_path: Path) -> None:
    code, _ = compile_mastra(clashing_flow())
    code = re.sub(r'throw new Error\("Implement (\S+) tool"\)', r'return { result: "\1" }', code)
    state = run_mastra(code, {}, tmp_path)
    assert {i: state["from_" + i] for i in CLASHING} == {i: i for i in CLASHING}


@pytest.mark.parametrize("runtime", ["maf", "mastra"])
def test_debate_agents_that_clash_stay_apart(runtime: str) -> None:
    debate = {"id": "d", "type": "agent_debate", "config": {"agents": ["Senior Writer", "Senior_Writer"]}}
    agents = [{"id": "Senior Writer", "role": "ONE"}, {"id": "Senior_Writer", "role": "TWO"}]
    spec = flow([debate], agents=agents)
    if runtime == "maf":
        code = compile_maf(spec)[0]
        declared = re.findall(r"^    (\w+)_agent  = ChatCompletionAgent", code, re.M)
    else:
        code = compile_mastra(spec)[0]
        declared = re.findall(r"^    const (.+)Model = ", code, re.M)
        checked = subprocess.run(["node", "--input-type=module", "--check"], input=code, text=True, capture_output=True)
        assert checked.returncode == 0, checked.stderr[:600]
    assert len(declared) == len(set(declared)) == 2


# ─── agent_debate (Microsoft) ────────────────────────────────────────────────


def run_debate(config: dict, tmp_path: Path, judge_says: str = "yes") -> tuple[dict, list[str]]:
    """Final state and model requests, scripted. A judge reply holding `judge_says` ends the debate."""
    if not importlib.util.find_spec("semantic_kernel"):
        pytest.skip("semantic-kernel is not installed")
    node = {"id": "d", "type": "agent_debate", "config": {"agents": ["x", "y"], "output_field": "answer", **config}}
    agents = [{"id": "x", "role": "ROLE-X"}, {"id": "y", "role": "ROLE-Y"}]
    code, _ = compile_maf(flow([node], agents=agents))
    script = tmp_path / "debate.py"
    script.write_text(
        code.replace("'yes' in str(r).lower()", f"{judge_says!r} in str(r).lower()")
        .replace(
            'if __name__ == "__main__":',
            'if __name__ == "__main__":\n    print("STATE", json.dumps(run_flow({})))\nif 0:',
        )
        .replace("import asyncio,", "import json, asyncio,")
    )
    with scripted_model() as (url, requests):
        env = _environment(str(tmp_path), url)
        command = [sys.executable, str(script)]
        done = subprocess.run(command, capture_output=True, text=True, env=env, cwd=tmp_path, timeout=90, check=False)
    lines = [line for line in done.stdout.splitlines() if line.startswith("STATE ")]
    assert lines, done.stderr[-2000:]
    return json.loads(lines[-1][6:]), [json.dumps(r["body"]["messages"]) for r in requests]


def test_maf_debate_takes_turns_until_max_rounds(tmp_path: Path) -> None:
    state, requests = run_debate({"max_rounds": 3}, tmp_path)
    assert state["answer"].splitlines() == ["[x]: SCRIPTED-REPLY", "[y]: SCRIPTED-REPLY", "[x]: SCRIPTED-REPLY"]
    judged = [r for r in requests if "Reply YES" in r]
    # only the last agent is judged, on what it just said and nothing earlier
    assert len(judged) == 1
    assert "VERDICT" in judged[0]
    assert "SCRIPTED-REPLY" in judged[0]
    assert "Begin the discussion" not in judged[0]


def test_maf_debate_ends_when_the_judge_says_so(tmp_path: Path) -> None:
    condition = {"type": "expr", "expr": "$.last_message contains 'AGREED'"}
    config = {"max_rounds": 6, "termination_condition": condition}
    state, requests = run_debate(config, tmp_path, judge_says="scripted")
    assert state["answer"].splitlines() == ["[x]: SCRIPTED-REPLY", "[y]: SCRIPTED-REPLY"]
    assert any("AGREED" in r for r in requests)


# ─── pauses (Microsoft) ──────────────────────────────────────────────────────


def ask(node_id: str, **extra: Any) -> dict:
    return {"id": node_id, "type": "hitl_breakpoint", "prompt": "?", **extra}


def load_maf(code: str) -> dict:
    namespace: dict = {}
    exec(compile(code, "<maf_generated>", "exec"), namespace)
    return namespace


def test_maf_pauses_with_one_output_key_in_parallel_branches_each_need_an_answer() -> None:
    nodes = [{"id": "fork", "type": "parallel_fork"}, ask("a", output_key="ok"), ask("b", output_key="ok")]
    edges = [("start", "fork"), ("fork", "a"), ("fork", "b"), ("a", "done"), ("b", "done")]
    namespace = load_maf(compile_maf(flow(nodes, edges))[0])
    paused: list[str] = []
    answers: dict[str, list] = {}
    for _ in range(3):
        try:
            asyncio.run(namespace["_run_flow_async"]({}, _hitl_resume=answers))
            break
        except namespace["_HitlPause"] as pause:
            paused.append(pause.node_id)
            answers[pause.node_id] = [True]
    assert paused == ["a", "b"]


def test_maf_refuses_answers_that_are_not_listed_per_node() -> None:
    namespace = load_maf(compile_maf(flow([ask("a")]))[0])
    with pytest.raises(TypeError, match="pause node"):
        asyncio.run(namespace["_run_flow_async"]({}, _hitl_resume={"a": {"approved": True}}))


# ─── fail_branch (Microsoft) ─────────────────────────────────────────────────

# the tool raises when the query is "bad"
MAY_FAIL = {
    "id": "call",
    "type": "tool_invoke",
    "tool_id": "echo",
    "input_map": {"query": "$.state.message"},
    "fail_branch": {"target": "rescue", "retry": {"max_attempts": 2}},
}
ECHO = {"echo": {"tool_ref": "echo"}}


def run_failing(nodes: list[dict], edges: list[Any], message: str, node: dict = MAY_FAIL) -> dict:
    code, _ = compile_maf(flow([node, *nodes], edges, tools=ECHO))
    stub = 'return "Tool echo is not yet configured in this runtime."'
    body = "if query == 'bad':\n            raise ValueError(query)\n        return query"
    assert stub in code
    return run_maf(code.replace(stub, body), {"message": message})


@pytest.mark.parametrize(("message", "ran"), [("good", {"next", "last"}), ("bad", {"rescue", "last"})])
def test_maf_fail_branch_runs_its_target_instead_of_what_follows(message: str, ran: set[str]) -> None:
    edges = [("start", "call"), ("call", "next"), ("next", "last"), ("rescue", "last"), ("last", "done")]
    state = run_failing([mark("next"), mark("rescue"), mark("last")], edges, message)
    assert took(state) == ran


@pytest.mark.parametrize(("message", "ran"), [("good", {"next"}), ("bad", set())])
def test_maf_fail_branch_to_the_output_ends_the_path(message: str, ran: set[str]) -> None:
    node = {**MAY_FAIL, "fail_branch": {"target": "done"}}
    state = run_failing([mark("next")], [("start", "call"), ("call", "next"), ("next", "done")], message, node)
    assert took(state) == ran


def test_maf_fail_branch_also_holds_back_a_conditional_edge_of_the_node() -> None:
    edges = [("start", "call"), when_yes("call", "next", "next"), ("next", "done"), ("rescue", "done")]
    assert took(run_failing([mark("next"), mark("rescue")], edges, "bad")) == {"rescue"}


def test_maf_fail_branch_of_a_parallel_branch() -> None:
    nodes = [{"id": "fork", "type": "parallel_fork"}, mark("other"), mark("next"), mark("rescue")]
    edges = [("start", "fork"), ("fork", "call"), ("fork", "other"), ("call", "next"), ("next", "done")]
    edges += [("other", "done"), ("rescue", "done")]
    assert took(run_failing(nodes, edges, "bad")) == {"other", "rescue"}
    assert took(run_failing(nodes, edges, "good")) == {"other", "next"}


def test_maf_fail_branch_to_a_node_outside_the_graph_still_raises() -> None:
    node = {**MAY_FAIL, "fail_branch": {"target": "nowhere"}}
    _, warnings = compile_maf(flow([node], tools=ECHO))
    assert any("not part of the graph" in w for w in warnings)
    with pytest.raises(RuntimeError, match="bad"):
        run_failing([], [("start", "call"), ("call", "done")], "bad", node)


# ─── parallel branches (Microsoft) ───────────────────────────────────────────

FORK = {"id": "fork", "type": "parallel_fork"}


@pytest.mark.parametrize("joined", [True, False], ids=["with-join", "without-join"])
def test_maf_a_parallel_branch_keeps_its_later_steps(joined: bool) -> None:
    end = "join" if joined else "done"
    nodes = [FORK, mark("a"), mark("a2"), mark("a3"), mark("b")]
    edges = [("start", "fork"), ("fork", "a"), ("fork", "b"), ("a", "a2"), ("a2", "a3"), ("a3", end), ("b", end)]
    if joined:
        nodes += [{"id": "join", "type": "parallel_join"}, mark("last")]
        edges += [("join", "last"), ("last", "done")]
    namespace = load_maf(compile_maf(flow(nodes, edges))[0])
    ran: list[str] = []

    async def started(node_id: str) -> None:
        ran.append(node_id)

    state = asyncio.run(namespace["_run_flow_async"]({}, on_node_start=started))
    assert took(state) == {"a", "a2", "a3", "b"} | ({"last"} if joined else set())
    assert ran.index("a") < ran.index("a2") < ran.index("a3")
    if joined:
        assert ran[-1] == "last"


def test_maf_a_parallel_branch_may_start_with_a_fork() -> None:
    inner = {"id": "inner", "type": "parallel_fork"}
    nodes = [FORK, inner, mark("a"), mark("b"), mark("c")]
    edges = [("start", "fork"), ("fork", "inner"), ("fork", "c"), ("inner", "a"), ("inner", "b")]
    edges += [("a", "done"), ("b", "done"), ("c", "done")]
    assert took(run_maf(compile_maf(flow(nodes, edges))[0], {})) == {"a", "b", "c"}
