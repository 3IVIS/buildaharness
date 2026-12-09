"""Makes the Python memory twin (``harness.agent_memory``) un-importable (proof 3 of the memory replacement).

The ``memory-ts-only`` CI job runs the /memory/* tests with ``MEMORY_BACKEND=ts`` while the twin cannot be imported at
all, so a green run shows that nothing on the TypeScript path reaches back into Python. ``conftest.py`` installs the
blocker before the app is imported when ``MEMORY_TWIN_BLOCKED=1``. A meta-path finder (not a patched ``__import__``) is
used because the app imports the twin the ordinary way, from any module, and a finder also catches
``importlib.import_module``.
"""

from __future__ import annotations

import importlib.abc
import sys
from typing import Any

BLOCKED_PREFIX = "harness.agent_memory"


class TwinBlocked(ImportError):
    pass


class _Blocker(importlib.abc.MetaPathFinder):
    def __init__(self) -> None:
        self.refused: list[str] = []

    def find_spec(self, fullname: str, path: Any = None, target: Any = None) -> None:
        if fullname == BLOCKED_PREFIX or fullname.startswith(BLOCKED_PREFIX + "."):
            self.refused.append(fullname)
            raise TwinBlocked(f"No module named {fullname!r} (the Python memory twin is cut off in this run)")
        return None


_installed: _Blocker | None = None


def install() -> _Blocker:
    """Idempotent. Also drops twin modules already imported, so the cut is real even after an early import."""
    global _installed
    if _installed is None:
        for name in [n for n in sys.modules if n == BLOCKED_PREFIX or n.startswith(BLOCKED_PREFIX + ".")]:
            del sys.modules[name]
        _installed = _Blocker()
        sys.meta_path.insert(0, _installed)
    return _installed


def remove() -> None:
    global _installed
    if _installed is not None:
        sys.meta_path.remove(_installed)
        _installed = None
