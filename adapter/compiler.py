"""
The compilers, as the API uses them.

Code generation lives in TypeScript (``packages/compiler``), bundled into one Node script. This module runs that script
and keeps the ``compile_*(spec) -> (code, warnings)`` shape. Validation, the capability check and prompt resolution
stay with the caller.

The script is found at ``BUILDAHARNESS_COMPILER``, or in the checkout after ``npm ci`` (or
``npm run bundle -w packages/compiler`` after editing the compiler).
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

from plugin_loader import load_plugin_modules

_CHECKOUT_BUNDLE = Path(__file__).resolve().parents[1] / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs"
_TIMEOUT_S = 30


class CompilerError(ValueError):
    """The compiler refused the spec; the message says why."""


class CompilerUnavailableError(RuntimeError):
    """The compiler itself could not run: a deployment fault, not a fault in the spec."""


def safe_id(node_id: str) -> str:
    """The identifier a node is named by in generated code."""
    return "".join(c if (c.isalnum() or c == "_") else "_" for c in node_id).lstrip("0123456789") or "_node"


def _plugin_tool_impls() -> dict[str, Any]:
    impls: dict[str, Any] = {}
    for plugin in load_plugin_modules("tool_impls"):
        impls.update(getattr(plugin, "EXTRA_TOOL_IMPLS", {}))
    return impls


def _request(spec: dict, runtime: str, code_nodes: dict[str, Any] | None = None) -> dict[str, Any]:
    request: dict[str, Any] = {"spec": spec, "runtime": runtime, "codegen_only": True}
    if code_nodes is not None:
        # Mastra only: import the code steps from a module instead of calling the node service
        request["code_nodes"] = code_nodes
    if runtime == "microsoft_agent_framework":
        request["extra_tool_impls"] = _plugin_tool_impls()
    return request


def _run(payload: dict[str, Any], timeout_s: int) -> dict[str, Any]:
    node = shutil.which("node")
    if node is None:
        raise CompilerUnavailableError("The FlowSpec compiler needs Node.js, and `node` is not on PATH.")
    bundle = Path(os.environ.get("BUILDAHARNESS_COMPILER") or _CHECKOUT_BUNDLE)
    if not bundle.is_file():
        raise CompilerUnavailableError(f"The FlowSpec compiler is not built: {bundle} does not exist. Run `npm ci`.")
    try:
        # The compiler reads nothing but its input, so it gets none of the server's environment (keys, database URL).
        done = subprocess.run(
            [node, str(bundle)],
            input=json.dumps(payload),
            capture_output=True,
            encoding="utf-8",
            timeout=timeout_s,
            env={},
            check=False,
        )
    except subprocess.TimeoutExpired as exc:
        raise CompilerUnavailableError(f"The FlowSpec compiler did not answer within {timeout_s}s.") from exc
    if done.returncode != 0:
        raise CompilerUnavailableError(f"The FlowSpec compiler failed: {done.stderr.strip()[-2000:]}")
    return json.loads(done.stdout)


def _result(reply: dict[str, Any]) -> tuple[str, list[str]]:
    if not reply["ok"]:
        raise CompilerError(reply["detail"])
    return reply["code"], reply["warnings"]


def _compile(spec: dict, runtime: str, code_nodes: dict[str, Any] | None = None) -> tuple[str, list[str]]:
    return _result(_run(_request(spec, runtime, code_nodes), _TIMEOUT_S))


def compile_many(specs: list[dict], runtime: str) -> list[tuple[str, list[str]] | CompilerError]:
    """Compile many specs in one process; a refused spec gives its error in its place."""
    replies = _run({"batch": [_request(spec, runtime) for spec in specs]}, _TIMEOUT_S * 10)["batch"]
    return [(r["code"], r["warnings"]) if r["ok"] else CompilerError(r["detail"]) for r in replies]


def compile_langgraph(spec: dict) -> tuple[str, list[str]]:
    return _compile(spec, "langgraph")


def compile_crewai(spec: dict) -> tuple[str, list[str]]:
    return _compile(spec, "crewai")


def compile_mastra(spec: dict, code_nodes: dict[str, Any] | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "mastra", code_nodes)


def compile_maf(spec: dict) -> tuple[str, list[str]]:
    return _compile(spec, "microsoft_agent_framework")
