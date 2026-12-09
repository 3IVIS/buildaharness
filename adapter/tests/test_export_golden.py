"""What each export generates today, saved as golden files, so any change to generated code is a reviewed change.

UPDATE_GOLDENS=1 pytest tests/test_export_golden.py     # after an intended change to a compiler
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from tests.exports.baseline import RUNTIMES, compile_flow

ROOT = Path(__file__).resolve().parents[2]
FIXTURES = ROOT / "packages" / "compiler" / "fixtures"
FLOWS = sorted((FIXTURES / "flows").glob("*.json")) + sorted((ROOT / "flows").glob("*.json"))
EXTENSION = {"mastra": "js"}


def golden_path(runtime: str, flow: Path) -> Path:
    # ".golden" keeps linters, type checkers and test collectors away from generated code.
    return FIXTURES / "golden" / runtime / f"{flow.stem}.{EXTENSION.get(runtime, 'py')}.golden"


@pytest.mark.parametrize("flow", FLOWS, ids=lambda p: p.stem)
@pytest.mark.parametrize("runtime", RUNTIMES)
def test_generated_code_is_unchanged(runtime: str, flow: Path) -> None:
    code = compile_flow(runtime, json.loads(flow.read_text()))
    golden = golden_path(runtime, flow)
    if os.environ.get("UPDATE_GOLDENS"):
        golden.parent.mkdir(parents=True, exist_ok=True)
        golden.write_text(code)
    assert golden.exists(), "no golden file: run with UPDATE_GOLDENS=1"
    assert code == golden.read_text()


def test_no_golden_file_is_left_behind() -> None:
    expected = {golden_path(r, f) for r in RUNTIMES for f in FLOWS}
    # packages/compiler/fixtures/golden/service/ holds the service-mode goldens (harnessNodes: 'service').
    # They are checked by the compiler's own tests and by test_harness_service_mode.py, not by this local-mode suite.
    service = FIXTURES / "golden" / "service"
    assert (
        sorted(
            p.name for p in (FIXTURES / "golden").rglob("*.golden") if p not in expected and service not in p.parents
        )
        == []
    )
