"""Proof that the Python memory twin can be cut off, and that the app and the TypeScript path work without it.

* ``test_app_imports_without_the_twin`` (always runs): a fresh interpreter installs the blocker, imports the whole
  FastAPI app and checks that no ``harness.agent_memory`` module was loaded and that importing one is refused.
* ``test_twin_is_cut_off_in_this_run`` (only under ``MEMORY_TWIN_BLOCKED=1``, the ``memory-ts-only`` CI job): the same
  facts about the pytest process itself, so a green job run cannot be one where the twin quietly loaded.
"""

from __future__ import annotations

import os
import subprocess
import sys
import textwrap
from pathlib import Path

import pytest

ADAPTER = Path(__file__).resolve().parents[1]


def test_app_imports_without_the_twin():
    code = textwrap.dedent(
        """
        import os, sys
        os.environ.update(JWT_SECRET="x" * 40, DATABASE_URL="sqlite+aiosqlite:///:memory:", TESTING="true",
                          MEMORY_BACKEND="ts")
        from tests import memory_twin_blocker
        blocker = memory_twin_blocker.install()
        import main  # the whole app, memory router included
        leaked = sorted(n for n in sys.modules if n.startswith("harness.agent_memory"))
        assert not leaked, leaked
        try:
            import harness.agent_memory
        except ImportError:
            pass
        else:
            raise SystemExit("the twin imported")
        import importlib
        try:
            importlib.import_module("harness.agent_memory.store_sql")
        except ImportError:
            pass
        else:
            raise SystemExit("the twin imported through importlib")
        import memory_api
        assert memory_api.memory_backend() == "ts"
        print("ok", blocker.refused)
        """
    )
    env = {k: v for k, v in os.environ.items() if not k.startswith("MEMORY_")}
    out = subprocess.run(
        [sys.executable, "-c", code],
        cwd=ADAPTER,
        env={**env, "PYTHONPATH": str(ADAPTER)},
        capture_output=True,
        text=True,
    )
    assert out.returncode == 0 and out.stdout.startswith("ok"), out.stdout + out.stderr


@pytest.mark.skipif(os.environ.get("MEMORY_TWIN_BLOCKED") != "1", reason="only in the memory-ts-only job")
def test_twin_is_cut_off_in_this_run():
    assert os.environ.get("MEMORY_BACKEND") == "ts"
    assert not [n for n in sys.modules if n.startswith("harness.agent_memory")]
    with pytest.raises(ImportError):
        import harness.agent_memory  # noqa: F401
    with pytest.raises(ImportError):
        from harness.agent_memory.service import AgentMemoryService  # noqa: F401
