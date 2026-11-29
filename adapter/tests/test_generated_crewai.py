"""CrewAI export: code that parses whatever a valid flow calls its things, and does what the flow says when run."""

from __future__ import annotations

import ast
from itertools import pairwise
from typing import Any

import pytest

from compiler import compile_crewai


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
