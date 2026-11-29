"""CrewAI export: the agents of an agent_debate take turns, up to the limit or until the condition holds."""

from __future__ import annotations

from pathlib import Path

import pytest

from compiler import compile_crewai
from tests.test_generated_crewai import _ask, _execute, _graph, _prompted, model

__all__ = ["model"]  # the fixture

_AGENTS = [{"id": a, "role": f"ROLE-{a.upper()}", "goal": "g", "backstory": "b"} for a in ("x", "y")]


def _debate(**config: object) -> dict:
    node = {"id": "d", "type": "agent_debate", "config": {"agents": ["x", "y"], "output_field": "talk", **config}}
    return _graph([node, _ask("after", "AFTER {{$.state.talk}}")], "in>d d>after", agents=_AGENTS)


def _speakers(result: dict) -> list[str]:
    """Who each turn's request was made as, in order."""
    turns = [r for r in result["asked"] if "Take your turn" in r]
    return ["x" if "You are ROLE-X" in r else "y" for r in turns]


def test_the_agents_take_turns_up_to_max_rounds(model, tmp_path: Path) -> None:
    result = _execute(_debate(max_rounds=3), model, tmp_path, {"input": "TOPIC-1"})
    assert result["status"] == "done", result.get("error")
    assert _speakers(result) == ["x", "y", "x"]
    turns = [r for r in result["asked"] if "Take your turn" in r]
    assert all("TOPIC-1" in r for r in turns)
    # each turn is given what was said before it
    assert "[ROLE-X]: SCRIPTED-REPLY" not in turns[0] and "[ROLE-X]: SCRIPTED-REPLY" in turns[1]
    assert result["state"]["talk"].splitlines() == [f"[ROLE-{a}]: SCRIPTED-REPLY" for a in "XYX"]
    assert _prompted(result, "AFTER [ROLE-X]: SCRIPTED-REPLY")


def test_without_a_topic_the_state_is_what_is_discussed(model, tmp_path: Path) -> None:
    result = _execute(_debate(max_rounds=1), model, tmp_path, {"message": "TOPIC-2"})
    assert result["status"] == "done", result.get("error")
    assert "TOPIC-2" in result["asked"][0]


@pytest.mark.parametrize(
    ("expr", "turns"),
    [("$.last_message contains 'SCRIPTED'", 1), ("$.last_message contains 'VERDICT'", 4), ("$.state.stop == 'now'", 1)],
)
def test_the_termination_condition_ends_the_debate(model, tmp_path: Path, expr: str, turns: int) -> None:
    spec = _debate(max_rounds=4, termination_condition={"type": "expr", "expr": expr})
    result = _execute(spec, model, tmp_path, {"stop": "now"})
    assert result["status"] == "done", result.get("error")
    assert len(_speakers(result)) == turns
    assert "_condition_errors" not in result["state"]


def test_what_is_not_carried_out_is_reported() -> None:
    config = {
        "agents": ["x", "ghost"],
        "speaker_selection": "custom",
        "speaker_selection_fn_ref": "m:f",
        "termination_condition": {"type": "fn_ref", "fn_ref": "m:g"},
    }
    code, warnings = compile_crewai(_debate(**config))
    assert "m:g" not in code and "m:f" not in code
    for part in ("agent 'ghost' is not in agents[]", "speaker_selection 'custom'", "with an expr is carried out"):
        assert any(part in w for w in warnings), part


def test_a_termination_condition_outside_the_grammar_is_refused() -> None:
    spec = _debate(termination_condition={"type": "expr", "expr": "__import__('os')"})
    with pytest.raises(Exception, match="unsupported condition expression"):
        compile_crewai(spec)
