"""The API's side of the TypeScript compiler (adapter/compiler.py)."""

from __future__ import annotations

import types

import pytest

import compiler
from tests.conftest import MINIMAL_SPEC


def test_a_refused_spec_is_a_compiler_error() -> None:
    spec = {"nodes": [{"id": "a')\nraise SystemExit\n#", "type": "input"}], "edges": []}
    with pytest.raises(compiler.CompilerError):
        compiler.compile_langgraph(spec)


def test_a_batch_keeps_order_and_reports_each_refusal() -> None:
    bad = {"nodes": [{"id": 1}], "edges": []}
    good, refused = compiler.compile_many([MINIMAL_SPEC, bad], "langgraph")
    assert good == compiler.compile_langgraph(MINIMAL_SPEC)
    assert isinstance(refused, compiler.CompilerError)


def test_a_missing_bundle_is_a_deployment_fault(monkeypatch, tmp_path) -> None:
    monkeypatch.setenv("BUILDAHARNESS_COMPILER", str(tmp_path / "absent.mjs"))
    with pytest.raises(compiler.CompilerUnavailableError, match="not built"):
        compiler.compile_langgraph(MINIMAL_SPEC)


def test_the_compiler_gets_none_of_the_servers_environment(monkeypatch, tmp_path) -> None:
    probe = tmp_path / "probe.mjs"
    probe.write_text(
        "process.stdout.write(JSON.stringify({ok: true, code: String(process.env.JWT_SECRET), warnings: []}))\n"
    )
    monkeypatch.setenv("BUILDAHARNESS_COMPILER", str(probe))
    monkeypatch.setenv("JWT_SECRET", "must-not-be-passed-on")
    assert compiler.compile_langgraph(MINIMAL_SPEC)[0] == "undefined"


def test_plugin_tool_bodies_reach_the_maf_compiler(monkeypatch) -> None:
    plugin = types.SimpleNamespace(EXTRA_TOOL_IMPLS={"my_tool": ("import fractions", ["return 'from the plugin'"])})
    monkeypatch.setattr(compiler, "load_plugin_modules", lambda kind: [plugin])
    spec = {**MINIMAL_SPEC, "tools": {"my_tool": {"tool_ref": "my_tool"}}}
    spec["nodes"] = [*spec["nodes"], {"id": "t", "type": "tool_invoke", "tool_ref": "my_tool"}]
    code, _ = compiler.compile_maf(spec)
    assert "return 'from the plugin'" in code
    assert "import fractions" in code


async def test_compile_does_not_blame_the_spec_when_the_compiler_cannot_run(
    client, auth_headers, monkeypatch, tmp_path
) -> None:
    monkeypatch.setenv("BUILDAHARNESS_COMPILER", str(tmp_path / "absent.mjs"))
    with pytest.raises(compiler.CompilerUnavailableError):
        await client.post("/compile", json={"spec": MINIMAL_SPEC}, headers=auth_headers)
