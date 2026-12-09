"""
The compilers, as the API uses them.

Code generation lives in TypeScript (``packages/compiler``), bundled into one Node script. This module runs that script
and keeps the ``compile_*(spec) -> (code, warnings)`` shape. Validation, the capability check and prompt resolution
stay with the caller.

The script is found at ``BUILDAHARNESS_COMPILER``, or in the checkout after ``npm ci`` (or
``npm run bundle -w packages/compiler`` after editing the compiler).
"""

from __future__ import annotations

import importlib.util
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from plugin_loader import load_plugin_modules

_CHECKOUT_BUNDLE = Path(__file__).resolve().parents[1] / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs"
_CHECKOUT_CLIENT_DIR = Path(__file__).resolve().parents[1] / "packages" / "compiler" / "python"
_TIMEOUT_S = 30


class CompilerError(ValueError):
    """The compiler refused the spec; the message says why."""


class CompilerUnavailableError(RuntimeError):
    """The compiler itself could not run: a deployment fault, not a fault in the spec."""


def safe_id(node_id: str) -> str:
    """The identifier a node is named by in generated code."""
    return "".join(c if (c.isalnum() or c == "_") else "_" for c in node_id).lstrip("0123456789") or "_node"


def harness_nodes_mode(requested: str | None = None) -> str:
    """Where the harness canvas nodes of a compiled Python flow run: ``service``, the node service, the only mode
    since 2026-12-10 (local mode, the in-process ``harness`` package, was retired). A request may leave the value out or
    say ``service``; anything else is refused. There is no environment variable any more."""
    if requested in (None, "", "service"):
        return "service"
    if requested == "local":
        raise CompilerError(
            "harness_nodes 'local' was retired (2026-12-10): harness nodes run in the node service; "
            "leave harness_nodes out or send 'service'"
        )
    raise CompilerError(f"harness_nodes must be 'service', not {requested!r}")


def service_configured() -> bool:
    """Whether this process can reach a node service: NODE_SERVICE_URL and NODE_SERVICE_SECRET are both set."""
    return bool(os.environ.get("NODE_SERVICE_URL") and os.environ.get("NODE_SERVICE_SECRET"))


def prepare_service_mode() -> None:
    """What generated service-mode code needs in this process: its client module importable (``from
    buildaharness_harness_client import ...``). The service's address and secret are ``NODE_SERVICE_URL`` and
    ``NODE_SERVICE_SECRET``, read from the environment by the client when a node runs; they are not checked here, so a
    flow compiles without a service, and a run without one fails at its first harness node with a message that says
    so."""
    if "buildaharness_harness_client" in sys.modules or importlib.util.find_spec("buildaharness_harness_client"):
        return
    folder = os.environ.get("BUILDAHARNESS_HARNESS_CLIENT_DIR") or str(_CHECKOUT_CLIENT_DIR)
    if not (Path(folder) / "buildaharness_harness_client.py").is_file():
        raise CompilerUnavailableError(
            f"harness_nodes 'service' needs buildaharness_harness_client.py, and it is not in {folder}."
        )
    sys.path.append(folder)


def _plugin_tool_impls() -> dict[str, Any]:
    impls: dict[str, Any] = {}
    for plugin in load_plugin_modules("tool_impls"):
        impls.update(getattr(plugin, "EXTRA_TOOL_IMPLS", {}))
    return impls


def _request(
    spec: dict, runtime: str, code_nodes: dict[str, Any] | None = None, harness_nodes: str | None = None
) -> dict[str, Any]:
    request: dict[str, Any] = {"spec": spec, "runtime": runtime, "codegen_only": True}
    # The Python targets only: Mastra runs its harness in TypeScript and refuses the option.
    if runtime != "mastra":
        request["harness_nodes"] = harness_nodes_mode(harness_nodes)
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


# The client module the generated code of a flow with harness nodes imports. The code text alone does not carry it.
_SERVICE_CLIENT = "buildaharness_harness_client"
SERVICE_CODE_NOTE = (
    "This code calls the node service through buildaharness_harness_client (packages/compiler/python/"
    "buildaharness_harness_client.py: put it next to this file) and needs NODE_SERVICE_URL and NODE_SERVICE_SECRET "
    "when it runs."
)
NO_SERVICE_MESSAGE = (
    "This flow has harness nodes, which run in the node service, and no node service is configured: set "
    "NODE_SERVICE_URL and NODE_SERVICE_SECRET (docker compose up node-service). Local mode, which ran them in this "
    "process, was retired on 2026-12-10."
)


def _uses_service(code: str) -> bool:
    return f"from {_SERVICE_CLIENT} import" in code or f"import {_SERVICE_CLIENT}" in code


def _with_service_note(code: str, warnings: list[str]) -> tuple[str, list[str]]:
    """A flow with harness nodes fails to compile when no node service is configured, and says what its code needs once
    it leaves this server, so that code copied out of the platform does not fail at run time on a missing module."""
    if _uses_service(code):
        if not service_configured():
            raise CompilerError(NO_SERVICE_MESSAGE)
        return code, [*warnings, SERVICE_CODE_NOTE]
    return code, warnings


def _compile(
    spec: dict, runtime: str, code_nodes: dict[str, Any] | None = None, harness_nodes: str | None = None
) -> tuple[str, list[str]]:
    request = _request(spec, runtime, code_nodes, harness_nodes)
    if request.get("harness_nodes") == "service":
        prepare_service_mode()
        return _with_service_note(*_result(_run(request, _TIMEOUT_S)))
    return _result(_run(request, _TIMEOUT_S))


def compile_many(
    specs: list[dict], runtime: str, harness_nodes: str | None = None
) -> list[tuple[str, list[str]] | CompilerError]:
    """Compile many specs in one process; a refused spec gives its error in its place."""
    requests = [_request(spec, runtime, None, harness_nodes) for spec in specs]
    if any(r.get("harness_nodes") == "service" for r in requests):
        prepare_service_mode()
    replies = _run({"batch": requests}, _TIMEOUT_S * 10)["batch"]
    out: list[tuple[str, list[str]] | CompilerError] = []
    for r in replies:
        try:
            out.append(_with_service_note(r["code"], r["warnings"]) if r["ok"] else CompilerError(r["detail"]))
        except CompilerError as error:
            out.append(error)
    return out


def compile_langgraph(spec: dict, harness_nodes: str | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "langgraph", None, harness_nodes)


def compile_crewai(spec: dict, harness_nodes: str | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "crewai", None, harness_nodes)


def compile_mastra(spec: dict, code_nodes: dict[str, Any] | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "mastra", code_nodes)


def compile_maf(spec: dict, harness_nodes: str | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "microsoft_agent_framework", None, harness_nodes)
