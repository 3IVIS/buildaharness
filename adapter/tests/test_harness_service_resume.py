"""Resume in service mode (proof 2, resume part): a flow with harness nodes that pauses for a person, run through
POST /run and /run/{id}/resume with ``harness_nodes: service`` against a REAL node service, `harness` cut off.

Runs only with ``HARNESS_NODES_MODE=service`` (tests/service_mode.py starts the service); skipped otherwise.

  LangGraph  the run id is in the checkpointed flow state: a resume continues the SAME service run, whose state is what
             the first part left (evidence of both halves, in one run).
  MAF        a resume runs the flow again from the start, as in-process (fresh harness state per attempt): the run of
             attempt n is ``<job>.r<n>``; HARNESS_RUN_ID, where set, pins one run for all attempts instead (the ledger
             row D6 says what that does to evidence).
"""

from __future__ import annotations

from typing import Any

import pytest

import run_api
from tests.service_mode import SERVICE_MODE, read_run
from tests.test_run_resume import MAF, _flow, _pause, _paused_at, _resumed, _start, _state, _status, _typed

pytestmark = pytest.mark.skipif(not SERVICE_MODE, reason="service mode only (HARNESS_NODES_MODE=service)")

GATHER = {
    "id": "gather",
    "type": "gather_evidence",
    "harness_config": {"source_tool": "echo", "evidence_type": "OBSERVATION"},
}
GATHER2 = {
    "id": "gather2",
    "type": "gather_evidence",
    "harness_config": {"source_tool": "echo", "evidence_type": "OBSERVATION"},
}
FLOW: dict[str, Any] = {
    "state_schema": _typed("message"),
    "harness_meta": {"enabled": True, "input_key": "message"},
    "flow_config": {"checkpoint": {"enabled": True}},
}


def _observed(run_id: str) -> list[str]:
    return [o["obs"] for o in read_run(run_id)["state"]["evidenceStore"]["observations"]]


def _harness_run_of(job_id: str) -> str:
    held = run_api._lg_runtime_state[job_id]
    return str(held["compiled_graph"].get_state(held["lg_config"]).values["_harness_run"])


async def test_langgraph_a_resume_continues_the_same_run_in_the_service(client, auth_headers) -> None:
    pytest.importorskip("langgraph")
    spec = _flow(GATHER, _pause("review", output_key="answer"), GATHER2, **FLOW)  # type: ignore[arg-type]
    job_id = await _start(client, auth_headers, "langgraph", spec, {"message": "hello"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "review"
    run_id = _harness_run_of(job_id)  # kept in the checkpointed flow state, which the result leaves out
    assert _observed(run_id) == ["hello"]
    state = _state(await _resumed(client, auth_headers, job_id, {"ok": True}))
    assert _observed(run_id) == ["hello", "hello"]  # both halves, one run
    assert state["answer"] == {"ok": True}


async def test_langgraph_the_run_survives_a_service_restart_between_pause_and_resume(client, auth_headers) -> None:
    """The run is files in the service's data directory: what the first half stored is read back by the second."""
    pytest.importorskip("langgraph")
    spec = _flow(GATHER, _pause("review", output_key="answer"), GATHER2, **FLOW)  # type: ignore[arg-type]
    job_id = await _start(client, auth_headers, "langgraph", spec, {"message": "kept"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "review"
    from tests.service_mode import restart_service

    restart_service()
    run_id = _harness_run_of(job_id)
    _state(await _resumed(client, auth_headers, job_id, {"ok": True}))
    assert _observed(run_id) == ["kept", "kept"]


@pytest.mark.parametrize("restart", [False, True])
async def test_maf_each_attempt_has_its_own_run_named_after_the_job(client, auth_headers, restart) -> None:
    pytest.importorskip("semantic_kernel")
    spec = _flow(GATHER, _pause("review", output_key="answer"), GATHER2, **FLOW)  # type: ignore[arg-type]
    job_id = await _start(client, auth_headers, MAF, spec, {"message": "hello"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "review"
    assert _observed(job_id) == ["hello"]  # the first attempt: the run is the job's id
    if restart:
        run_api._maf_runtime_state.clear()  # the process lost the flow: it is compiled again, in the same mode
    job = await _resumed(client, auth_headers, job_id, {"ok": True}, spec if restart else None)
    assert _state(job)["answer"] == {"ok": True}
    # the flow ran again from the start, in a run of its own: the same evidence as in-process, not twice
    assert _observed(f"{job_id}.r1") == ["hello", "hello"]
    assert _observed(job_id) == ["hello"]


async def test_maf_a_pinned_run_id_keeps_one_run_across_attempts(client, auth_headers, monkeypatch) -> None:
    """HARNESS_RUN_ID wins over the job's id: every attempt is the one run, and the nodes that ran before the pause run
    again on it (D6)."""
    pytest.importorskip("semantic_kernel")
    monkeypatch.setenv("HARNESS_RUN_ID", "pinned-resume-run")
    spec = _flow(GATHER, _pause("review", output_key="answer"), GATHER2, **FLOW)  # type: ignore[arg-type]
    job_id = await _start(client, auth_headers, MAF, spec, {"message": "hello"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "review"
    assert _observed("pinned-resume-run") == ["hello"]
    _state(await _resumed(client, auth_headers, job_id, {"ok": True}))
    assert _observed("pinned-resume-run") == ["hello", "hello", "hello"]


async def test_a_request_can_choose_the_mode_and_a_bad_value_is_refused(client, auth_headers) -> None:
    spec: dict[str, Any] = _flow(GATHER, **FLOW)  # type: ignore[arg-type]
    r = await client.post(
        "/run?runtime=langgraph", json={"spec": spec, "harness_nodes": "elsewhere"}, headers=auth_headers
    )
    assert r.status_code == 400 and "harness_nodes" in r.text
    r = await client.post(
        "/run?runtime=langgraph",
        json={"spec": spec, "harness_nodes": "service", "inputs": {"message": "m"}},
        headers=auth_headers,
    )
    assert r.status_code == 202
    job = await _status(client, auth_headers, r.json()["job_id"])
    assert job["status"] == "done", job
    assert job["status"] == "done"
