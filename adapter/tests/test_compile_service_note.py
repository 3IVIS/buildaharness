"""A compile of a flow with harness nodes says what its code needs once it leaves the server (the client module and
the service settings); a flow without them adds nothing, and 'local' is refused (retired 2026-12-10)."""

from __future__ import annotations

from typing import Any

import pytest

import compiler


def _fake_run(code: str):
    def run(request: dict[str, Any], timeout_s: int) -> dict[str, Any]:
        if "batch" in request:
            return {"batch": [{"ok": True, "code": code, "warnings": ["w"]} for _ in request["batch"]]}
        return {"ok": True, "code": code, "warnings": ["w"]}

    return run


SERVICE_CODE = "from buildaharness_harness_client import call_harness\n"


@pytest.fixture(autouse=True)
def _no_service_check(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(compiler, "prepare_service_mode", lambda: None)


def test_a_service_compile_names_the_client_module_and_the_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(compiler, "_run", _fake_run(SERVICE_CODE))
    code, warnings = compiler.compile_langgraph({}, "service")
    assert code == SERVICE_CODE
    assert warnings == ["w", compiler.SERVICE_CODE_NOTE]
    assert (
        "NODE_SERVICE_URL" in compiler.SERVICE_CODE_NOTE
        and "buildaharness_harness_client.py" in compiler.SERVICE_CODE_NOTE
    )


def test_a_service_compile_whose_code_has_no_client_import_adds_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(compiler, "_run", _fake_run("x = 1\n"))
    assert compiler.compile_langgraph({}, "service")[1] == ["w"]


def test_a_local_compile_is_refused(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(compiler, "_run", _fake_run(SERVICE_CODE))
    with pytest.raises(compiler.CompilerError, match="retired"):
        compiler.compile_langgraph({}, "local")


def test_compile_many_adds_the_note_to_each_service_result(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(compiler, "_run", _fake_run(SERVICE_CODE))
    results = compiler.compile_many([{}, {}], "langgraph", "service")
    assert [r[1] for r in results if not isinstance(r, compiler.CompilerError)] == [
        ["w", compiler.SERVICE_CODE_NOTE]
    ] * 2
