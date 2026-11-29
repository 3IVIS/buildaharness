"""CrewAI export: code that parses whatever a valid flow calls its things, and does what the flow says when run."""

from __future__ import annotations

import ast
import json
import re
import subprocess
import sys
from itertools import pairwise
from pathlib import Path
from typing import Any

import pytest

from compiler import compile_crewai
from tests.exports.baseline import HERE, _environment
from tests.exports.scripted_model import REPLY, scripted_model


@pytest.fixture(scope="module")
def model():
    with scripted_model() as endpoint:
        yield endpoint


def _execute(spec: dict, model: tuple, tmp_path: Path, inputs: dict | None = None, **modules: str) -> dict:
    """Run the export of `spec` as run_api does, against the scripted model. `modules` are importable by fn_ref."""
    pytest.importorskip("crewai")
    for name, source in modules.items():
        (tmp_path / f"{name}.py").write_text(source)
    flow = tmp_path / "flow.json"
    flow.write_text(json.dumps(spec))
    base_url, requests = model
    before = len(requests)
    runner = f"import sys; sys.path[:0] = [{str(tmp_path)!r}, {str(HERE)!r}]; import run_export; run_export.main()"
    done = subprocess.run(
        [sys.executable, "-c", runner, "crewai", str(flow), json.dumps(inputs or {})],
        capture_output=True,
        text=True,
        env=_environment(str(tmp_path), base_url),
        cwd=tmp_path,
        timeout=90,
        stdin=subprocess.DEVNULL,
        check=False,
    )
    lines = [line for line in done.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, done.stderr[-2000:]
    result = json.loads(lines[-1][7:])
    if result["status"] == "done":
        result.update(json.loads(result.pop("output")))
    # what each model request asked, in order
    result["asked"] = [json.dumps(r["body"].get("messages", [])) for r in requests[before:]]
    return result


def _task_list(code: str) -> list[str]:
    found = re.search(r"^    tasks=\[(.*)\],$", code, re.MULTILINE)
    assert found, "no task list in the generated code"
    return found[1].split(", ")


def _flow(*nodes: dict, **extra: Any) -> dict:
    everything = [{"id": "in", "type": "input"}, *nodes, {"id": "out", "type": "output"}]
    edges = [{"from": a["id"], "to": b["id"]} for a, b in pairwise(everything)]
    return {"spec_version": "0.2.0", "id": "f", "nodes": everything, "edges": edges, **extra}


def _llm(**more: Any) -> dict:
    return {"id": "ask", "type": "llm_call", "prompt_template": "hi", "output_key": "answer", **more}


def _role(agent: str, **more: Any) -> dict:
    return {"id": "work", "type": "agent_role", "config": {"agent_ref": agent, "task_description": "do"}, **more}


def _assigned(code: str) -> set[str]:
    return {
        t.id
        for n in ast.walk(ast.parse(code))
        if isinstance(n, ast.Assign)
        for t in n.targets
        if isinstance(t, ast.Name)
    }


@pytest.mark.parametrize("name", ["class", "None", "lambda", "crew", "Agent"])
def test_an_agent_may_be_named_like_a_python_word(name: str) -> None:
    agents = [{"id": name, "role": "r", "goal": "g", "backstory": "b"}]
    flow_config = {"process_type": "hierarchical", "manager_agent_ref": name}
    code, _ = compile_crewai(_flow(_role(name), agents=agents, flow_config=flow_config))
    assert f"{name}_" in _assigned(code)
    assert f"agent={name}_," in code


@pytest.mark.parametrize("source", ["local", "stub"])
def test_a_tool_may_be_named_like_a_python_word(source: str) -> None:
    tool = {"source": "local", "tool_ref": "pkg:run"} if source == "local" else {}
    agents = [{"id": "a", "tools": ["class"]}]
    use = {"id": "use", "type": "tool_invoke", "tool_id": "class"}
    code, _ = compile_crewai(_flow(use, tools={"class": tool}, agents=agents))
    assert "class_" in _assigned(code)
    assert code.count("tools=[class_],") == 2


def test_an_array_property_may_come_before_a_scalar_one() -> None:
    schema = {
        "tags": {"type": "array"},
        "query": {"type": "string"},
        "ids": {"type": "array"},
        "n": {"type": "integer"},
    }
    tool = {"source": "local", "tool_ref": "pkg:run", "input_schema": schema}
    code, _ = compile_crewai(_flow(_llm(), tools={"find": tool}))
    run = next(n for n in ast.walk(ast.parse(code)) if isinstance(n, ast.FunctionDef) and n.name == "_run")
    assert [a.arg for a in run.args.args] == ["self", "query", "n", "tags", "ids"]
    assert len(run.args.defaults) == 2


_FN = {"id": "shout", "type": "transform", "mode": "fn_ref", "fn_ref": "steps:count"}
_STEPS = "def count(state):\n    return {'runs': state.get('runs', 0) + 1, 'saw': state.get('response_draft')}\n"


@pytest.mark.parametrize("extra", [{"harness_meta": {"enabled": True}}, {"nodes": [_FN]}], ids=["harness", "fn_ref"])
def test_with_only_one_of_harness_and_fn_ref_every_step_is_in_the_crew(extra: dict) -> None:
    nodes: list[dict[str, Any]] = [
        {"id": "approve", "type": "hitl_breakpoint"},
        {"id": "save", "type": "memory_write", "store_id": "s", "key_expr": "k", "value_expr": "v"},
        {"id": "route", "type": "condition", "branches": [{"target": "ask"}]},
        _llm(),
    ]
    spec = _flow(*extra.get("nodes", []), *nodes)
    spec.update({k: v for k, v in extra.items() if k != "nodes"})
    tasks = _task_list(compile_crewai(spec)[0])
    assert {"task_approve", "task_save", "task_route", "task_ask"} <= set(tasks)


def test_a_fn_ref_after_the_agent_runs_once_and_sees_its_answer(model, tmp_path: Path) -> None:
    after = {**_FN, "id": "after"}
    route = {
        "id": "route",
        "type": "condition",
        "branches": [{"condition": {"expr": "$.state.runs == 1"}, "target": "out"}],
    }
    spec = _flow(
        {**_FN, "fn_ref": "steps:before"},
        _role("a"),
        after,
        route,
        agents=[{"id": "a", "role": "r", "goal": "g", "backstory": "b"}],
        harness_meta={"enabled": True},
    )
    steps = _STEPS + "def before(state):\n    return {'first': state.get('first', 0) + 1}\n"
    result = _execute(spec, model, tmp_path, steps=steps)
    assert result["status"] == "done", result.get("error")
    state = result["state"]
    assert (state["first"], state["runs"], state["saw"]) == (1, 1, REPLY)
    assert state["_route_route"] == "out"


# ─── Steps CrewAI has no counterpart for ─────────────────────────────────────


def _graph(nodes: list[dict], edges: str, **extra: Any) -> dict:
    """A flow from nodes and edges written as "a>b b>c"."""
    pairs = [dict(zip(("from", "to"), edge.split(">"), strict=True)) for edge in edges.split()]
    return {
        "spec_version": "0.2.0",
        "id": "f",
        "nodes": [{"id": "in", "type": "input"}, *nodes],
        "edges": pairs,
        **extra,
    }


def _ask(node: str, prompt: str, **more: Any) -> dict:
    return {"id": node, "type": "llm_call", "prompt_template": prompt, **more}


def _route(expr: str, target: str, default: str, node: str = "route") -> dict:
    branches = [{"condition": {"expr": expr}, "target": target}]
    return {"id": node, "type": "condition", "branches": branches, "default_target": default}


def _asked(result: dict, text: str) -> int:
    return sum(text in request for request in result["asked"])


def _prompted(result: dict, text: str) -> bool:
    """The task of some request was this text (not merely context handed on from an earlier one)."""
    return any(re.search(rf"Current Task: [^\"]*{re.escape(text)}", request) for request in result["asked"])


@pytest.mark.parametrize(
    ("message", "taken", "other"), [("yes", "BRANCH-A", "BRANCH-B"), ("no", "BRANCH-B", "BRANCH-A")]
)
def test_a_condition_runs_only_the_branch_it_chooses(
    model, tmp_path: Path, message: str, taken: str, other: str
) -> None:
    spec = _graph(
        [
            _route("$.state.message == 'yes'", "a", "b"),
            _ask("a", "BRANCH-A"),
            _ask("b", "BRANCH-B"),
            _ask("after", "AFTER"),
        ],
        "in>route route>a route>b a>after b>after",
    )
    result = _execute(spec, model, tmp_path, {"message": message})
    assert result["status"] == "done", result.get("error")
    assert _prompted(result, taken)
    assert _prompted(result, "AFTER")
    assert not _prompted(result, other)


def test_a_condition_reads_the_model_answer_and_a_skipped_branch_skips_what_follows(model, tmp_path: Path) -> None:
    spec = _graph(
        [
            _ask("first", "FIRST", output_key="verdict"),
            _route("$.state.verdict == 'SCRIPTED-REPLY'", "good", "bad"),
            _ask("good", "GOOD"),
            _ask("bad", "BAD"),
            _ask("later", "LATER"),
        ],
        "in>first first>route route>good route>bad bad>later",
    )
    result = _execute(spec, model, tmp_path)
    assert result["status"] == "done", result.get("error")
    assert _prompted(result, "GOOD")
    assert not _prompted(result, "BAD")
    assert not _prompted(result, "LATER")


def test_a_mapping_and_a_fn_ref_are_carried_out_in_code(model, tmp_path: Path) -> None:
    mapping = [{"from": "$.state.message", "to": "$.state.copied"}]
    spec = _graph(
        [
            {"id": "copy", "type": "transform", "mode": "mapping", "mapping": mapping},
            {"id": "loud", "type": "transform", "mode": "fn_ref", "fn_ref": "steps:shout"},
            _ask("ask", "COPY={{$.state.copied}} LOUD={{$.state.loud}}"),
        ],
        "in>copy copy>loud loud>ask",
    )
    steps = "def shout(state):\n    return {'loud': state['copied'].upper()}\n"
    result = _execute(spec, model, tmp_path, {"message": "hello"}, steps=steps)
    assert result["status"] == "done", result.get("error")
    assert _prompted(result, "COPY=hello LOUD=HELLO")
    assert len(result["asked"]) == 1


def test_memory_is_written_and_read_in_code(model, tmp_path: Path) -> None:
    spec = _graph(
        [
            {
                "id": "save",
                "type": "memory_write",
                "store_id": "n",
                "key_expr": "$.state.who",
                "value_expr": "$.state.secret",
            },
            {"id": "load", "type": "memory_read", "store_id": "n", "key_expr": "$.state.who", "output_key": "recalled"},
            _ask("ask", "RECALLED={{$.state.recalled}}"),
        ],
        "in>save save>load load>ask",
        memory_stores={"n": {"type": "key_value", "backend": "in_memory"}},
    )
    result = _execute(spec, model, tmp_path, {"who": "me", "secret": "S3CRET"})
    assert result["status"] == "done", result.get("error")
    assert _prompted(result, "RECALLED=S3CRET")
    assert len(result["asked"]) == 1


def test_a_flow_of_code_steps_alone_finishes(model, tmp_path: Path) -> None:
    spec = _graph(
        [{"id": "save", "type": "memory_write", "store_id": "n", "key_expr": "k", "value_expr": "v"}],
        "in>save",
    )
    result = _execute(spec, model, tmp_path)
    assert (result["status"], result.get("result"), result["asked"]) == ("done", "Done.", [])


def test_a_store_the_export_cannot_use_is_reported() -> None:
    spec = _graph(
        [{"id": "load", "type": "memory_read", "store_id": "n", "key_expr": "k", "output_key": "o"}],
        "in>load",
        memory_stores={"n": {"type": "key_value", "backend": "postgres"}},
    )
    _, warnings = compile_crewai(spec)
    assert any("'postgres' is not implemented" in w for w in warnings)


def test_a_condition_that_chooses_a_loop_stops_the_run(model, tmp_path: Path) -> None:
    spec = _graph(
        [
            _ask("draft", "DRAFT"),
            _route("true", "revise", "done", "check"),
            _ask("revise", "REVISE"),
            _ask("done", "DONE"),
        ],
        "in>draft draft>check check>revise check>done revise>check",
    )
    _, warnings = compile_crewai(spec)
    assert any("loop 'revise' → 'check'" in w for w in warnings)
    result = _execute(spec, model, tmp_path)
    assert result["status"] == "error"
    assert "loops back" in result["error"]
    assert not _prompted(result, "REVISE")


FLOWS = sorted((HERE.parents[2] / "flows").glob("*.json"))


@pytest.mark.parametrize("flow", FLOWS, ids=lambda p: p.stem)
def test_a_task_takes_context_only_from_tasks_made_before_it(flow: Path) -> None:
    made: set[str] = set()
    for statement in ast.parse(compile_crewai(json.loads(flow.read_text()))[0]).body:
        if isinstance(statement, ast.Assign) and isinstance(statement.value, ast.Call):
            for keyword in statement.value.keywords:
                if keyword.arg == "context":
                    assert isinstance(keyword.value, ast.List)
                    assert {name.id for name in keyword.value.elts if isinstance(name, ast.Name)} <= made
            made.update(t.id for t in statement.targets if isinstance(t, ast.Name))


@pytest.mark.parametrize("name", ["flow-llm-planner-meta", "flow-parallel-research"])
def test_the_example_flow_starts(model, tmp_path: Path, name: str) -> None:
    spec = json.loads(next(f for f in FLOWS if f.stem == name).read_text())
    inputs = {field: "hello" for field in spec["state_schema"]["properties"]}
    result = _execute(spec, model, tmp_path, inputs)
    # a flow with an approval step ends at the console prompt, which nobody here answers
    assert result["status"] in ("done", "asked-console"), result.get("error")


@pytest.mark.parametrize("manager", [None, "boss"])
def test_a_hierarchical_crew_runs(model, tmp_path: Path, manager: str | None) -> None:
    agents = [{"id": a, "role": a, "goal": "g", "backstory": "b"} for a in ("boss", "a")]
    flow_config = {"process_type": "hierarchical", **({"manager_agent_ref": manager} if manager else {})}
    spec = _graph(
        [{"id": "fork", "type": "parallel_fork"}, _ask("one", "ONE"), _ask("two", "TWO")],
        "in>fork fork>one fork>two",
        agents=agents,
        flow_config=flow_config,
    )
    result = _execute(spec, model, tmp_path)
    assert result["status"] == "done", result.get("error")


@pytest.mark.parametrize("kind", ["llm_call", "agent_role"])
def test_fork_branches_that_share_an_agent_run_together(model, tmp_path: Path, kind: str) -> None:
    def branch(node: str, prompt: str) -> dict:
        if kind == "llm_call":
            return _ask(node, prompt)
        return {"id": node, "type": "agent_role", "config": {"agent_ref": "a", "task_description": prompt}}

    spec = _graph(
        [{"id": "fork", "type": "parallel_fork"}, branch("one", "ONE"), branch("two", "TWO"), _ask("after", "AFTER")],
        "in>fork fork>one fork>two one>after two>after",
        agents=[{"id": "a", "role": "r", "goal": "g", "backstory": "b"}],
    )
    result = _execute(spec, model, tmp_path)
    assert result["status"] == "done", result.get("error")
    assert _prompted(result, "ONE")
    assert _prompted(result, "TWO")
    assert _prompted(result, "AFTER")
