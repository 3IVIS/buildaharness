"""The switch of the compiler and the adapter for harness nodes: the node service is the only mode (local mode was
retired on 2026-12-10), a flow with harness nodes needs it to compile, and the files that still need the Python
harness package are listed with a reason."""

from __future__ import annotations

import re
from pathlib import Path

import pytest

import compiler
from compiler import CompilerError, compile_langgraph, compile_mastra, harness_nodes_mode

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
    for name in ("NODE_SERVICE_URL", "NODE_SERVICE_SECRET"):
        monkeypatch.delenv(name, raising=False)


def test_service_is_the_only_mode() -> None:
    assert harness_nodes_mode() == "service"
    assert harness_nodes_mode("") == "service"
    assert harness_nodes_mode("service") == "service"


@pytest.mark.parametrize("bad", ["elsewhere", "SERVICE", "auto"])
def test_any_other_value_is_refused(bad: str) -> None:
    with pytest.raises(CompilerError, match="harness_nodes"):
        harness_nodes_mode(bad)
    with pytest.raises(CompilerError, match="harness_nodes"):
        compile_langgraph(_spec(), bad)


def test_local_is_refused_with_a_message_that_says_it_was_retired() -> None:
    with pytest.raises(CompilerError, match="retired"):
        harness_nodes_mode("local")
    with pytest.raises(CompilerError, match="retired"):
        compile_langgraph(_spec(), "local")


def test_the_environment_variable_of_local_mode_is_not_read(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HARNESS_NODES_MODE", "local")
    assert harness_nodes_mode() == "service"
    assert "from buildaharness_harness_client import" in compile_langgraph(_spec())[0]


def test_a_flow_with_harness_nodes_needs_the_service_to_compile(monkeypatch: pytest.MonkeyPatch) -> None:
    _unconfigured(monkeypatch)
    with pytest.raises(CompilerError, match="NODE_SERVICE_URL and NODE_SERVICE_SECRET"):
        compile_langgraph(_spec())
    monkeypatch.setenv("NODE_SERVICE_URL", "http://127.0.0.1:1")
    with pytest.raises(CompilerError, match="NODE_SERVICE_URL"):
        compile_langgraph(_spec())  # the secret is missing
    monkeypatch.setenv("NODE_SERVICE_SECRET", "x" * 20)
    code, warnings = compile_langgraph(_spec())
    assert "from buildaharness_harness_client import" in code
    assert any("NODE_SERVICE_URL and NODE_SERVICE_SECRET" in w for w in warnings)  # what the code needs, said once


def test_a_flow_without_harness_nodes_needs_no_service(monkeypatch: pytest.MonkeyPatch) -> None:
    _unconfigured(monkeypatch)
    plain = {"id": "p", "nodes": [{"id": "i", "type": "input"}, {"id": "o", "type": "output"}], "edges": []}
    code, warnings = compile_langgraph(plain)
    assert "buildaharness_harness_client" not in code
    assert not any("NODE_SERVICE_URL" in w for w in warnings)


def test_mastra_runs_its_harness_in_typescript_and_needs_no_service(monkeypatch: pytest.MonkeyPatch) -> None:
    _unconfigured(monkeypatch)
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


_TOP_LEVEL_HARNESS_IMPORT = re.compile(r"^(from harness[. ]|import harness)", re.M)


def test_the_files_that_need_the_harness_package_are_listed_with_a_reason_and_really_import_it() -> None:
    """HARNESS_ABSENT=1 leaves out these files (docs/service-mode-differences.md, D12); a file that no longer imports
    `harness` must leave the list (it can run without)."""
    from tests.service_mode import ABSENT_NEEDS_HARNESS

    for name, reason in ABSENT_NEEDS_HARNESS.items():
        text = (TESTS / name).read_text(encoding="utf-8")
        assert reason.strip()
        assert _TOP_LEVEL_HARNESS_IMPORT.search(text), (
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
