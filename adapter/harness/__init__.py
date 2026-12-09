"""
Build A Harness: the Python harness is gone.

(2026-12-10: local mode was retired, and the planner, ``loop.py``, ``policy.py`` and every module only they kept were
deleted with the harness-state and escalation models. The reasoning and control layers are the TypeScript harness in
``packages/harness``, served to generated flows by the node service in ``packages/node-service``; the harness-state
endpoints of the adapter validate against ``adapter/harness_state_schema.json`` (``adapter/harness_state_layer.py``).)

What is left of this package is ``langfuse_tracing`` (kept on purpose, owner decision 2026-12-08; nothing imports it
now). Import it as ``harness.langfuse_tracing``; names resolve on first access so that importing the package stays free.
"""

from __future__ import annotations

import importlib
from typing import Any

_LAZY_EXPORTS: dict[str, str] = {
    "HarnessTraceContext": "langfuse_tracing",
    "emit_escalation_event": "langfuse_tracing",
    "emit_iteration_span": "langfuse_tracing",
    "emit_strategy_change_event": "langfuse_tracing",
}

__all__ = sorted(_LAZY_EXPORTS)


def __getattr__(name: str) -> Any:
    module_name = _LAZY_EXPORTS.get(name)
    if module_name is None:
        raise AttributeError(f"module {__name__!r} has no attribute {name!r}")
    value = getattr(importlib.import_module(f"{__name__}.{module_name}"), name)
    globals()[name] = value
    return value


def __dir__() -> list[str]:
    return sorted(set(globals()) | set(_LAZY_EXPORTS))
