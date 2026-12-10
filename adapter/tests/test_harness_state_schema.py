"""Item F proof: the schema-backed harness-state layer (adapter/harness_state_layer.py).

1. A populated TypeScript HarnessRunState.toJSON() (adapter/tests/fixtures/ts_harness_run_state.json, written by
   packages/harness/scripts/gen-harness-state.mts) goes through PUT and GET unchanged.
2. The documents the layer accepts and rejects. (Until 2026-12-10 this was a differential against the typed Python
   models; they are deleted, the recorded outcomes stay.)
4. validateAskResponse semantics of packages/harness/src/ask-question.ts.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import pytest

import harness_state_layer as hs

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


# ── 2. Which documents are accepted ───────────────────────────────────────────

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

# name -> (partial state PUT body, why the old typed Python models (deleted 2026-12-10) accepted it and this layer
# rejects it; None = the old and the new path agreed, and ACCEPTED below says which way)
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


def _new_accepts(body: dict[str, Any]) -> bool:
    return hs.validation_errors(hs.merge_put(None, body)) == []


# the documents the schema accepts (the old models and the schema agreed on these; the rest were rejected by both)
ACCEPTED = {
    "empty",
    "t20-world-model-without-stale-flags",
    "q3-questions-batch",
    "plain-escalation",
    "supervisor-question",
    "pending-clarification",
    "process-concept-id",
    "supervisor-count",
    "ts-fixture",
    "null-section-is-default",
    "unknown-top-level-key",
    "unknown-nested-key",
}


@pytest.mark.parametrize("name", sorted(DOCS))
def test_the_schema_accepts_or_rejects_each_document_as_recorded(name: str):
    body, difference = DOCS[name]
    assert _new_accepts(body) == (name in ACCEPTED), f"{name}: {difference or 'same as the old path'}"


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
