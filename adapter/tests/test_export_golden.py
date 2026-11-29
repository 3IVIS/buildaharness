"""What each export generates today, saved as golden files: the output the TypeScript compilers have to reproduce.

UPDATE_GOLDENS=1 pytest tests/test_export_golden.py     # after an intended change to an adapter
"""

from __future__ import annotations

import json
import os
from pathlib import Path

import pytest

from tests.exports.baseline import RUNTIMES, compile_flow

HERE = Path(__file__).resolve().parent / "exports"
FLOWS = sorted((HERE / "flows").glob("*.json")) + sorted((HERE.parents[2] / "flows").glob("*.json"))
EXTENSION = {"mastra": "js"}


def golden_path(runtime: str, flow: Path) -> Path:
    # ".golden" keeps linters, type checkers and test collectors away from generated code.
    return HERE / "golden" / runtime / f"{flow.stem}.{EXTENSION.get(runtime, 'py')}.golden"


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
    assert sorted(p.name for p in (HERE / "golden").rglob("*.golden") if p not in expected) == []
