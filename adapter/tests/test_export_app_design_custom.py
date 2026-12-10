"""A design's custom actions with `fn`, exported to each Python framework by packages/app-exporter and run.

Two hand-written actions (`shout`: a sync function that takes an optional whole number; `count-letters`: an async one)
are functions of an app module. The export copies the module next to the host; the flow runs in the real framework
and its one code step runs the function in the real node service (the bundled host). No model is involved.

Named cases (spec/support.json part_cases cites this file): `custom_action_fn`.

Needs the built packages and the frameworks, so it is skipped unless EXPORT_BASELINE=1, and for a framework that is
not installed.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

from tests.exports.baseline import _environment
from tests.test_export_app_design import EXPORTER, _run_action, _skip_unless_ready

pytestmark = pytest.mark.skipif(os.environ.get("EXPORT_BASELINE") != "1", reason="needs the frameworks and builds")

WORDS = """export function shout(input) {
  return { loud: input.text.toUpperCase() + '!'.repeat(input.times ?? 1) }
}
export async function count(input) {
  return { n: input.text.length }
}
"""

DESIGN = {
    "design_version": "0.1",
    "identity": {"id": "words-app", "name": "Words app", "version": "0.1.0", "envPrefix": "WORDS"},
    "settings": {},
    "actions": {},
    "custom_actions": {
        "shout": {
            "description": "Upper-case a text.",
            "fn": {"module": "words", "export": "shout"},
            "effect": "none",
            "input": {
                "type": "object",
                "properties": {"text": {"type": "string"}, "times": {"type": "integer"}},
                "required": ["text"],
            },
            "output": {"type": "object", "properties": {"loud": {"type": "string"}}, "required": ["loud"]},
        },
        "count-letters": {
            "description": "Count the letters.",
            "fn": {"module": "words", "export": "count"},
            "effect": "read",
            "input": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
            "output": {"type": "object", "properties": {"n": {"type": "number"}}, "required": ["n"]},
        },
    },
    "app_modules": {"words": {"path": "src/app/words.ts", "exports": ["shout", "count"]}},
}

RUNTIMES = ["langgraph", "crewai", "microsoft_agent_framework"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_custom_action_fn(runtime: str, tmp_path: Path) -> None:
    """The case `custom_action_fn`: both actions give what the module's functions compute, through the framework."""
    _skip_unless_ready(runtime)
    project = tmp_path / "project"
    (project / "design").mkdir(parents=True)
    (project / "src" / "app").mkdir(parents=True)
    (project / "design" / "words-app.app.json").write_text(json.dumps(DESIGN))
    (project / "src" / "app" / "words.ts").write_text(WORDS)
    out = tmp_path / "out"
    done = subprocess.run(
        [
            "node",
            str(EXPORTER),
            str(project / "design" / "words-app.app.json"),
            "--runtime",
            runtime,
            "--out",
            str(out),
            "--bundle",
        ],
        capture_output=True,
        text=True,
    )
    assert done.returncode == 0, done.stderr[-1500:] + done.stdout[-500:]
    assert (out / "host" / "modules" / "src" / "app" / "words.ts").read_text() == WORDS

    env = _environment(str(tmp_path), "http://127.0.0.1:9") | {"NODE_SERVICE_DATA": str(tmp_path / "service")}
    result = _run_action(out, runtime, "shout", {"text": "hi", "times": 2}, env)
    assert result["status"] == "done", result
    state = json.loads(result["output"])
    state = state.get("state", state)
    assert state["loud"] == "HI!!"

    result = _run_action(out, runtime, "count_letters", {"text": "abcd"}, env)
    assert result["status"] == "done", result
    state = json.loads(result["output"])
    state = state.get("state", state)
    assert state["n"] == 4


MASTRA_MODULES = EXPORTER.parents[3] / "mastra-runner" / "node_modules"
RUN_MASTRA = Path(__file__).resolve().parent / "exports" / "run_mastra_import.mjs"


@pytest.mark.skipif(
    not (MASTRA_MODULES / "@mastra" / "core").is_dir() or not EXPORTER.is_file(),
    reason="needs mastra-runner/node_modules and the built exporter",
)
def test_custom_action_fn_mastra(tmp_path: Path) -> None:
    """The case `custom_action_fn` in Mastra: the flow imports its steps from the bundled host/mastra-steps.mjs."""
    project = tmp_path / "project"
    (project / "design").mkdir(parents=True)
    (project / "src" / "app").mkdir(parents=True)
    (project / "design" / "words-app.app.json").write_text(json.dumps(DESIGN))
    (project / "src" / "app" / "words.ts").write_text(WORDS)
    out = tmp_path / "out"
    done = subprocess.run(
        [
            "node",
            str(EXPORTER),
            str(project / "design" / "words-app.app.json"),
            "--runtime",
            "mastra",
            "--out",
            str(out),
            "--bundle",
        ],
        capture_output=True,
        text=True,
        env={"PATH": os.environ["PATH"]},
    )
    assert done.returncode == 0, done.stderr[-1500:]
    (out / "node_modules").symlink_to(MASTRA_MODULES)
    (out / "run.mjs").write_text(RUN_MASTRA.read_text())
    env = _environment(str(tmp_path), "http://127.0.0.1:9")
    for flow, given, key, want in [
        ("shout", {"text": "hi", "times": 2}, "loud", "HI!!"),
        ("count_letters", {"text": "abcd"}, "n", 4),
    ]:
        proc = subprocess.run(
            ["node", str(out / "run.mjs"), str(out / "mastra" / f"{flow}.mjs"), json.dumps(given)],
            capture_output=True,
            text=True,
            env=env,
            cwd=tmp_path,
            timeout=180,
            stdin=subprocess.DEVNULL,
        )
        lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
        assert lines, proc.stderr[-1500:]
        result = json.loads(lines[-1][7:])
        assert result["status"] == "done", result
        assert json.loads(result["output"])[key] == want
