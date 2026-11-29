"""
Which Python modules a flow may have the server call.

A flow names modules in its fn_ref settings and in local tool_refs, and the generated code imports and calls them in
the server's process. So the operator lists them: ``rag_utils`` plus the comma-separated ``EXTRA_CALLABLE_MODULES``.
A module is matched by its exact name. The same list serves the Mastra runner's /run/fn_ref bridge.

This is checked where the server executes a flow. Compiling a flow to export it needs no listing.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from typing import Any

_BUILT_IN = frozenset({"rag_utils"})
_REF_FIELDS = ("fn_ref", "join_fn_ref", "speaker_selection_fn_ref", "reducer_fn_ref")


class ModuleNotAllowedError(ValueError):
    """A flow names a module or function the server may not call."""


def allowed_modules() -> frozenset[str]:
    listed = os.getenv("EXTRA_CALLABLE_MODULES", "").split(",")
    return _BUILT_IN | frozenset(name.strip() for name in listed if name.strip())


def _refs(value: Any) -> Iterator[str]:
    """Every fn_ref setting, wherever it sits in the spec."""
    if isinstance(value, dict):
        for key, item in value.items():
            if key in _REF_FIELDS:
                for ref in item if isinstance(item, list) else [item]:
                    if isinstance(ref, str) and ref:
                        yield ref
            yield from _refs(item)
    elif isinstance(value, list):
        for item in value:
            yield from _refs(item)


def _local_tool_refs(spec: dict) -> Iterator[str]:
    """tool_refs the compilers import: those of local tools written as module:function."""
    tools = spec.get("tools")
    for tool_id, tool in tools.items() if isinstance(tools, dict) else ():
        if isinstance(tool, dict) and tool.get("source") == "local":
            ref = tool.get("tool_ref", tool_id)
            if isinstance(ref, str) and ":" in ref:
                yield ref


def require_listed_modules(spec: dict) -> None:
    """Raise unless every function the flow would have the server call is in a listed module."""
    allowed = allowed_modules()
    for ref in [*_refs(spec), *_local_tool_refs(spec)]:
        module, _, function = ref.rpartition(":") if ":" in ref else (ref, "", "")
        if module not in allowed:
            raise ModuleNotAllowedError(
                f"This server does not allow flows to call module '{module}'. "
                "Its operator can list it in EXTRA_CALLABLE_MODULES."
            )
        if function.startswith("_"):
            raise ModuleNotAllowedError(f"Flows cannot call '{function}': names starting with '_' are not callable.")
