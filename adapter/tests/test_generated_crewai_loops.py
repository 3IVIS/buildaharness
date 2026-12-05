"""CrewAI export: loops are run again from where they go back to, and stop at the run limit."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from compiler import compile_crewai
from tests.test_generated_crewai import _ask, _execute, _graph, _prompted, _route, model

__all__ = ["model"]  # the fixture

# counts how often a step ran; `again` says whether the loop goes round once more
_STEPS = """
def tick(state):
    n = state.get('n', 0) + 1
    return {'n': n, 'again': 'yes' if n < state.get('rounds', 3) else 'no'}
"""


def _fn(node: str, fn: str = "tick") -> dict:
    return {"id": node, "type": "transform", "mode": "fn_ref", "fn_ref": f"steps:{fn}"}


def _times(result: dict, text: str) -> int:
    """How many requests had this as their own task."""
    return sum(f"Current Task: {text}" in request for request in result["asked"])


def _loop_back_to_the_start() -> dict:
    """draft → count → check, which goes back to draft or on to done."""
    return _graph(
        [
            _ask("draft", "DRAFT [{{$.state.n}}]", output_key="answer"),
            _fn("count"),
            _route("$.state.again == 'yes'", "draft", "done", "check"),
            _ask("done", "DONE after {{$.state.n}}"),
        ],
        "in>draft draft>count count>check check>draft check>done",
    )


def test_a_condition_goes_round_until_it_chooses_to_leave(model, tmp_path: Path) -> None:
    result = _execute(_loop_back_to_the_start(), model, tmp_path, {"rounds": 3}, steps=_STEPS)
    assert result["status"] == "done", result.get("error")
    assert result["state"]["n"] == 3
    assert [_times(result, f"DRAFT [{n}]") for n in ("", "1", "2")] == [1, 1, 1]
    assert _times(result, "DONE after 3") == 1
    assert len(result["asked"]) == 4


def test_a_loop_that_is_never_entered_again_runs_once(model, tmp_path: Path) -> None:
    result = _execute(_loop_back_to_the_start(), model, tmp_path, {"rounds": 1}, steps=_STEPS)
    assert result["status"] == "done", result.get("error")
    assert result["state"]["n"] == 1
    assert len(result["asked"]) == 2


def test_a_loop_that_never_leaves_stops_at_the_limit(model, tmp_path: Path) -> None:
    result = _execute(_loop_back_to_the_start(), model, tmp_path, {"rounds": 1000}, steps=_STEPS)
    assert result["status"] == "error"
    assert "ran 25 times" in result["error"]
    assert len(result["asked"]) == 25
    assert not _prompted(result, "DONE")


def test_the_branch_that_goes_back_runs_only_when_chosen(model, tmp_path: Path) -> None:
    spec = _graph(
        [
            _fn("count"),
            _route("$.state.again == 'yes'", "revise", "done", "check"),
            _ask("revise", "REVISE {{$.state.n}}"),
            _ask("done", "DONE"),
        ],
        "in>count count>check check>revise check>done revise>count",
    )
    result = _execute(spec, model, tmp_path, {"rounds": 3}, steps=_STEPS)
    assert result["status"] == "done", result.get("error")
    assert result["state"]["n"] == 3
    assert [_times(result, f"REVISE {n}") for n in (1, 2, 3)] == [1, 1, 0]
    assert _times(result, "DONE") == 1


def test_a_loop_inside_a_loop(model, tmp_path: Path) -> None:
    steps = """
def inner(state):
    i = state.get('i', 0) + 1
    return {'i': i, 'more_inner': 'yes' if i % 2 else 'no'}

def outer(state):
    o = state.get('o', 0) + 1
    return {'o': o, 'more_outer': 'yes' if o < 2 else 'no'}
"""
    spec = _graph(
        [
            _ask("head", "HEAD"),
            _fn("work", "inner"),
            _route("$.state.more_inner == 'yes'", "work", "tally", "small"),
            _fn("tally", "outer"),
            _route("$.state.more_outer == 'yes'", "head", "done", "big"),
            _ask("done", "DONE"),
        ],
        "in>head head>work work>small small>work small>tally tally>big big>head big>done",
    )
    result = _execute(spec, model, tmp_path, {"start": "go"}, steps=steps)
    assert result["status"] == "done", result.get("error")
    # twice round the outer loop, twice round the inner one each time
    assert (result["state"]["i"], result["state"]["o"]) == (4, 2)
    assert (_times(result, "HEAD"), _times(result, "DONE")) == (2, 1)


def test_an_agent_task_in_a_loop_keeps_its_agent_and_sees_earlier_answers(model, tmp_path: Path) -> None:
    config = {"agent_ref": "a", "task_description": "WRITE {{$.state.n}}"}
    spec = _graph(
        [
            {"id": "write", "type": "agent_role", "config": config},
            _fn("count"),
            _route("$.state.again == 'yes'", "write", "end", "check"),
            {"id": "end", "type": "output"},
        ],
        "in>write write>count count>check check>write check>end",
        agents=[{"id": "a", "role": "ROLE-A", "goal": "g", "backstory": "b"}],
    )
    result = _execute(spec, model, tmp_path, {"rounds": 2}, steps=_STEPS)
    assert result["status"] == "done", result.get("error")
    second = [r for r in result["asked"] if "Current Task: WRITE 1" in r]
    assert len(second) == 1 and "ROLE-A" in second[0] and "SCRIPTED-REPLY" in second[0]
    # the run ends with the loop, and its result is what the last step of the last round wrote
    assert json.loads(result["result"]) == {"n": 2, "again": "no"}


def test_a_loop_is_reported_and_one_without_a_way_out_is_named() -> None:
    _, warnings = compile_crewai(_loop_back_to_the_start())
    assert any("loop 'check' → 'draft'" in w and "25 times" in w for w in warnings)
    spec = _graph([_fn("a"), _fn("b"), {"id": "end", "type": "output"}], "in>a a>b b>a b>end")
    _, warnings = compile_crewai(spec)
    assert any("has no condition that could leave it" in w for w in warnings)


@pytest.mark.parametrize("process", ["sequential", "hierarchical"])
def test_a_loop_with_parallel_branches_goes_round(model, tmp_path: Path, process: str) -> None:
    spec = _graph(
        [
            {"id": "fork", "type": "parallel_fork"},
            _ask("one", "ONE [{{$.state.n}}]"),
            _ask("two", "TWO [{{$.state.n}}]"),
            _fn("count"),
            _route("$.state.again == 'yes'", "fork", "end", "check"),
            {"id": "end", "type": "output"},
        ],
        "in>fork fork>one fork>two one>count two>count count>check check>fork check>end",
        flow_config={"process_type": process},
    )
    result = _execute(spec, model, tmp_path, {"rounds": 2}, steps=_STEPS)
    assert result["status"] == "done", result.get("error")
    assert result["state"]["n"] == 2
    for branch in ("ONE", "TWO"):
        first, again = (_times(result, f"{branch} [{n}]") for n in ("", "1"))
        # a hierarchical manager is offered delegation tools, in the second round as in the first
        assert first == again == (2 if process == "hierarchical" else 1)


def test_a_tool_step_in_a_loop_has_its_tool_each_time(model, tmp_path: Path) -> None:
    spec = _graph(
        [
            {"id": "use", "type": "tool_invoke", "tool_id": "look"},
            _fn("count"),
            _route("$.state.again == 'yes'", "use", "end", "check"),
            {"id": "end", "type": "output"},
        ],
        "in>use use>count count>check check>use check>end",
        tools={"look": {"tool_ref": "x:y", "source": "mcp", "mcp_server_url": "${URL}", "description": "d"}},
    )
    result = _execute(spec, model, tmp_path, {"rounds": 3}, steps=_STEPS)
    assert result["status"] == "done", result.get("error")
    # the scripted model calls an offered tool once in each of the three conversations
    assert sum("TOOL:hello" in request for request in result["asked"]) == 3
