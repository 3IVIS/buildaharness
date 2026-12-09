"""The switch of the compiler and the adapter for harness service mode, and the ledger of what differs (local mode;
needs no node service). The proof itself is HARNESS_NODES_MODE=service over the harness suites
(tests/service_mode.py)."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

import compiler
from compiler import CompilerError, compile_langgraph, compile_mastra, harness_nodes_mode
from tests.service_mode import LEDGER, ledger_ids

TESTS = Path(__file__).parent


def _spec() -> dict:
    return {
        "spec_version": "0.2.0",
        "id": "s",
        "name": "s",
        "state_schema": {"type": "object", "properties": {"message": {"type": "string"}}},
        "harness_meta": {"enabled": True, "input_key": "message"},
        "nodes": [
            {"id": "start", "type": "input"},
            {"id": "g", "type": "gather_evidence", "harness_config": {"source_tool": "echo"}},
            {"id": "done", "type": "output"},
        ],
        "edges": [{"type": "direct", "from": "start", "to": "g"}, {"type": "direct", "from": "g", "to": "done"}],
    }


def test_the_default_is_local(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("HARNESS_NODES_MODE", raising=False)
    assert harness_nodes_mode() == "local"
    code, _ = compile_langgraph(_spec())
    assert "from buildaharness_harness_client import" not in code and "HarnessRunState" in code


def test_the_request_wins_over_the_environment(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HARNESS_NODES_MODE", "service")
    assert harness_nodes_mode() == "service" and harness_nodes_mode("local") == "local"
    assert "from buildaharness_harness_client import" in compile_langgraph(_spec())[0]
    assert "from buildaharness_harness_client import" not in compile_langgraph(_spec(), "local")[0]
    monkeypatch.setenv("HARNESS_NODES_MODE", "local")
    assert "from buildaharness_harness_client import" in compile_langgraph(_spec(), "service")[0]


@pytest.mark.parametrize("bad", ["elsewhere", "SERVICE"])
def test_a_value_that_is_neither_is_refused(bad: str, monkeypatch: pytest.MonkeyPatch) -> None:
    with pytest.raises(CompilerError, match="harness_nodes"):
        harness_nodes_mode(bad)
    monkeypatch.setenv("HARNESS_NODES_MODE", bad)
    with pytest.raises(CompilerError):
        compile_langgraph(_spec())


def test_mastra_runs_its_harness_in_typescript_whatever_the_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HARNESS_NODES_MODE", "service")
    code, _ = compile_mastra(_spec())
    assert "from buildaharness_harness_client import" not in code


def test_the_client_is_made_importable_for_the_generated_code(monkeypatch: pytest.MonkeyPatch) -> None:
    import sys

    monkeypatch.setattr(sys, "path", list(sys.path))
    monkeypatch.delitem(sys.modules, "buildaharness_harness_client", raising=False)
    monkeypatch.setenv("BUILDAHARNESS_HARNESS_CLIENT_DIR", str(compiler._CHECKOUT_CLIENT_DIR))
    compiler.prepare_service_mode()
    import importlib

    assert importlib.import_module("buildaharness_harness_client").PROTOCOL == 1
    monkeypatch.delitem(sys.modules, "buildaharness_harness_client")


def test_every_local_only_mark_names_a_row_of_the_ledger_and_every_row_is_used() -> None:
    used: dict[str, list[str]] = {}
    for path in TESTS.glob("test_*.py"):
        for found in re.finditer(r'local_only\(\s*"(D\d+)\b', path.read_text(encoding="utf-8")):
            used.setdefault(found.group(1), []).append(path.name)
    rows = ledger_ids()
    assert LEDGER.exists(), "docs/service-mode-differences.md is missing"
    assert set(used) <= rows, f"marks without a ledger row: {sorted(set(used) - rows)}"
    # a row may stand for a difference no test marks (a feature the compiler refuses), then it says `(no test)`
    unmarked = rows - set(used)
    text = LEDGER.read_text(encoding="utf-8")
    for row in unmarked:
        line = next(line for line in text.splitlines() if re.match(rf"^\|\s*{row}\s*\|", line))
        assert "no test" in line, (
            f"{row} is in the ledger, no test is marked with it, and the row does not say '(no test)'"
        )
