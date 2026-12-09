"""Runs the experience store cases of packages/node-service/fixtures against adapter/harness/experience_store.py.

The cases file is experience-store.cases.json. The TypeScript twin is packages/node-service/src/experience-pg.ts (its
cases are run by experience-cases.ts). The tables must exist (`alembic upgrade head`, migrations 0011/0012).
DATABASE_URL names the database (any postgresql[+driver]:// form). psycopg2 is used: a sync driver the adapter's
requirements do not carry, because nothing in the app builds a database-backed ExperienceStore.

  python3.12 scripts/harness-conformance/run_py_experience.py --check    # Python gives the `expect` of the file
  python3.12 scripts/harness-conformance/run_py_experience.py --update   # rewrite `expect` from Python (the reference)
  python3.12 scripts/harness-conformance/run_py_experience.py --print    # the observations as JSON
  ... --write <case index>   Python only writes the case's entries (no observe); for the cross-language test
  ... --native               Python records one completed task as update_experience_store does (its own payloads)
  ... --read                 print what a Python reader sees of the tables now (the observe step)
"""

from __future__ import annotations

import contextlib
import json
import os
import re
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "adapter"))

from sqlalchemy import create_engine, text  # noqa: E402
from sqlalchemy.orm import Session  # noqa: E402

from harness.experience_store import (  # noqa: E402
    ExperienceEntry,
    ExperienceStore,
    ExperienceType,
    StrategyWeightKey,
    run_offline_eval_pipeline,
    upsert_strategy_weight,
)

CASES = ROOT / "packages/node-service/fixtures/experience-store.cases.json"
DEFAULT_LIMIT = 100


def engine():
    url = os.environ["DATABASE_URL"]
    url = re.sub(r"^postgres(ql)?(\+\w+)?:", "postgresql+psycopg2:", url)
    return create_engine(url)


def key_of(key: str) -> StrategyWeightKey:
    strategy, _, failure_class = key.partition(":")
    return StrategyWeightKey(strategy_type=strategy, failure_class=failure_class)


def table_rows(eng) -> dict:
    with Session(eng) as s:
        entries = s.execute(
            text(
                "SELECT entry_type, failure_class, task_class, payload, promoted FROM experience_entries "
                "WHERE entry_type NOT IN ('STRATEGY_EVIDENCE', 'CLASS_PRIOR') "
                "ORDER BY entry_type, payload::text, failure_class, task_class"
            )
        ).fetchall()
        weights = s.execute(
            text(
                "SELECT strategy_type, failure_class, success_count, attempt_count, rate, promoted "
                "FROM experience_strategy_weights ORDER BY strategy_type, failure_class"
            )
        ).fetchall()
    return {
        "rows": [
            {"entry_type": r[0], "failure_class": r[1], "task_class": r[2], "payload": r[3], "promoted": r[4]}
            for r in entries
        ],
        "weight_rows": [
            {
                "strategy_type": r[0],
                "failure_class": r[1],
                "success_count": int(r[2]),
                "attempt_count": int(r[3]),
                "rate": float(r[4]),
                "promoted": r[5],
            }
            for r in weights
        ],
    }


def make_store(eng) -> ExperienceStore:
    @contextlib.contextmanager
    def factory():
        with Session(eng) as session:
            yield session

    return ExperienceStore(db_session_factory=factory)


def write(store: ExperienceStore, eng, step: dict) -> None:
    op = step["op"]
    run_id = str(uuid.uuid4())
    if op == "decomposition":
        tasks = [{"id": f"t{i + 1}", "description": d, "status": "COMPLETE"} for i, d in enumerate(step["steps"])]
        store.append(
            ExperienceEntry(
                entry_type=ExperienceType.DECOMPOSITION,
                payload={"tasks": tasks, "decomposition": step["steps"], "success_rate": 1},
                run_id=run_id,
                task_class=step["task_type"],
            )
        )
    elif op == "tool_workflow":
        store.append(
            ExperienceEntry(
                entry_type=ExperienceType.TOOL_WORKFLOW,
                payload={"tool_id": step["tool_id"], "workflow_steps": step["steps"], "success_rate": 1},
                run_id=run_id,
            )
        )
    elif op == "verification_plan":
        store.append(
            ExperienceEntry(
                entry_type=ExperienceType.VERIFICATION_PLAN,
                payload={"task_type": step["task_type"], "layers": step["layers"], "success_rate": 1},
                run_id=run_id,
                task_class=step["task_type"],
            )
        )
    elif op == "recovery":
        seq = step["sequence"]
        store.append(
            ExperienceEntry(
                entry_type=ExperienceType.RECOVERY_SEQUENCE,
                payload={
                    "failure_class": step["failure_class"],
                    "strategy_sequence": seq,
                    "success_rate": 1,
                    "strategy": seq[-1] if seq else "",
                    "switch_triggers": [],
                },
                run_id=run_id,
                failure_class=step["failure_class"] or None,
            )
        )
    elif op == "attempts":
        strategy, _, failure_class = step["key"].partition(":")
        for ok in step["outcomes"]:
            with Session(eng) as session:
                upsert_strategy_weight(strategy, failure_class, ok, session)
                session.commit()
    else:
        raise ValueError(op)


def observe(store: ExperienceStore, eng, limit: int, evaluations: list) -> dict:
    def entries(kind: ExperienceType):
        return store.query_by_type(kind, limit=limit)

    pending = store.get_pending_strategy_weights()
    return {
        "view": {
            "weights": {f"{k.strategy_type}:{k.failure_class}": v for k, v in store.get_strategy_weights().items()},
            "decompositions": [
                {"task_type": e.task_class, "steps": e.payload.get("decomposition")}
                for e in entries(ExperienceType.DECOMPOSITION)
            ],
            "tool_workflows": [
                {"tool_id": e.payload.get("tool_id"), "steps": e.payload.get("workflow_steps")}
                for e in entries(ExperienceType.TOOL_WORKFLOW)
            ],
            "verification_plans": [
                {"task_type": e.payload.get("task_type"), "layers": e.payload.get("layers")}
                for e in entries(ExperienceType.VERIFICATION_PLAN)
            ],
            "recovery_sequences": [
                {"failure_class": e.payload.get("failure_class"), "sequence": e.payload.get("strategy_sequence")}
                for e in entries(ExperienceType.RECOVERY_SEQUENCE)
            ],
        },
        **table_rows(eng),
        "pending": {
            f"{k.strategy_type}:{k.failure_class}": [s.rate, s.success_count, s.attempt_count]
            for k, s in pending.items()
        },
        "evaluations": list(evaluations),
    }


def run_case(eng, case: dict) -> list:
    with Session(eng) as s:
        s.execute(text("TRUNCATE experience_entries, experience_strategy_weights"))
        s.commit()
    store = make_store(eng)
    limit = case.get("entry_limit", DEFAULT_LIMIT)
    evaluations: list = []
    seen: list = []
    for step in case["steps"]:
        op = step["op"]
        if op == "promote_entries":
            kind = step.get("entry_type")
            store.promote_all_pending_entries(ExperienceType(kind) if kind else None)
        elif op == "promote_weights":
            keys = step.get("keys")
            store.promote_strategy_weights([key_of(k) for k in keys] if keys is not None else None)
        elif op == "pipeline":
            results = run_offline_eval_pipeline(
                store,
                min_sample_size=step.get("min_sample_size", 5),
                min_success_rate=step.get("min_success_rate", 0.5),
            )
            evaluations.append(
                sorted(
                    (
                        {
                            "key": f"{r.key.strategy_type}:{r.key.failure_class}",
                            "rate": r.candidate_rate,
                            "sample_size": r.sample_size,
                            "promoted": r.promoted,
                            "reason": r.reason,
                        }
                        for r in results
                    ),
                    key=lambda r: r["key"],
                )
            )
        elif op == "observe":
            seen.append(observe(store, eng, limit, evaluations))
        else:
            write(store, eng, step)
    return seen


def main(argv: list[str]) -> int:
    doc = json.loads(CASES.read_text())
    eng = engine()
    if "--read" in argv:
        print(json.dumps(observe(make_store(eng), eng, DEFAULT_LIMIT, []), default=str))
        return 0
    if "--native" in argv:
        from types import SimpleNamespace

        from harness.experience_store import ExecutionContext, update_experience_store

        update_experience_store(
            SimpleNamespace(id="step-1", description="write the parser", status="COMPLETE"),
            SimpleNamespace(
                recovery_was_used=True,
                last_failure_class="timeout",
                current_strategy="TRACE_EXEC",
                switch_triggers=["stall"],
            ),
            ExecutionContext(
                task_class="parse",
                completed_tool_workflow=[{"tool": "read_file"}, {"tool": "run_tests"}],
                verification_plan={"task_type": "parse", "layers": ["syntax", "tests"]},
                run_id=str(uuid.uuid4()),
            ),
            make_store(eng),
        )
        return 0
    if "--write" in argv:
        # Python writes the steps of one case (entries and attempts only; the tables stay for the other language)
        case = doc["cases"][int(argv[argv.index("--write") + 1])]
        store = make_store(eng)
        for step in case["steps"]:
            if step["op"] in ("decomposition", "tool_workflow", "verification_plan", "recovery", "attempts"):
                write(store, eng, step)
        return 0
    results = {c["name"]: run_case(eng, c) for c in doc["cases"]}
    if "--print" in argv:
        print(json.dumps(results, indent=1, default=str))
        return 0
    if "--update" in argv:
        for c in doc["cases"]:
            observed = iter(results[c["name"]])
            for step in c["steps"]:
                if step["op"] == "observe":
                    step["expect"] = next(observed)
        CASES.write_text(json.dumps(doc, indent=2) + "\n")
        print(f"wrote expectations for {len(doc['cases'])} cases")
        return 0
    bad = 0
    for c in doc["cases"]:
        want = [s["expect"] for s in c["steps"] if s["op"] == "observe"]
        got = json.loads(json.dumps(results[c["name"]], default=str))
        if want != got:
            bad += 1
            print(f"DIFFERENT: {c['name']}")
    print("ok" if not bad else f"{bad} case(s) differ")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
