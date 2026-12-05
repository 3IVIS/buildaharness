"""Generated Python must parse whatever a valid flow calls its things, and carry its texts unchanged."""

from __future__ import annotations

import ast
from itertools import pairwise
from pathlib import Path
from typing import Any

import pytest

from compiler import compile_crewai, compile_langgraph, compile_maf

GOLDEN = Path(__file__).resolve().parents[2] / "packages" / "compiler" / "fixtures" / "golden"
COMPILERS = {"langgraph": compile_langgraph, "crewai": compile_crewai, "microsoft_agent_framework": compile_maf}


def _flow(*nodes: dict, **extra: Any) -> dict:
    everything = [{"id": "in", "type": "input"}, *nodes, {"id": "out", "type": "output"}]
    edges = [{"from": a["id"], "to": b["id"]} for a, b in pairwise(everything)]
    return {"spec_version": "0.2.0", "id": "f", "nodes": everything, "edges": edges, **extra}


def _llm(**more: Any) -> dict:
    return {"id": "ask", "type": "llm_call", "prompt_template": "hi", "output_key": "answer", **more}


@pytest.mark.parametrize(
    "golden",
    [p for runtime in COMPILERS for p in sorted((GOLDEN / runtime).glob("*.golden"))],
    ids=lambda p: f"{p.parent.name}-{p.stem}",
)
def test_every_golden_file_parses(golden: Path) -> None:
    ast.parse(golden.read_text())


@pytest.mark.parametrize("runtime", COMPILERS)
def test_a_retried_model_call_parses(runtime: str) -> None:
    code, _ = COMPILERS[runtime](_flow(_llm(fail_branch={"target": "out"}, prompt_template="first\nsecond")))
    ast.parse(code)


@pytest.mark.parametrize("runtime", COMPILERS)
@pytest.mark.parametrize("break_", ["\n", "\r\n", " ", "\x0c"], ids=["lf", "crlf", "u2028", "ff"])
def test_a_text_over_several_lines_reaches_the_model_as_written(runtime: str, break_: str) -> None:
    prompt = f'first line{break_}  indented{break_}{break_}last "line"{break_}'
    code, _ = COMPILERS[runtime](_flow(_llm(prompt_template=prompt, system_prompt=prompt)))
    texts = [n.value for n in ast.walk(ast.parse(code)) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
    assert sum(text.count(prompt) for text in texts) >= 2


@pytest.mark.parametrize("name", ["my-field", "class", "1st"])
def test_a_state_field_may_have_any_name_the_validator_allows(name: str) -> None:
    schema = {"type": "object", "properties": {name: {"type": "string"}}}
    code, _ = compile_langgraph(_flow(_llm(output_key=f"{name}-out"), state_schema=schema))
    namespace: dict = {}
    # only the state class is run: the rest of the module needs the framework
    start = next(i for i, line in enumerate(code.splitlines()) if line.startswith(("class FlowState", "FlowState = ")))
    block = code.splitlines()[start:]
    end = next(i for i, line in enumerate(block) if line.startswith("# ─── "))
    exec("from typing import Annotated, Any, TypedDict\nimport operator\n" + "\n".join(block[:end]), namespace)
    assert {name, f"{name}-out"} <= set(namespace["FlowState"].__annotations__)
    ast.parse(code)
