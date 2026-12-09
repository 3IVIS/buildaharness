"""Makes the Python ``harness`` package un-importable for exported flow code (proof 2 of the Python to TypeScript work).

An exported flow in service mode must run where the ``harness`` package does not exist. The tests and the adapter still
need it (they build fixtures with it), so only the importers that have to do without are cut off: code that was
exec()'d into a bare namespace (it has no ``__name__``, which is how every generated flow is loaded) and the client
module itself. No pytest here: ``run_export.py`` uses it in a process of its own as well.
"""

from __future__ import annotations

import builtins
from typing import Any

CLIENT_MODULE = "buildaharness_harness_client"


def blocked_importer(globals_: dict[str, Any] | None) -> bool:
    if not globals_:
        return True
    name = globals_.get("__name__")
    return name is None or name == CLIENT_MODULE


class HarnessBlocker:
    """Refuses `harness` and `harness.*` to the exec()'d code and the client, and records what it refused."""

    def __init__(self) -> None:
        self.refused: list[str] = []
        self._real = builtins.__import__

    def install(self) -> None:
        real = self._real

        def guarded(name: str, globals: Any = None, locals: Any = None, fromlist: Any = (), level: int = 0) -> Any:
            if level == 0 and (name == "harness" or name.startswith("harness.")) and blocked_importer(globals):
                self.refused.append(name)
                raise ImportError(f"No module named {name!r} (the harness package is cut off in service mode)")
            return real(name, globals, locals, fromlist, level)

        builtins.__import__ = guarded

    def remove(self) -> None:
        builtins.__import__ = self._real
