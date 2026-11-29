"""Pauses for a person in the Microsoft export, through POST /run and /run/{id}/resume with the real runtime."""

from __future__ import annotations

from itertools import pairwise

import pytest

import run_api
from tests.exports.scripted_model import REPLY, scripted_model
from tests.test_run_resume import MAF, _copy, _events, _flow, _pause, _paused_at, _resumed, _start, _state, _status


@pytest.fixture(autouse=True)
def maf():
    pytest.importorskip("semantic_kernel")


# ─── each pause needs its own answer ─────────────────────────────────────────

SAME_KEY = _flow(
    _pause("one", output_key="decision"),
    _pause("two", output_key="decision"),
    _copy("last", "message", "after"),
)


@pytest.mark.parametrize("restart", [False, True])
async def test_two_pauses_with_one_output_key_each_need_an_answer(client, auth_headers, restart) -> None:
    job_id = await _start(client, auth_headers, MAF, SAME_KEY, {"message": "hello"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "one"
    for answer, following in [({"n": 1}, "two"), ({"n": 2}, None)]:
        if restart:
            run_api._maf_runtime_state.clear()
        job = await _resumed(client, auth_headers, job_id, answer, SAME_KEY if restart else None)
        if following:
            assert _paused_at(job) == following
    assert _state(job)["decision"] == {"n": 2}


async def test_a_value_already_in_state_does_not_answer_a_pause(client, auth_headers) -> None:
    schema = {"type": "object", "properties": {"decision": {"type": "string"}}, "required": ["decision"]}
    spec = _flow(_pause("one", output_key="decision"), state_schema=schema)
    job_id = await _start(client, auth_headers, MAF, spec, {"decision": "yes"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "one"
    assert _state(await _resumed(client, auth_headers, job_id, {"ok": True}))["decision"] == {"ok": True}


async def test_a_pause_in_a_loop_asks_every_time_round(client, auth_headers) -> None:
    check = {
        "id": "check",
        "type": "condition",
        "branches": [{"condition": {"type": "expr", "expr": "$.state.decision.again == 'yes'"}, "target": "ask"}],
        "default_target": "done",
    }
    spec = _flow(_pause("ask", output_key="decision"), check, edges=[("start", "ask"), ("ask", "check")])
    job_id = await _start(client, auth_headers, MAF, spec)
    assert _paused_at(await _status(client, auth_headers, job_id)) == "ask"
    assert _paused_at(await _resumed(client, auth_headers, job_id, {"again": "yes"})) == "ask"
    assert _state(await _resumed(client, auth_headers, job_id, {"again": "no"}))["decision"] == {"again": "no"}


# ─── tool_approval: human ────────────────────────────────────────────────────


@pytest.fixture
def model(monkeypatch):
    with scripted_model() as (url, requests):
        monkeypatch.setenv("OPENAI_BASE_URL", url)
        monkeypatch.setenv("OPENAI_API_KEY", "unused")
        yield requests


def _agent(node_id: str) -> dict:
    config = {"agent_ref": "w", "tool_approval": "human", "output_field": f"from_{node_id}"}
    return {"id": node_id, "type": "agent_role", "config": config}


AGENTS = [{"id": "w", "role": "Writer"}]


async def test_an_approved_agent_runs_and_does_not_ask_again(client, auth_headers, model) -> None:
    spec = _flow(_agent("first"), _agent("second"), agents=AGENTS)
    job_id = await _start(client, auth_headers, MAF, spec)
    assert _paused_at(await _status(client, auth_headers, job_id)) == "first"
    assert not model
    # as the canvas sends it: a text per field
    assert _paused_at(await _resumed(client, auth_headers, job_id, {"approved": "yes"})) == "second"
    state = _state(await _resumed(client, auth_headers, job_id, {"approved": True}))
    assert state["from_first"] == state["from_second"] == REPLY


@pytest.mark.parametrize("answer", [{"approved": False}, {"approved": "no"}, {}], ids=["false", "no", "empty"])
async def test_an_agent_that_is_not_approved_does_not_run(client, auth_headers, model, answer) -> None:
    spec = _flow(_agent("first"), agents=AGENTS)
    job_id = await _start(client, auth_headers, MAF, spec)
    state = _state(await _resumed(client, auth_headers, job_id, answer))
    assert state["from_first"] == "Tool call rejected by human reviewer."
    assert not model


# ─── fail_branch ─────────────────────────────────────────────────────────────


@pytest.mark.parametrize("after_a_pause", [False, True])
async def test_a_node_that_took_its_fail_branch_is_shown_as_failed(client, auth_headers, after_a_pause) -> None:
    pause = [_pause("review")] if after_a_pause else []
    chain = ["start", *[n["id"] for n in pause], "call", "done"]
    spec = _flow(
        *pause,
        # no such tool, so every attempt raises
        {"id": "call", "type": "tool_invoke", "tool_id": "missing", "fail_branch": {"target": "fallback"}},
        _copy("fallback", "message", "after"),
        edges=[*pairwise(chain), ("fallback", "done")],
    )
    job_id = await _start(client, auth_headers, MAF, spec, {"message": "hello"})
    if after_a_pause:
        job = await _resumed(client, auth_headers, job_id, {"ok": True})
    else:
        job = await _status(client, auth_headers, job_id)
    assert _state(job)["after"] == "hello"
    assert _events(job)["call"][-2:] == ["running", "error"]
    assert _events(job)["fallback"][-2:] == ["running", "done"]
