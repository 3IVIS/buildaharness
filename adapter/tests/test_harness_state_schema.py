"""Item F proof: the schema-backed harness-state layer against the typed Python models it replaces.

1. A populated TypeScript HarnessRunState.toJSON() (adapter/tests/fixtures/ts_harness_run_state.json, written by
   packages/harness/scripts/gen-harness-state.mts) goes through PUT and GET unchanged.
2. Differential on documents: the old path (HarnessRunState.from_dict) and the new path (merge_put + schema) accept
   or reject the same documents, except the listed, deliberate differences.
3. Documents persisted in the stored-row format (written by the old state_store.save) read back the same through
   the new loader.
4. validateAskResponse semantics of packages/harness/src/ask-question.ts.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest

import harness_state_layer as hs
from harness.state_store import HarnessRunState
from harness.state_store import load as old_load
from harness.state_store import save as old_save

FIXTURE = json.loads((Path(__file__).parent / "fixtures" / "ts_harness_run_state.json").read_text())


# ── 1. TypeScript round trip ──────────────────────────────────────────────────


def test_ts_state_is_valid_and_survives_merge_put():
    assert hs.validation_errors(hs.merge_put(None, FIXTURE)) == []
    merged = hs.merge_put(None, FIXTURE)
    for section, value in FIXTURE.items():
        assert merged[section] == value


@pytest.mark.asyncio
async def test_ts_state_round_trips_through_the_endpoints(client, auth_headers):
    spec = {
        "spec_version": "1.0.0",
        "id": "harness-ts-roundtrip",
        "harness_meta": {"enabled": True, "harness_version": "0.0.0"},
        "nodes": [{"id": "start", "type": "input", "output_schema": {}}, {"id": "done", "type": "output"}],
        "edges": [{"type": "direct", "from": "start", "to": "done"}],
    }
    run = await client.post("/run?runtime=langgraph", json={"spec": spec, "inputs": {}}, headers=auth_headers)
    job_id = run.json()["job_id"]
    put = await client.put(f"/run/{job_id}/harness-state", json={"state": FIXTURE}, headers=auth_headers)
    assert put.status_code == 200, put.text
    got = (await client.get(f"/run/{job_id}/harness-state", headers=auth_headers)).json()
    for section, value in FIXTURE.items():
        assert got[section] == value, section
    # the old typed model reads what the new layer stored
    assert HarnessRunState.from_dict(job_id, got).world_model.generation_id == 3


@pytest.mark.asyncio
async def test_put_rejects_a_schema_violation_with_422(client, auth_headers):
    spec = {
        "spec_version": "1.0.0",
        "id": "harness-bad-put",
        "harness_meta": {"enabled": True, "harness_version": "0.0.0"},
        "nodes": [{"id": "start", "type": "input", "output_schema": {}}, {"id": "done", "type": "output"}],
        "edges": [{"type": "direct", "from": "start", "to": "done"}],
    }
    job_id = (
        await client.post("/run?runtime=langgraph", json={"spec": spec, "inputs": {}}, headers=auth_headers)
    ).json()["job_id"]
    resp = await client.put(
        f"/run/{job_id}/harness-state",
        json={"state": {"world_model": {"generation_id": "seven"}}},
        headers=auth_headers,
    )
    assert resp.status_code == 422
    assert (await client.get(f"/run/{job_id}/harness-state", headers=auth_headers)).status_code == 404


def test_put_merges_into_existing_state():
    first = hs.merge_put(None, {"world_model": {"generation_id": 4}, "escalation_pending": True})
    second = hs.merge_put(first, {"control_state": {"execution_mode": "CAUTIOUS"}})
    assert second["world_model"]["generation_id"] == 4
    assert second["escalation_pending"] is True
    assert second["control_state"]["execution_mode"] == "CAUTIOUS"


def test_concept_ids_come_from_the_typescript_registry():
    assert hs.concept_ids() == ["code_review", "debug_test_failure", "implement_feature", "refactor_module"]


# ── 2. Differential on documents ──────────────────────────────────────────────

_ESCALATION = {
    "reason": "cannot_make_progress",
    "missing_info": ["x"],
    "current_task_summary": "s",
    "escalated_at": "2026-09-14T00:00:00+00:00",
}
_QUESTIONS: list[dict[str, Any]] = [
    {"id": "q1", "question": "A?", "options": [{"label": "a"}, {"label": "b"}]},
    {"id": "q2", "question": "B?", "options": [{"label": "c"}, {"label": "d"}], "allowMultiple": True},
]

# name -> (partial state PUT body, expected difference: None = both accept or both reject)
DOCS: dict[str, tuple[dict[str, Any], str | None]] = {
    "empty": ({}, None),
    "t20-world-model-without-stale-flags": (
        {"world_model": {"generation_id": 7, "observations": [], "beliefs": [], "completeness_flags": {}}},
        None,
    ),
    "q3-questions-batch": (
        {"escalation_pending": True, "pending_escalation": {**_ESCALATION, "questions": _QUESTIONS}},
        None,
    ),
    "plain-escalation": ({"escalation_pending": True, "pending_escalation": _ESCALATION}, None),
    "supervisor-question": (
        {
            "pending_escalation": {
                **_ESCALATION,
                "reason": "supervisor_question",
                "question": "ok?",
                "options": ["y", "n"],
            }
        },
        None,
    ),
    "pending-clarification": ({"pending_clarification": {"update_type": "clarification", "k": "v"}}, None),
    "process-concept-id": ({"process_concept_id": "code_review"}, None),
    "supervisor-count": ({"supervisor_ask_user_count": 2}, None),
    "ts-fixture": (FIXTURE, None),
    "null-section-is-default": ({"world_model": None}, None),
    "unknown-top-level-key": ({"surprise": 1}, None),
    "unknown-nested-key": ({"world_model": {"generation_id": 1, "surprise": 1}}, None),
    "generation-id-string": (
        {"world_model": {"generation_id": "seven"}},
        "old kept a string generation_id without checking the type; new rejects it",
    ),
    "world-model-not-an-object": ({"world_model": "x"}, None),
    "observations-not-a-list": ({"world_model": {"observations": 5}}, None),
    "task-status-bad-enum": (
        {"task_graph": {"tasks": [{"id": "t", "description": "d", "status": "NOPE", "risk_level": "LOW"}]}},
        "old accepted an unknown task status (stored as a string); new rejects it (the TypeScript enum)",
    ),
    "control-state-bad-mode": (
        {"control_state": {"execution_mode": "TURBO"}},
        "old accepted an unknown execution_mode; new rejects it (the TypeScript enum)",
    ),
    "escalation-pending-string": (
        {"escalation_pending": "yes"},
        "old stored any value; new requires a boolean",
    ),
    "escalation-without-reason": (
        {"pending_escalation": {"missing_info": []}},
        "old silently dropped an unreadable pending_escalation (stored None); new rejects it",
    ),
    "escalation-bad-reason": (
        {"pending_escalation": {**_ESCALATION, "reason": "bored"}},
        "old kept an unknown reason (Literal is not enforced at runtime); new rejects it",
    ),
    "escalation-five-questions": (
        {"pending_escalation": {**_ESCALATION, "questions": [{"id": f"q{i}", "question": "?"} for i in range(5)]}},
        "old silently dropped it (SurfaceBlocker.from_dict raised inside a try); new rejects it",
    ),
    "supervisor-count-string": ({"supervisor_ask_user_count": "two"}, None),
}


def _contains(out: Any, given: Any) -> bool:
    """out holds everything given (the new path only adds defaults)."""
    if isinstance(given, dict) and isinstance(out, dict):
        return all(k in out and _contains(out[k], v) for k, v in given.items())
    return bool(out == given)


def _old_accepts(body: dict[str, Any]) -> bool:
    existing = HarnessRunState(run_id="r").to_dict()
    existing.update(body)
    try:
        HarnessRunState.from_dict("r", existing).to_dict()
    except Exception:
        return False
    return True


def _new_accepts(body: dict[str, Any]) -> bool:
    return hs.validation_errors(hs.merge_put(None, body)) == []


@pytest.mark.parametrize("name", sorted(DOCS))
def test_old_and_new_paths_agree_on_acceptance(name: str):
    body, difference = DOCS[name]
    old, new = _old_accepts(body), _new_accepts(body)
    if difference is None:
        assert old == new, f"{name}: old accepts={old}, new accepts={new}"
    else:  # every deliberate difference is the new path being stricter, never looser
        assert (old, new) == (True, False), f"{name}: {difference}"


@pytest.mark.parametrize("name", sorted(n for n, (b, d) in DOCS.items() if d is None and _old_accepts(b)))
def test_accepted_documents_come_out_equal(name: str):
    """Where both accept, every key of the input is kept as given and every old output section the input set matches."""
    body, _ = DOCS[name]
    existing = HarnessRunState(run_id="r").to_dict()
    existing.update(body)
    old_out = HarnessRunState.from_dict("r", existing).to_dict()
    new_out = hs.merge_put(None, body)
    for key, value in body.items():
        if key in ("surprise",) or value is None:
            continue
        assert _contains(new_out[key], value), key
        if key in old_out and isinstance(value, dict) and key not in ("pending_escalation", "pending_clarification"):
            # the old model normalised the section (e.g. re-spelled timestamps); keys it kept scalar must match
            for k, v in old_out[key].items():
                if k in value and not isinstance(v, (dict, list, str)):
                    assert value[k] == v, (key, k)


# ── 3. Stored-row format (what the old state_store.save wrote) ────────────────


@pytest.mark.asyncio
async def test_rows_written_by_the_old_store_read_back_the_same(db_engine):
    from sqlalchemy.ext.asyncio import async_sessionmaker

    state = HarnessRunState(run_id="run-old")
    state.world_model.generation_id = 9
    state.escalation_pending = True
    state.pending_clarification = {"update_type": "clarification", "answer": "x"}
    maker = async_sessionmaker(db_engine, expire_on_commit=False)
    async with maker() as db:
        await old_save("run-old", state, db)
        old = (await old_load("run-old", db)).to_dict()  # type: ignore[union-attr]
        new = await hs.load_state("run-old", db)
    assert new is not None
    assert hs.validation_errors(new) == []
    # the old loader turned an empty column into {} (even escalation_pending: False came back as {}); compare the rest
    for key, value in old.items():
        if value in ({}, None):
            continue
        assert new[key] == value, key
    assert new["world_model"]["generation_id"] == 9
    assert new["escalation_pending"] is True


@pytest.mark.asyncio
async def test_new_rows_read_back_through_the_old_store(db_engine):
    from sqlalchemy.ext.asyncio import async_sessionmaker

    maker = async_sessionmaker(db_engine, expire_on_commit=False)
    doc = hs.merge_put(
        None, {"world_model": {"generation_id": 5}, "pending_escalation": _ESCALATION, "escalation_pending": True}
    )
    async with maker() as db:
        await hs.save_state("run-new", doc, db)
        old = await old_load("run-new", db)
        again = await hs.load_state("run-new", db)
    assert old is not None and old.world_model.generation_id == 5
    assert old.escalation_pending and old.pending_escalation is not None
    assert again is not None and again["pending_escalation"]["reason"] == "cannot_make_progress"


# ── 4. validateAskResponse (ask-question.ts) ──────────────────────────────────


def _answer(qid: str, *labels: str) -> dict[str, Any]:
    return {"questionId": qid, "kind": "selected", "selectedLabels": list(labels)}


@pytest.mark.parametrize(
    ("answers", "message"),
    [
        ([_answer("q1", "a")], "missing answers for question id(s) q2"),
        ([_answer("q1", "a"), _answer("q2", "c"), _answer("q9", "a")], "unknown question id"),
        ([_answer("q1", "a", "b"), _answer("q2", "c")], "does not allow multiple"),
        ([_answer("q1", "a"), _answer("q1", "b"), _answer("q2", "c")], "more than one answer"),
        ([{"questionId": "q1", "kind": "selected", "selectedLabels": []}, _answer("q2", "c")], "AskAnswer"),
        ([{"questionId": "q1", "kind": "free_text", "freeText": ""}, _answer("q2", "c")], "AskAnswer"),
        (
            [{"questionId": "q1", "kind": "free_text", "freeText": "x", "selectedLabels": ["a"]}, _answer("q2", "c")],
            "AskAnswer",
        ),
        ([{"questionId": "q1", "kind": "shrug"}, _answer("q2", "c")], "AskAnswer"),
        (
            [
                {"questionId": "q1", "kind": "selected_with_edit", "selectedLabels": ["a"], "editText": ""},
                _answer("q2", "c"),
            ],
            "AskAnswer",
        ),
    ],
)
def test_check_answers_rejects(answers: list[dict[str, Any]], message: str):
    with pytest.raises(ValueError, match=re.escape(message)):
        hs.check_answers(_QUESTIONS, answers)


def test_check_answers_accepts_a_complete_batch_with_multiple_where_allowed():
    hs.check_answers(
        _QUESTIONS,
        [{"questionId": "q1", "kind": "free_text", "freeText": "other"}, _answer("q2", "c", "d")],
    )


def test_batched_questions_without_answers_need_answers():
    with pytest.raises(ValueError, match="'answers' is required"):
        hs.clarification_payload({**_ESCALATION, "questions": _QUESTIONS}, {"answer": "a"}, None)
    payload = hs.clarification_payload(_ESCALATION, {"k": "v"}, [{"ignored": True}])
    assert payload == {"k": "v", "update_type": "clarification"}


# ── 5. Documents the Python models produce ────────────────────────────────────


def test_python_model_output_validates_fresh_and_populated():
    from tests.test_harness_ts_state_shapes import _obj, _populated_context

    assert hs.validation_errors(HarnessRunState(run_id="r").to_dict()) == []
    ctx = _populated_context()
    state = HarnessRunState(run_id="r")
    for name in (
        "world_model",
        "caller_state",
        "output_contract",
        "evidence_store",
        "hypothesis_set",
        "belief_dep_graph",
        "diagnostics",
        "control_state",
        "task_graph",
        "memory_state",
        "strategy_state",
        "failure_diagnostics",
    ):
        setattr(state, name, _obj(ctx, name))
    doc = state.to_dict()
    assert hs.validation_errors(doc) == []
    assert hs.merge_put(None, doc)["world_model"] == doc["world_model"]
