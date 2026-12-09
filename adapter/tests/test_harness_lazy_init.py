"""harness/__init__.py resolves its public names lazily (PEP 562) without changing what consumers see."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

ADAPTER_DIR = str(Path(__file__).resolve().parents[1])


def _run(code: str) -> str:
    out = subprocess.run(
        [sys.executable, "-c", code],
        capture_output=True,
        text=True,
        check=True,
        cwd=ADAPTER_DIR,
        env={"PYTHONPATH": ADAPTER_DIR, "PATH": ""},
    )
    return out.stdout.strip()


def test_importing_one_module_does_not_import_the_others() -> None:
    loaded = json.loads(
        _run(
            "import sys, json\n"
            "import harness.control_state\n"
            "print(json.dumps(sorted(m for m in sys.modules if m.startswith('harness.'))))"
        )
    )
    assert "harness.control_state" in loaded
    for other in ("harness.supervisor", "harness.loop", "harness.verification", "harness.recovery", "harness.reviewer"):
        assert other not in loaded, f"{other} was imported by importing harness.control_state"


def test_bare_package_import_loads_no_submodules() -> None:
    loaded = json.loads(
        _run(
            "import sys, json\nimport harness\nprint(json.dumps([m for m in sys.modules if m.startswith('harness.')]))"
        )
    )
    assert loaded == []


def test_every_name_in_all_resolves() -> None:
    import harness

    assert len(harness.__all__) == len(set(harness.__all__))
    for name in harness.__all__:
        assert getattr(harness, name) is not None, name
        assert name in dir(harness)


def test_every_lazy_export_matches_its_submodule() -> None:
    import importlib

    import harness

    for name, module in harness._LAZY_EXPORTS.items():
        assert getattr(harness, name) is getattr(importlib.import_module(f"harness.{module}"), name)
    assert set(harness.__all__) <= set(harness._LAZY_EXPORTS)


def test_from_import_and_submodule_attribute_access_still_work() -> None:
    import harness
    from harness import ControlState, resolve_control_state  # noqa: F401
    from harness.control_state import ControlState as direct

    assert ControlState is direct
    assert harness.supervisor.__name__ == "harness.supervisor"
    assert harness.world_model.WorldModel is harness.WorldModel


def test_ask_question_name_is_the_function_even_after_the_submodule_is_imported() -> None:
    out = _run(
        "import harness.ask_question as m\n"
        "from harness import ask_question\n"
        "import harness\n"
        "print(callable(ask_question), harness.ask_question is ask_question, m is ask_question)"
    )
    assert out == "True True True"


def test_unknown_name_raises_attribute_error() -> None:
    import pytest

    import harness

    with pytest.raises(AttributeError):
        harness.no_such_name  # noqa: B018
    with pytest.raises(ImportError):
        from harness import no_such_name  # noqa: F401
