"""
Which Python modules a flow may have the server call.

A flow names modules in its fn_ref settings and in local tool_refs, and the generated code imports and calls them in
the server's process. So the operator lists them: ``rag_utils`` plus the comma-separated ``EXTRA_CALLABLE_MODULES``.
A module is matched by its exact name. The same list serves the Mastra runner's /run/fn_ref bridge.

Two settings of a flow reach the server's own environment and are checked here too: the ``sql_query`` tool, which
runs the flow's SQL against ``SQL_TOOL_DATABASE_URL`` (never the platform's own database), and an MCP tool's
``mcp_server_url``, which names the environment variable that holds the address it posts to.

This is checked where the server executes a flow. Compiling a flow to export it needs no listing.
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from typing import Any

from sqlalchemy.engine import URL, make_url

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


def _server(url: URL) -> tuple[str, str, int]:
    host = str(url.query.get("host") or url.host or "localhost").lower()
    if host in ("127.0.0.1", "::1"):
        host = "localhost"
    return url.get_backend_name(), host, url.port or 5432


def _reaches_platform(tool_url: str, platform_url: str) -> bool:
    """Whether the SQL tool's database is the platform's, or is opened with the platform's own account."""
    try:
        tool, platform = make_url(tool_url), make_url(platform_url)
        if tool.get_backend_name() == "sqlite" or platform.get_backend_name() == "sqlite":
            if tool.get_backend_name() != platform.get_backend_name():
                return False
            paths = [os.path.realpath((u.database or "").removeprefix("file:")) for u in (tool, platform)]
            return paths[0] == paths[1]
        if _server(tool) != _server(platform):
            return False
        return (tool.database or tool.username) == platform.database or tool.username == platform.username
    except Exception:
        return True


def _require_own_sql_database(spec: dict) -> None:
    tools = spec.get("tools")
    if not isinstance(tools, dict) or "sql_query" not in tools:
        return
    from db import DATABASE_URL

    url = os.getenv("SQL_TOOL_DATABASE_URL", "")
    if not url:
        raise ModuleNotAllowedError(
            "This server has no database for the sql_query tool. Its operator can set SQL_TOOL_DATABASE_URL "
            "to a database of its own (not the platform's), with a read-only account."
        )
    if _reaches_platform(url, DATABASE_URL):
        raise ModuleNotAllowedError(
            "SQL_TOOL_DATABASE_URL points at the platform's own database or account, which flows must not reach."
        )


def _require_mcp_url_variables(spec: dict) -> None:
    tools = spec.get("tools")
    for tool in tools.values() if isinstance(tools, dict) else ():
        url = tool.get("mcp_server_url") if isinstance(tool, dict) else None
        if not isinstance(url, str):
            continue
        name = url.replace("${", "").replace("}", "")  # as the compiler reads it
        if name in os.environ and not name.endswith("_MCP_URL"):
            raise ModuleNotAllowedError(
                f"Flows cannot read the server's setting '{name}': an MCP server's address is taken from a "
                "variable whose name ends in _MCP_URL."
            )


def require_listed_modules(spec: dict) -> None:
    """Raise unless every function the flow would have the server call is in a listed module, and the flow reaches
    neither the platform's database nor a setting of the server."""
    _require_own_sql_database(spec)
    _require_mcp_url_variables(spec)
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
