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


def _unconfigured(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("HARNESS_NODES_MODE", "NODE_SERVICE_URL", "NODE_SERVICE_SECRET"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setattr(compiler, "_warned_no_service", False)


def test_the_default_is_auto_and_without_a_service_it_is_local_with_one_warning(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    _unconfigured(monkeypatch)
    with caplog.at_level("WARNING", logger="compiler"):
        assert harness_nodes_mode() == "local"
        assert harness_nodes_mode() == "local"
        assert harness_nodes_mode("auto") == "local"
    warnings = [r for r in caplog.records if "node service is not configured" in r.getMessage()]
    assert len(warnings) == 1  # once per process, not per compile
    code, _ = compile_langgraph(_spec())
    assert "from buildaharness_harness_client import" not in code and "HarnessRunState" in code


def test_auto_is_service_when_the_url_and_the_secret_are_both_set(monkeypatch: pytest.MonkeyPatch) -> None:
    _unconfigured(monkeypatch)
    monkeypatch.setenv("NODE_SERVICE_URL", "http://127.0.0.1:1")
    assert harness_nodes_mode() == "local"  # the secret is missing
    monkeypatch.setenv("NODE_SERVICE_SECRET", "x" * 20)
    assert harness_nodes_mode() == "service"
    assert harness_nodes_mode("auto") == "service"
    monkeypatch.setenv("HARNESS_NODES_MODE", "auto")
    assert harness_nodes_mode() == "service"
    assert "from buildaharness_harness_client import" in compile_langgraph(_spec())[0]
    monkeypatch.delenv("NODE_SERVICE_URL")
    assert harness_nodes_mode() == "local"


def test_an_explicit_value_beats_auto_either_way(monkeypatch: pytest.MonkeyPatch) -> None:
    _unconfigured(monkeypatch)
    monkeypatch.setenv("NODE_SERVICE_URL", "http://127.0.0.1:1")
    monkeypatch.setenv("NODE_SERVICE_SECRET", "x" * 20)
    assert harness_nodes_mode("local") == "local"
    monkeypatch.setenv("HARNESS_NODES_MODE", "local")  # the rollback
    assert harness_nodes_mode() == "local" and harness_nodes_mode("service") == "service"
    assert "from buildaharness_harness_client import" not in compile_langgraph(_spec())[0]
    monkeypatch.setenv("HARNESS_NODES_MODE", "service")
    monkeypatch.delenv("NODE_SERVICE_URL")
    assert harness_nodes_mode() == "service"  # explicit: not downgraded because nothing is configured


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


_TOP_LEVEL_HARNESS_IMPORT = re.compile(r"^(from harness[. ]|import harness)", re.M)


def test_the_files_that_need_the_harness_package_are_listed_with_a_reason_and_really_import_it() -> None:
    """HARNESS_ABSENT=1 (ledger D12) leaves out these files; a file that no longer imports `harness` must leave the
    list (it can run without)."""
    from tests.service_mode import ABSENT_NEEDS_HARNESS

    for name, reason in ABSENT_NEEDS_HARNESS.items():
        text = (TESTS / name).read_text(encoding="utf-8")
        assert reason.strip()
        assert _TOP_LEVEL_HARNESS_IMPORT.search(text) or "run_py_canvas_nodes" in text, (
            f"{name} no longer needs the harness package: take it off the list"
        )


def test_the_suites_of_the_absent_proof_do_not_import_the_harness_package_at_module_level() -> None:
    """The CI job `harness-absent-proof` collects these with `harness` un-importable (a file that imports it at the top
    would fail to collect there; the listed ones are left out by tests/conftest.py)."""
    from tests.service_mode import ABSENT_NEEDS_HARNESS

    ci = (TESTS.parents[1] / ".github" / "workflows" / "ci.yml").read_text(encoding="utf-8")
    assert "harness-absent-proof:" in ci, "the job harness-absent-proof is missing from ci.yml"
    job = re.split(r"^  [a-z][\w-]*:\s*$", ci.split("harness-absent-proof:")[1], maxsplit=1, flags=re.M)[0]
    names = re.findall(r"tests/(test_\w+\.py)", job)
    assert names
    for name in names:
        if name in ABSENT_NEEDS_HARNESS:
            continue
        text = (TESTS / name).read_text(encoding="utf-8")
        assert not _TOP_LEVEL_HARNESS_IMPORT.search(text), f"{name} imports harness at module level"
