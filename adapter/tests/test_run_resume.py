"""How the API runs and resumes generated flows: POST /run and /run/{id}/resume with the real compiler and runtimes.

The flows call no model, so nothing needs a running stack.
"""

from __future__ import annotations

import json
from itertools import pairwise
from typing import Any

import pytest

import run_api

MAF = "microsoft_agent_framework"


def _flow(*nodes: dict, edges: list[tuple[str, str]] | None = None, **extra: Any) -> dict:
    """input → the nodes in order → output, unless edges are given."""
    every = [{"id": "start", "type": "input"}, *nodes, {"id": "done", "type": "output"}]
    pairs = edges or list(pairwise(n["id"] for n in every))
    return {
        "spec_version": "0.2.0",
        "id": "resume-flow",
        "name": "resume-flow",
        "nodes": every,
        "edges": [{"type": "direct", "from": a, "to": b} for a, b in pairs],
        **extra,
    }


def _copy(node_id: str, source: str, target: str) -> dict:
    return {"id": node_id, "type": "transform", "mapping": [{"from": f"$.state.{source}", "to": target}]}


def _pause(node_id: str, **extra: Any) -> dict:
    return {"id": node_id, "type": "hitl_breakpoint", "prompt": "Approve?", **extra}


async def _start(client, headers, runtime: str, spec: dict, inputs: dict | None = None) -> str:
    r = await client.post(f"/run?runtime={runtime}", json={"spec": spec, "inputs": inputs or {}}, headers=headers)
    assert r.status_code == 202, r.text
    return r.json()["job_id"]


async def _status(client, headers, job_id: str) -> dict:
    return (await client.get(f"/run/{job_id}", headers=headers)).json()


async def _resume(client, headers, job_id: str, payload: dict, spec: dict | None = None):
    body: dict = {"payload": payload, **({"spec": spec} if spec else {})}
    return await client.post(f"/run/{job_id}/resume", json=body, headers=headers)


async def _resumed(client, headers, job_id: str, payload: dict, spec: dict | None = None) -> dict:
    r = await _resume(client, headers, job_id, payload, spec)
    assert r.status_code == 202, r.text
    return await _status(client, headers, job_id)


def _paused_at(job: dict) -> str:
    assert job["status"] == "paused", job
    return job["hitl_state"]["node_id"]


def _state(job: dict) -> dict:
    assert job["status"] == "done", job
    return json.loads(job["result"][job["result"].index("{") :])


def _events(job: dict) -> dict[str, list[str]]:
    """node id → its statuses, in the order they were recorded."""
    seen: dict[str, list[str]] = {}
    for event in job["node_events"]:
        seen.setdefault(event["node_id"], []).append(event["status"])
    return seen


def _broken() -> dict:
    """A contradiction that blocks, in full (the shape of the TypeScript schema, which both modes accept): the node
    service checks a flow-state world model strictly (D4). Written as a dict so the test needs no `harness` import."""
    return {
        "id": "c1",
        "type": "pairwise",
        "severity": "SYSTEM_BREAKING",
        "scope": "global",
        "involved_belief_ids": [],
        "description": "d",
    }


def _typed(*keys: str) -> dict:
    return {"type": "object", "properties": {key: {"type": "string"} for key in keys}}


TWO_PAUSES = _flow(
    _copy("first", "message", "seen"),
    _pause("one", output_key="answer_one"),
    _pause("two", output_key="answer_two"),
    _copy("last", "message", "after"),
)


# ─── CrewAI ──────────────────────────────────────────────────────────────────


@pytest.fixture
def crewai(monkeypatch):
    pytest.importorskip("crewai")
    # The flow calls no model; the generated agents still need an endpoint to be built.
    for name, value in {
        "OPENAI_BASE_URL": "http://127.0.0.1:9/v1",
        "OPENAI_API_KEY": "unused",
        "CREWAI_DISABLE_TELEMETRY": "true",
        "CREWAI_TRACING_ENABLED": "false",
        "OTEL_SDK_DISABLED": "true",
    }.items():
        monkeypatch.setenv(name, value)


ROUTE = {
    "id": "route",
    "type": "condition",
    "branches": [{"condition": {"expr": "$.state.message == 'yes'"}, "target": "a"}],
    "default_target": "b",
}
CHOICE = _flow(
    ROUTE,
    _copy("a", "message", "from_a"),
    _copy("a2", "message", "from_a2"),
    _copy("b", "message", "from_b"),
    edges=[("start", "route"), ("route", "a"), ("route", "b"), ("a", "a2"), ("a2", "done"), ("b", "done")],
)


@pytest.mark.parametrize(("message", "ran", "left"), [("yes", ["a", "a2"], ["b"]), ("no", ["b"], ["a", "a2"])])
async def test_crewai_does_not_show_skipped_steps_as_run(client, auth_headers, crewai, message, ran, left) -> None:
    job_id = await _start(client, auth_headers, "crewai", CHOICE, {"message": message})
    job = await _status(client, auth_headers, job_id)
    assert job["status"] == "done", job
    events = _events(job)
    for node_id in ["route", *ran]:
        assert events[node_id][-2:] == ["running", "done"], events
    for node_id in left:
        assert set(events[node_id]) == {"pending"}, events


# ─── Microsoft Agent Framework ───────────────────────────────────────────────


@pytest.fixture
def maf():
    pytest.importorskip("semantic_kernel")


@pytest.mark.parametrize("restart", [False, True])
async def test_maf_resume_keeps_the_inputs_and_earlier_answers(client, auth_headers, maf, restart) -> None:
    job_id = await _start(client, auth_headers, MAF, TWO_PAUSES, {"message": "hello"})
    job = await _status(client, auth_headers, job_id)
    assert _paused_at(job) == "one"
    # what a resume needs is stored with the pause, not shown
    assert set(job["hitl_state"]) == {"node_id", "prompt", "resume_schema_fields"}

    for node, payload, following in [("one", {"n": 1}, "two"), ("two", {"n": 2}, None)]:
        if restart:
            run_api._maf_runtime_state.clear()
        job = await _resumed(client, auth_headers, job_id, payload, TWO_PAUSES if restart else None)
        if following:
            assert _paused_at(job) == following, f"after answering {node}"

    state = _state(job)
    assert state["message"] == state["seen"] == state["after"] == "hello"
    assert (state["answer_one"], state["answer_two"]) == ({"n": 1}, {"n": 2})


async def test_maf_resume_without_the_flow_after_a_restart_leaves_the_job_paused(client, auth_headers, maf) -> None:
    job_id = await _start(client, auth_headers, MAF, TWO_PAUSES, {"message": "hello"})
    run_api._maf_runtime_state.clear()

    r = await _resume(client, auth_headers, job_id, {"n": 1})
    assert r.status_code == 409 and "spec" in r.json()["detail"], r.text
    r = await _resume(client, auth_headers, job_id, {"n": 1}, _flow(_pause("other")))
    assert r.status_code == 409 and "no node 'one'" in r.json()["detail"], r.text
    assert _paused_at(await _status(client, auth_headers, job_id)) == "one"


@pytest.mark.parametrize(
    "ids",
    [["re.view"], ["re-view", "re_view"], ["re.view", "re-view", "re_view_2"]],
    ids=["dot", "colliding", "colliding-with-a-numbered-name"],
)
async def test_maf_resumes_a_pause_without_an_output_key(client, auth_headers, maf, ids) -> None:
    """The default key is the one the compiler writes, whatever the node is called."""
    spec = _flow(*[_pause(node_id) for node_id in ids], _copy("last", "message", "after"))
    job_id = await _start(client, auth_headers, MAF, spec, {"message": "hello"})
    job = await _status(client, auth_headers, job_id)
    for node_id in ids:
        assert _paused_at(job) == node_id
        job = await _resumed(client, auth_headers, job_id, {"approved": node_id})
    assert _state(job)["after"] == "hello"


# ─── LangGraph ───────────────────────────────────────────────────────────────

LG_PAUSE = _flow(
    _copy("first", "message", "seen"),
    _pause("review", output_key="answer"),
    _copy("last", "message", "after"),
    flow_config={"checkpoint": {"enabled": True}},
    state_schema=_typed("message", "seen", "answer", "after"),
)


@pytest.fixture
def lg():
    pytest.importorskip("langgraph")


async def test_langgraph_records_every_event_and_names_the_paused_node(client, auth_headers, lg) -> None:
    job_id = await _start(client, auth_headers, "langgraph", LG_PAUSE, {"message": "hello"})
    job = await _status(client, auth_headers, job_id)
    assert _paused_at(job) == "review"
    assert _events(job)["first"] == ["pending", "running", "done"]
    assert _events(job)["review"][:2] == ["pending", "running"]
    assert _events(job)["review"][-1] == "paused"

    job = await _resumed(client, auth_headers, job_id, {"ok": True})
    assert _state(job)["answer"] == {"ok": True}
    assert _events(job)["last"] == ["pending", "running", "done"]


async def test_langgraph_refuses_to_resume_a_run_it_no_longer_holds(client, auth_headers, lg) -> None:
    """The checkpoint is in memory, so compiling the flow again after a restart cannot continue the run."""
    job_id = await _start(client, auth_headers, "langgraph", LG_PAUSE, {"message": "hello"})
    held = run_api._lg_runtime_state.pop(job_id)  # as after a restart, or on another worker
    before = await _status(client, auth_headers, job_id)

    for spec in (LG_PAUSE, None):
        r = await _resume(client, auth_headers, job_id, {"ok": True}, spec)
        assert r.status_code == 409 and "Start the run again" in r.json()["detail"], r.text
    assert await _status(client, auth_headers, job_id) == before

    # the worker that does hold it can still resume
    run_api._lg_runtime_state[job_id] = held
    assert _state(await _resumed(client, auth_headers, job_id, {"ok": True}))["after"] == "hello"


async def test_langgraph_resumes_a_flow_without_a_checkpoint_setting(client, auth_headers, lg) -> None:
    spec = {k: v for k, v in LG_PAUSE.items() if k != "flow_config"}
    job_id = await _start(client, auth_headers, "langgraph", spec, {"message": "hello"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "review"
    state = _state(await _resumed(client, auth_headers, job_id, {"ok": True}))
    assert (state["answer"], state["after"]) == ({"ok": True}, "hello")


async def test_langgraph_resumes_a_pause_inside_a_subflow(client, auth_headers, lg) -> None:
    """The parent has no pause of its own, so only the API knows that it needs a checkpoint."""
    child = _flow(_pause("review", output_key="answer"), state_schema=_typed("answer"))
    child["id"] = "child-with-a-pause"
    r = await client.post("/flows", json={"spec": child}, headers=auth_headers)
    assert r.status_code == 200, r.text
    parent = _flow(
        {"id": "sub", "type": "subgraph", "flow_ref": child["id"], "output_map": {"answer": "got"}},
        _copy("last", "message", "after"),
        state_schema=_typed("message", "got", "after"),
    )
    job_id = await _start(client, auth_headers, "langgraph", parent, {"message": "hello"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "sub"
    state = _state(await _resumed(client, auth_headers, job_id, {"ok": True}))
    assert (state["got"], state["after"]) == ({"ok": True}, "hello")


@pytest.mark.parametrize("after_a_pause", [False, True])
async def test_langgraph_shows_a_node_that_took_its_fail_branch_as_failed(
    client, auth_headers, lg, after_a_pause
) -> None:
    pause = [_pause("review", output_key="answer")] if after_a_pause else []
    chain = ["start", *[n["id"] for n in pause], "call", "done"]
    spec = _flow(
        *pause,
        # the generated tool is a stub, which raises
        {"id": "call", "type": "tool_invoke", "tool_id": "lookup", "fail_branch": {"target": "fallback"}},
        _copy("fallback", "message", "after"),
        edges=[*pairwise(chain), ("fallback", "done")],
        tools={"lookup": {"tool_ref": "lookup", "description": "Look something up."}},
        flow_config={"checkpoint": {"enabled": True}},
        state_schema=_typed("message", "answer", "after"),
    )
    job_id = await _start(client, auth_headers, "langgraph", spec, {"message": "hello"})
    if after_a_pause:
        job = await _resumed(client, auth_headers, job_id, {"ok": True})
    else:
        job = await _status(client, auth_headers, job_id)

    assert _state(job)["after"] == "hello"  # the flow went on
    assert _events(job)["call"] == ["pending", "running", "error"]
    assert _events(job)["fallback"] == ["pending", "running", "done"]
    failed = next(e for e in job["node_events"] if e["status"] == "error")
    assert "NotImplementedError" in failed["error_message"]


async def test_langgraph_reports_a_blocked_control_state_as_a_failed_run(client, auth_headers, lg) -> None:
    broken = _broken()
    spec = _flow(
        {"id": "gate", "type": "control_state"},
        _copy("last", "message", "after"),
        {"id": "save", "type": "memory_write", "store_id": "s", "key_expr": "$.state.message", "value_expr": "1"},
        state_schema={"type": "object", "properties": {"message": {}, "after": {}, "world_model_state": {}}},
        harness_meta={"enabled": True},
    )
    inputs = {"message": "hello", "world_model_state": {"observations": [], "contradictions": [broken]}}
    job = await _status(client, auth_headers, await _start(client, auth_headers, "langgraph", spec, inputs))
    assert job["status"] == "error" and "blocked_state" in job["error"], job
    assert _events(job)["last"][-1] == "done"  # moving values is not an action
    assert _events(job)["save"][-1] == "error"


@pytest.mark.parametrize("runtime", ["crewai", MAF])
async def test_a_blocked_control_state_is_reported_as_a_failed_run(client, auth_headers, request, runtime) -> None:
    request.getfixturevalue("maf" if runtime == MAF else "crewai")
    broken = _broken()
    spec = _flow(
        {"id": "gate", "type": "control_state"},
        {"id": "save", "type": "memory_write", "store_id": "s", "key_expr": "$.state.message", "value_expr": "1"},
        state_schema={"type": "object", "properties": {"message": {}, "world_model_state": {}}},
        harness_meta={"enabled": True},
    )
    inputs = {"message": "hello", "world_model_state": {"observations": [], "contradictions": [broken]}}
    job = await _status(client, auth_headers, await _start(client, auth_headers, runtime, spec, inputs))
    assert job["status"] == "error" and "blocked_state" in job["error"], job
    assert _events(job)["save"][-1] == "error"
