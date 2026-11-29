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
    return re.search(r"^    tasks=\[(.*)\],$", code, re.MULTILINE)[1].split(", ")


def _flow(*nodes: dict, **extra: Any) -> dict:
    everything = [{"id": "in", "type": "input"}, *nodes, {"id": "out", "type": "output"}]
    edges = [{"from": a["id"], "to": b["id"]} for a, b in pairwise(everything)]
    return {"spec_version": "0.2.0", "id": "f", "nodes": everything, "edges": edges, **extra}


def _llm(**more: Any) -> dict:
    return {"id": "ask", "type": "llm_call", "prompt_template": "hi", "output_key": "answer", **more}


def _role(agent: str, **more: Any) -> dict:
    return {"id": "work", "type": "agent_role", "config": {"agent_ref": agent, "task_description": "do"}, **more}


def _assigned(code: str) -> set[str]:
    return {t.id for n in ast.walk(ast.parse(code)) if isinstance(n, ast.Assign) for t in n.targets if isinstance(t, ast.Name)}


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
    schema = {"tags": {"type": "array"}, "query": {"type": "string"}, "ids": {"type": "array"}, "n": {"type": "integer"}}
    tool = {"source": "local", "tool_ref": "pkg:run", "input_schema": schema}
    code, _ = compile_crewai(_flow(_llm(), tools={"find": tool}))
    run = next(n for n in ast.walk(ast.parse(code)) if isinstance(n, ast.FunctionDef) and n.name == "_run")
    assert [a.arg for a in run.args.args] == ["self", "query", "n", "tags", "ids"]
    assert len(run.args.defaults) == 2


_FN = {"id": "shout", "type": "transform", "mode": "fn_ref", "fn_ref": "steps:count"}
_STEPS = "def count(state):\n    return {'runs': state.get('runs', 0) + 1, 'saw': state.get('response_draft')}\n"


@pytest.mark.parametrize("extra", [{"harness_meta": {"enabled": True}}, {"nodes": [_FN]}], ids=["harness", "fn_ref"])
def test_with_only_one_of_harness_and_fn_ref_every_step_is_in_the_crew(extra: dict) -> None:
    nodes = [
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
