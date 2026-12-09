"""Harness-state endpoints without typed models (item F of the Python to TypeScript plan).

The wire format is defined once, in TypeScript (packages/harness/src/harness-state-wire.ts), and generated into
adapter/harness_state_schema.json by packages/harness/scripts/gen-harness-state.mts. This module is the small Python layer around it:
JSON-schema validation, the PUT merge rule, the escalation_pending logic, the answer checks of
packages/harness/src/ask-question.ts (validateAskResponse), and reading and writing the stored row.
"""

from __future__ import annotations

import copy
import json
from datetime import UTC, datetime
from functools import lru_cache
from pathlib import Path
from typing import Any

from jsonschema import Draft7Validator

_SCHEMA_PATH = Path(__file__).with_name("harness_state_schema.json")

# The stored columns of harness_run_state, in the order of the upsert. Other wire keys (process_concept_id, the
# supervisor slots) were never persisted by the endpoints; they are filled with their defaults on read.
STATE_COLUMNS = (
    "world_model",
    "caller_state",
    "output_contract",
    "hypothesis_set",
    "evidence_store",
    "task_graph",
    "diagnostics",
    "control_state",
    "memory_state",
    "strategy_state",
    "failure_diagnostics",
    "experience_store_ref",
    "belief_dep_graph",
    "escalation_pending",
    "pending_escalation",
    "pending_clarification",
)
_JSON_COLUMNS = frozenset(STATE_COLUMNS) - {"escalation_pending"}
_SECTION_COLUMNS = _JSON_COLUMNS - {"pending_escalation", "pending_clarification", "experience_store_ref"}


@lru_cache(maxsize=1)
def _artifact() -> dict[str, Any]:
    return json.loads(_SCHEMA_PATH.read_text(encoding="utf-8"))  # type: ignore[no-any-return]


@lru_cache(maxsize=1)
def _state_validator() -> Draft7Validator:
    return Draft7Validator(_artifact()["state_schema"])


@lru_cache(maxsize=1)
def _answer_validator() -> Draft7Validator:
    return Draft7Validator(_artifact()["ask_answer_schema"])


def concept_ids() -> list[str]:
    """Process concept ids, from the TypeScript registry (generated list)."""
    return list(_artifact()["concept_ids"])


def _fill(doc: dict[str, Any], defaults: dict[str, Any]) -> None:
    for key, default in defaults.items():
        if key not in doc or (doc[key] is None and default is not None):
            doc[key] = copy.deepcopy(default)
        elif isinstance(doc[key], dict) and isinstance(default, dict):
            _fill(doc[key], default)


def with_defaults(doc: dict[str, Any]) -> dict[str, Any]:
    """Return doc with every missing key filled from the generated defaults (the old from_dict did the same)."""
    out = copy.deepcopy(doc)
    _fill(out, _artifact()["defaults"])
    caller = out.get("caller_state")
    if isinstance(caller, dict) and "last_update" not in caller:
        caller["last_update"] = datetime.now(UTC).isoformat()
    return out


def validation_errors(doc: dict[str, Any]) -> list[str]:
    """Schema errors of a state document, as 'path: message' strings (empty when valid)."""
    errors = sorted(_state_validator().iter_errors(doc), key=lambda e: list(map(str, e.path)))
    return [f"{'/'.join(map(str, e.absolute_path)) or '<root>'}: {e.message}" for e in errors]


def merge_put(existing: dict[str, Any] | None, incoming: dict[str, Any]) -> dict[str, Any]:
    """The PUT rule: the provided keys replace the stored ones, everything else is kept. Returns the full document."""
    merged = with_defaults(existing or {})
    merged.update(incoming)
    return with_defaults(merged)


def check_answers(questions: list[dict[str, Any]], answers: list[dict[str, Any]]) -> None:
    """validateAskResponse (ask-question.ts): every question answered exactly once, no unknown ids, one label unless
    allowMultiple, each answer well formed. Raises ValueError on the first violation."""
    by_id = {q["id"]: q for q in questions}
    answered: set[str] = set()
    for answer in answers:
        errs = list(_answer_validator().iter_errors(answer))
        if errs:
            raise ValueError(f"AskAnswer: {errs[0].message}")
        qid = answer["questionId"]
        question = by_id.get(qid)
        if question is None:
            raise ValueError(f'AskResponse: answer references unknown question id "{qid}"')
        if not question.get("allowMultiple") and len(answer.get("selectedLabels") or []) > 1:
            raise ValueError(f'AskResponse: question "{qid}" does not allow multiple selections')
        if qid in answered:
            raise ValueError(f'AskResponse: question "{qid}" received more than one answer')
        answered.add(qid)
    missing = [q["id"] for q in questions if q["id"] not in answered]
    if missing:
        raise ValueError(f"AskResponse: missing answers for question id(s) {', '.join(missing)}")


def clarification_payload(
    pending_escalation: dict[str, Any] | None, clarification: dict[str, Any], answers: list[dict[str, Any]] | None
) -> dict[str, Any]:
    """The pending_clarification payload for a respond call. Raises ValueError (the caller answers 422)."""
    questions = (pending_escalation or {}).get("questions")
    if questions:
        if answers is None:
            raise ValueError("This escalation carries a batched question set — 'answers' is required")
        check_answers(questions, answers)
        # ask_questions rides along so the resume can resolve each answer's question text (Q4).
        payload: dict[str, Any] = {"clarification_answers": answers, "ask_questions": questions}
    else:
        payload = dict(clarification)
    payload.setdefault("update_type", "clarification")
    return payload


# ── Stored row ────────────────────────────────────────────────────────────────


def _decode(column: str, value: Any) -> Any:
    if column == "escalation_pending":
        return bool(value)
    if isinstance(value, str):
        try:
            return json.loads(value)
        except ValueError:
            return value
    return value


async def load_state(run_id: str, db: Any) -> dict[str, Any] | None:
    """The stored document for a run (defaults filled), or None when no harness state exists."""
    from sqlalchemy import text

    row = (
        (await db.execute(text("SELECT * FROM harness_run_state WHERE run_id = :run_id"), {"run_id": run_id}))
        .mappings()
        .first()
    )
    if row is None:
        return None
    doc: dict[str, Any] = {}
    for column in STATE_COLUMNS:
        if column in row.keys() and row[column] is not None:
            doc[column] = _decode(column, row[column])
    # A section stored as {} means "default" (rows written by the old code held {} for an unset section).
    for column in _SECTION_COLUMNS:
        if doc.get(column) == {}:
            del doc[column]
    if not doc.get("pending_escalation"):
        doc.pop("pending_escalation", None)
    return with_defaults(doc)


async def save_state(run_id: str, doc: dict[str, Any], db: Any) -> None:
    """Upsert the stored columns and mark the job as a harness run."""
    from sqlalchemy import text

    params: dict[str, Any] = {"run_id": run_id}
    for column in STATE_COLUMNS:
        value = doc.get(column)
        if column in _JSON_COLUMNS:
            params[column] = json.dumps(value) if value is not None else None
        else:
            params[column] = bool(value)
    cols = ", ".join(STATE_COLUMNS)
    binds = ", ".join(f":{c}" for c in STATE_COLUMNS)
    sets = ", ".join(f"{c} = EXCLUDED.{c}" for c in STATE_COLUMNS)
    await db.execute(
        text(
            f"INSERT INTO harness_run_state (run_id, {cols}) VALUES (:run_id, {binds}) "  # noqa: S608
            f"ON CONFLICT (run_id) DO UPDATE SET {sets}, updated_at = CURRENT_TIMESTAMP"
        ),
        params,
    )
    await db.execute(text("UPDATE jobs SET is_harness_run = TRUE WHERE id = :run_id"), {"run_id": run_id})
    await db.commit()
