"""Generated Python must parse whatever a valid flow calls its things, and carry its texts unchanged."""

from __future__ import annotations

import ast
import json
from pathlib import Path
from typing import Any

import pytest

from compiler import compile_crewai, compile_langgraph, compile_maf

GOLDEN = Path(__file__).resolve().parent / "exports" / "golden"
COMPILERS = {"langgraph": compile_langgraph, "crewai": compile_crewai, "microsoft_agent_framework": compile_maf}


def _flow(*nodes: dict, **extra: Any) -> dict:
    everything = [{"id": "in", "type": "input"}, *nodes, {"id": "out", "type": "output"}]
    edges = [{"from": a["id"], "to": b["id"]} for a, b in zip(everything, everything[1:], strict=False)]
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
    prompt = f"first line{break_}  indented{break_}{break_}last \"line\"{break_}"
    code, _ = COMPILERS[runtime](_flow(_llm(prompt_template=prompt, system_prompt=prompt)))
    texts = [n.value for n in ast.walk(ast.parse(code)) if isinstance(n, ast.Constant) and isinstance(n.value, str)]
    assert sum(text.count(prompt) for text in texts) >= 2
