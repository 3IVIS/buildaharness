"""A condition means the same in generated code as the grammar in codegen_guard.py says."""

from __future__ import annotations

import ast
import json
import re
import shutil
import subprocess
from typing import Any

import pytest

from compiler import compile_crewai, compile_langgraph, compile_maf, compile_mastra

STATE = {"done": False, "n": 3, "text": "a && b VERDICT", "tags": ["x"], "empty": None}

# (expression, extra condition keys, expected)
CASES: list[tuple[str, dict, bool]] = [
    ("$.state.n > 1 && !$.state.done", {}, True),
    ("!$.state.done", {}, True),
    ("not ($.state.n == 3 or $.state.done == true)", {}, False),
    ("$.state.done == false", {}, True),
    ("$.state.empty == null && $.state.n != null", {}, True),
    ("$.state.text contains 'VERDICT'", {}, True),
    ("$.state.text contains 'a && b' && $.state.n >= 3", {}, True),
    ("$.state.text contains 'true'", {}, False),
    ("'x' in $.state.tags || $.state.done", {}, True),
    ("$.state.done", {}, False),
    ("$.state.n", {"op": "gt", "value": 2}, True),
    ("$.state.text", {"op": "contains", "value": "VERDICT"}, True),
    ("$.state.text", {"op": "eq", "value": "no"}, False),
]


def _flow(expr: str, extra: dict) -> dict[str, Any]:
    branch = {"id": "b", "condition": {"type": "expr", "expr": expr, **extra}, "target": "yes"}
    nodes = [
        {"id": "in", "type": "input"},
        {"id": "route", "type": "condition", "branches": [branch], "default_target": "no"},
        {"id": "yes", "type": "llm_call", "prompt_template": "y", "output_key": "y"},
        {"id": "no", "type": "llm_call", "prompt_template": "n", "output_key": "n"},
    ]
    return {"spec_version": "0.2.0", "id": "f", "nodes": nodes, "edges": [{"from": "in", "to": "route"}]}


def _function(code: str, name: str) -> str:
    tree = ast.parse(code)
    node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == name)
    return ast.unparse(node)


def _routes(code: str, runtime: str) -> bool:
    """Runs only the generated router and its path lookup, which need no framework."""
    namespace: dict[str, Any] = {"re": re, "Any": Any, "FlowState": dict, "SKFlowState": dict}
    if runtime == "langgraph":
        exec(_function(code, "_resolve") + "\n" + _function(code, "route_route"), namespace)
        return namespace["route_route"](dict(STATE)) == "yes"
    exec(_function(code, "_resolve"), namespace)
    condition = re.search(r"\n    if (.*):\n        return 'yes'", code)
    assert condition, "no branch for 'yes' in the generated code"
    return bool(eval(condition.group(1), namespace, {"state": dict(STATE)}))  # noqa: S307


@pytest.mark.parametrize("expr, extra, expected", CASES, ids=[c[0] + str(c[1] or "") for c in CASES])
@pytest.mark.parametrize("runtime", ["langgraph", "microsoft_agent_framework"])
def test_a_python_router_takes_the_right_branch(runtime: str, expr: str, extra: dict, expected: bool) -> None:
    compiler = compile_langgraph if runtime == "langgraph" else compile_maf
    code, _ = compiler(_flow(expr, extra))
    assert _routes(code, runtime) is expected


@pytest.mark.parametrize("expr, extra, expected", CASES, ids=[c[0] + str(c[1] or "") for c in CASES])
def test_crewai_evaluates_the_condition(expr: str, extra: dict, expected: bool) -> None:
    flow = _flow(expr, extra)
    flow["nodes"].insert(1, {"id": "t", "type": "transform", "mode": "fn_ref", "fn_ref": "mod:fn"})
    code, _ = compile_crewai({**flow, "harness_meta": {"enabled": True}})
    call = re.search(r"if _eval_cond\((.*)\):\n", code)
    assert call, "this flow no longer compiles to a hybrid crew"
    namespace: dict[str, Any] = {"_flow_state": dict(STATE)}
    exec(_function(code, "_eval_cond"), namespace)
    assert namespace["_eval_cond"](ast.literal_eval(call.group(1))) is expected


@pytest.mark.skipif(shutil.which("node") is None, reason="needs node")
def test_mastra_conditions_evaluate_in_javascript() -> None:
    expressions = []
    for expr, extra, _ in CASES:
        code, _warnings = compile_mastra(_flow(expr, extra))
        match = re.search(r"\[async \(\{ inputData \}\) => Boolean\((.*)\), yesStep\],", code)
        assert match, f"no branch for {expr!r}"
        expressions.append(match.group(1))
    results = ", ".join(f"Boolean({e})" for e in expressions)
    script = f"const inputData = {json.dumps(STATE)};\nconsole.log(JSON.stringify([{results}]))"
    done = subprocess.run(["node", "-e", script], capture_output=True, text=True, check=True)
    got = {f"{c[0]} {c[1]}": value for c, value in zip(CASES, json.loads(done.stdout), strict=True)}
    assert got == {f"{c[0]} {c[1]}": c[2] for c in CASES}
