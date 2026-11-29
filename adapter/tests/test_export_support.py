"""Runs the exported code of every case in every runtime, against a scripted model, and compares the outcome with
spec/support.json, from which the support tables are generated. A fix and a regression both show up here.

Needs the four frameworks (tests/exports/requirements.txt, and `npm ci && npm run build` in mastra-runner), so the
runs are skipped unless EXPORT_BASELINE=1. CI job: "Exports run in all four frameworks".
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from tests.exports.baseline import CASES, RUNTIMES, Case, run_case
from tests.exports.scripted_model import scripted_model

SUPPORT = json.loads((Path(__file__).resolve().parents[2] / "spec" / "support.json").read_text())
RUNS = [(runtime, case) for runtime in RUNTIMES for case in CASES if runtime in case.runtimes]


def recorded(runtime: str, case: Case) -> set[str]:
    """The outcome(s) spec/support.json holds for this case: one per node type the case covers."""
    results = set()
    for subject in case.covers:
        kind, _, name = subject.rpartition(":")
        if kind == "edge":
            results.add(SUPPORT["edges"][name][runtime])
        elif kind == "capability":
            results.add(SUPPORT[name][runtime])
        else:
            results.add(SUPPORT["nodes"][name]["result"][runtime])
    return results


def test_every_node_type_has_a_case() -> None:
    covered = {subject for case in CASES for subject in case.covers if ":" not in subject}
    assert covered == set(SUPPORT["nodes"])


def test_every_claimed_capability_has_a_passing_run_or_says_why_not() -> None:
    for runtime, capabilities in SUPPORT["capabilities"].items():
        for name, level in capabilities.items():
            if level == "missing" or f"{runtime}.{name}" in SUPPORT["unverified"]:
                continue
            if name == "durable_checkpoint":
                assert SUPPORT["resume"][runtime] == "pass", f"{runtime}.{name}"
            else:
                node = {"human_interrupt": "hitl_breakpoint", "parallel_join": "parallel_join"}[name]
                allowed = {"pass"} if level == "full" else {"pass", "weak"}
                assert SUPPORT["nodes"][node]["result"][runtime] in allowed, f"{runtime}.{name}"


@pytest.fixture(scope="module")
def model():
    with scripted_model() as endpoint:
        yield endpoint


@pytest.mark.skipif(not os.environ.get("EXPORT_BASELINE"), reason="set EXPORT_BASELINE=1 to run the exports")
@pytest.mark.parametrize(("runtime", "case"), RUNS, ids=[f"{r}-{c.covers[0]}" for r, c in RUNS])
def test_export_behaves_as_recorded(runtime: str, case: Case, model: tuple[str, list[dict]]) -> None:
    outcome, runs = run_case(runtime, case, *model)
    detail = "; ".join(f"{r.status} {r.error[:200]}" for r in runs)
    assert {outcome} == recorded(runtime, case), detail
