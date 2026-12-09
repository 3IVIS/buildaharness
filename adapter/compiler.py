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
import logging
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

HARNESS_NODES_MODES = ("local", "service")
# What a request or HARNESS_NODES_MODE may say. ``auto`` (also what an unset variable means) is "service when the node
# service is configured, else local"; it is resolved here, so every caller below sees ``local`` or ``service``.
HARNESS_NODES_CHOICES = ("auto", *HARNESS_NODES_MODES)

_log = logging.getLogger(__name__)
_warned_no_service = False


class CompilerError(ValueError):
    """The compiler refused the spec; the message says why."""


class CompilerUnavailableError(RuntimeError):
    """The compiler itself could not run: a deployment fault, not a fault in the spec."""


def safe_id(node_id: str) -> str:
    """The identifier a node is named by in generated code."""
    return "".join(c if (c.isalnum() or c == "_") else "_" for c in node_id).lstrip("0123456789") or "_node"


def harness_nodes_mode(requested: str | None = None) -> str:
    """Where the harness canvas nodes of a compiled Python flow run: ``local`` (the in-process ``harness`` package) or
    ``service`` (the node service). The request's value wins, else ``HARNESS_NODES_MODE``, else ``auto``.

    ``auto`` is the default: ``service`` when ``NODE_SERVICE_URL`` and ``NODE_SERVICE_SECRET`` are both set in the
    environment, otherwise ``local`` with a warning (once per process). An explicit ``local`` or ``service`` always
    wins; ``HARNESS_NODES_MODE=local`` is the rollback. The TypeScript compiler's own default stays ``local``: this
    function always sends it an explicit mode."""
    global _warned_no_service
    mode = requested if requested else (os.environ.get("HARNESS_NODES_MODE") or "auto")
    if mode not in HARNESS_NODES_CHOICES:
        raise CompilerError(f"harness_nodes must be 'auto', 'local' or 'service', not {mode!r}")
    if mode != "auto":
        return mode
    if os.environ.get("NODE_SERVICE_URL") and os.environ.get("NODE_SERVICE_SECRET"):
        return "service"
    if not _warned_no_service:
        _warned_no_service = True
        _log.warning(
            "harness_nodes is 'auto' and the node service is not configured (NODE_SERVICE_URL and "
            "NODE_SERVICE_SECRET): harness nodes run in the in-process Python harness (local mode)."
        )
    return "local"


def unserved_features(spec: dict) -> list[str]:
    """What the flow uses that service mode refuses to compile (a non-string ``input_key``; the process helpers and
    ``harness_state`` are served since 2026-12-10); empty when the flow compiles in service mode. Asked of the
    compiler itself (``check_service``), so there is one list."""
    reply = _run({"check_service": True, "spec": spec}, _TIMEOUT_S)
    if not reply.get("ok"):
        raise CompilerError(reply.get("detail", "the compiler could not check the flow"))
    return [item["feature"] for item in reply["unserved"]]


def harness_nodes_mode_for(spec: dict, requested: str | None = None) -> str:
    """The mode of one flow. An explicit ``local`` or ``service`` (the request or ``HARNESS_NODES_MODE``) is returned
    as it is: ``service`` stays strict and refuses at compile time what the node service cannot run. ``auto`` is decided
    per flow: ``service`` when the node service is configured AND the flow compiles in service mode, else ``local``; a
    flow that falls back is named in one structured log line, with what it uses that the service does not serve. So
    ``auto`` never makes a flow that worked before fail to compile."""
    explicit = requested if requested else (os.environ.get("HARNESS_NODES_MODE") or "auto")
    mode = harness_nodes_mode(requested)
    if explicit != "auto" or mode != "service":
        return mode
    unserved = unserved_features(spec)
    if not unserved:
        return "service"
    _log.warning(
        "%s",
        json.dumps(
            {
                "event": "harness_nodes_fallback",
                "mode": "local",
                "flow": str(spec.get("id") or spec.get("name") or ""),
                "reason": "the node service does not serve what the flow uses",
                "unserved": unserved,
            }
        ),
    )
    return "local"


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
    # The Python targets only: Mastra runs its harness in TypeScript and refuses the option. 'local' sends nothing, so
    # the request is what it always was.
    if runtime != "mastra" and harness_nodes_mode_for(spec, harness_nodes) == "service":
        request["harness_nodes"] = "service"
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


# The client module a service-mode compile makes the generated code import. The code text alone does not carry it.
_SERVICE_CLIENT = "buildaharness_harness_client"
SERVICE_CODE_NOTE = (
    "This code calls the node service through buildaharness_harness_client (packages/compiler/python/"
    "buildaharness_harness_client.py: put it next to this file) and needs NODE_SERVICE_URL and NODE_SERVICE_SECRET "
    "when it runs. For code that runs on its own with the Python harness, compile with harness_nodes='local'."
)


def _with_service_note(code: str, warnings: list[str]) -> tuple[str, list[str]]:
    """A compile in service mode says what its code needs once it leaves this server, so that code copied out of the
    platform does not fail at run time on a missing module."""
    if f"from {_SERVICE_CLIENT} import" in code or f"import {_SERVICE_CLIENT}" in code:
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
    return [_with_service_note(r["code"], r["warnings"]) if r["ok"] else CompilerError(r["detail"]) for r in replies]


def compile_langgraph(spec: dict, harness_nodes: str | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "langgraph", None, harness_nodes)


def compile_crewai(spec: dict, harness_nodes: str | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "crewai", None, harness_nodes)


def compile_mastra(spec: dict, code_nodes: dict[str, Any] | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "mastra", code_nodes)


def compile_maf(spec: dict, harness_nodes: str | None = None) -> tuple[str, list[str]]:
    return _compile(spec, "microsoft_agent_framework", None, harness_nodes)
