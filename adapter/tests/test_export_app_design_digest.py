"""The meeting-digest design, exported to each framework by packages/app-exporter, run with its behaviour cases.

The design is packages/app-generator/test/fixtures/meeting-digest (its cases are in the test kit's format). The answer
entry has a nested list (`items`, at most 20, each with `what`, `owner` and an optional `due` of at most 40
characters) and a summary of at most 200 characters; the `digest` action writes a report file with
`parts.report_file`. Each case is driven through the exported code: the action's flow runs in the real framework
(LangGraph, CrewAI, Microsoft Agent Framework with their code steps in the real node service; Mastra with the steps
imported, no service), and the model is scripted from the case. What the model was asked, the answers kept, what
became of each note and the files (the report file included) must be what the case expects, compared by the test
kit's own `checkCase`.

Runs the shared parts parts.documents, parts.judge_batch and parts.report_file in all four frameworks
(spec/support.json part_cases cites this file; the level is `partial`, never `supported`).

Also checks what only the real frameworks can show: an answer with a note too long, or a list with too many elements,
loses only its own entry (the compiled reader drops it), and an answer with a nested list reaches the record whole.

Reports which (part, framework) pairs passed which named case at the end of the run. Needs the built packages and the
frameworks, so it is skipped unless EXPORT_BASELINE=1, and for a framework that is not installed.
"""

from __future__ import annotations

import functools
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

from tests.exports.baseline import _environment
from tests.exports.case_model import case_model

pytestmark = pytest.mark.skipif(os.environ.get("EXPORT_BASELINE") != "1", reason="needs the frameworks and builds")

ROOT = Path(__file__).resolve().parents[2]
EXPORTS = Path(__file__).resolve().parent / "exports"
EXPORTER = ROOT / "packages" / "app-exporter" / "dist" / "cli.js"
SERVICE = ROOT / "packages" / "node-service" / "dist" / "service.mjs"
FIXTURE = ROOT / "packages" / "app-generator" / "test" / "fixtures" / "meeting-digest"
MASTRA_MODULES = ROOT / "mastra-runner" / "node_modules"
BUILT = [
    ROOT / "packages" / "runtime" / "dist" / "testkit.js",
    ROOT / "packages" / "nodes" / "dist" / "index.js",
    ROOT / "packages" / "app-node" / "dist" / "index.js",
    ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs",
    EXPORTER,
]
# the framework's Python package, to know whether it is installed (Mastra has none: it needs the runner)
FRAMEWORKS = {
    "langgraph": "langgraph",
    "crewai": "crewai",
    "microsoft_agent_framework": "semantic_kernel",
    "mastra": "",
}

DESIGN = json.loads((FIXTURE / "meeting-digest.app.json").read_text())
CASES = {c["name"]: c for c in (json.loads(f.read_text()) for f in sorted((FIXTURE / "cases").glob("*.json")))}
PREFIX = DESIGN["identity"]["envPrefix"]

PASSED: dict[tuple[str, str], set[str]] = {}


@functools.cache
def _probe() -> str:
    """Why the built exporter cannot start (a package it imports is out of date), or ''."""
    done = subprocess.run(["node", str(EXPORTER), "--version"], capture_output=True, text=True)
    return "" if done.returncode == 0 else (done.stderr.strip().splitlines() or ["?"])[-1] + " " + done.stderr[:200]


def _skip_unless_ready(runtime: str) -> None:
    if runtime == "mastra":
        if not (MASTRA_MODULES / "@mastra" / "core").is_dir():
            pytest.skip("mastra-runner/node_modules is not installed")
    elif importlib.util.find_spec(FRAMEWORKS[runtime]) is None:
        pytest.skip(f"{FRAMEWORKS[runtime]} is not installed")
    missing = [str(p.relative_to(ROOT)) for p in BUILT if not p.exists()]
    if runtime != "mastra" and not SERVICE.exists():
        missing.append(str(SERVICE.relative_to(ROOT)))
    if missing:
        pytest.skip(f"not built: {', '.join(missing)}")
    probe = _probe()
    if probe:
        pytest.skip(f"the exporter does not start (stale or partial build): {probe}")


@pytest.fixture(scope="module", autouse=True)
def report(request):
    yield
    reporter = request.config.pluginmanager.get_plugin("terminalreporter")
    lines = [f"PASSED part={part} framework={rt} cases={sorted(cases)}" for (part, rt), cases in sorted(PASSED.items())]
    for line in lines:
        if reporter:
            reporter.write_line(line)
        else:
            print(line)


@pytest.fixture(scope="module")
def exports() -> dict:
    return {}


def _export(exports: dict, tmp_path_factory, runtime: str) -> Path:
    if runtime not in exports:
        folder = tmp_path_factory.mktemp(f"export-digest-{runtime}")
        design = folder / "meeting-digest.app.json"
        design.write_text(json.dumps(DESIGN))
        out = folder / "out"
        done = subprocess.run(
            ["node", str(EXPORTER), str(design), "--runtime", runtime, "--out", str(out), "--bundle"],
            capture_output=True,
            text=True,
            cwd=ROOT,
        )
        assert done.returncode == 0, done.stderr[-1500:] + done.stdout[-500:]
        if runtime == "mastra":
            (out / "node_modules").symlink_to(MASTRA_MODULES)
            (out / "run.mjs").write_text((EXPORTS / "run_mastra_import.mjs").read_text())
        exports[runtime] = out
    return exports[runtime]


def _nodes(value: object) -> set[str]:
    """The registered nodes a flow calls, wherever in it they are."""
    found: set[str] = set()
    if isinstance(value, dict):
        if isinstance(value.get("node_id"), str):
            found.add(value["node_id"])
        for item in value.values():
            found |= _nodes(item)
    elif isinstance(value, list):
        for item in value:
            found |= _nodes(item)
    return found


def _run_action(out: Path, runtime: str, action: str, inputs: object, env: dict) -> dict:
    """Runs one exported flow in its framework. Gives the runner's answer."""
    if runtime == "mastra":
        command = ["node", str(out / "run.mjs"), str(out / "mastra" / f"{action}.mjs"), json.dumps(inputs or {})]
        cwd, app_env = out, env
    else:
        app_env = env | {"PYTHONPATH": str(out / "service" / "python")}
        command = [
            "node",
            str(out / "service" / "service.mjs"),
            "run",
            "--registry",
            str(out / "host" / "host.mjs"),
            "--data",
            env["NODE_SERVICE_DATA"],
            "--",
            sys.executable,
            str(EXPORTS / "run_app_export.py"),
            runtime,
            str(out / "flows" / f"{action}.flow.json"),
            "--code",
            str(out / runtime / f"{action}.py"),
            json.dumps(inputs or {}),
        ]
        cwd = out
    proc = subprocess.run(
        command, capture_output=True, text=True, env=app_env, cwd=cwd, timeout=240, stdin=subprocess.DEVNULL
    )
    lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, proc.stderr[-1500:]
    return json.loads(lines[-1][7:])


def _state(result: dict) -> dict:
    assert result["status"] == "done", result
    output = json.loads(result["output"])
    return output.get("state", output)


def _outcomes(state: dict) -> dict:
    """What became of each note, from where the extract action's flow put each result (test kit: outcomesOf)."""
    out: dict[str, str] = {}
    for item in state.get("written", []):
        out[item["id"]] = "written"
    for item in state.get("alreadyDone", []):
        out[item] = "alreadyDone"
    for item in state.get("leftOut", []):
        out[item["path"]] = f"skipped:{item['reason']}"
    for key in ("unanswered", "failed", "notAsked"):
        for item in state.get(key, []):
            out[item] = key
    return out


def _folder(root: Path) -> dict[str, str]:
    files = [p for p in sorted(root.rglob("*")) if p.is_file()]
    return {str(p.relative_to(root)).replace(os.sep, "/"): p.read_text() for p in files}


def _records(data: Path) -> dict:
    found: dict = {}
    prefix = "answers:"
    for path in sorted((data / "data").glob("*.json")) if (data / "data").exists() else []:
        entry = json.loads(path.read_text())
        if isinstance(entry, dict) and str(entry.get("key", "")).startswith(prefix):
            found[entry["key"][len(prefix) :]] = (entry.get("value") or {}).get("record")
    return found


def _drive(out: Path, runtime: str, case: dict, tmp_path: Path) -> tuple[dict, set[str]]:
    """Runs the case's steps through the exported code: what the kit observes, and the registered nodes used."""
    root, data, service_data = tmp_path / "folder", tmp_path / "data", tmp_path / "service"
    root.mkdir()
    for file, content in (case.get("files") or {}).items():
        (root / file).parent.mkdir(parents=True, exist_ok=True)
        (root / file).write_text(content)
    used: set[str] = set()
    outcomes: list[dict] = []
    with case_model(case.get("model", [])) as (base_url, rules):
        env = _environment(str(tmp_path), base_url) | {
            PREFIX + "_FOLDER": str(root),
            PREFIX + "_DATA_DIR": str(data),
            "NODE_SERVICE_DATA": str(service_data),
        }
        for step in case["steps"]:
            if "run" in step:
                action = step["run"].replace("-", "_")
                state = _state(_run_action(out, runtime, action, step.get("input"), env))
                used |= _nodes(json.loads((out / "flows" / f"{action}.flow.json").read_text()))
                outcomes.append(_outcomes(state) if action == "extract" else {})
            elif "decide" in step:
                raise AssertionError("this design has no decision")
            else:
                for file, content in (step.get("write") or {}).items():
                    (root / file).parent.mkdir(parents=True, exist_ok=True)
                    (root / file).write_text(content)
                for file in step.get("remove") or []:
                    (root / file).unlink()
    observed = {
        "calls": rules.calls,
        "records": _records(data),
        "outcomes": outcomes,
        "files": _folder(root),
        "unmatched": rules.unmatched,
    }
    return observed, used


def _differences(c: dict, observed: dict, tmp_path: Path) -> list[str]:
    (tmp_path / "case.json").write_text(json.dumps(c))
    (tmp_path / "observed.json").write_text(json.dumps(observed))
    checked = subprocess.run(
        ["node", str(EXPORTS / "check_case.mjs"), str(tmp_path / "case.json"), str(tmp_path / "observed.json")],
        capture_output=True,
        text=True,
        cwd=ROOT,
    )
    lines = [line for line in checked.stdout.splitlines() if line.startswith("DIFFERENCES ")]
    assert lines, checked.stderr[-1500:]
    return json.loads(lines[-1][len("DIFFERENCES ") :])


@pytest.mark.parametrize("runtime", list(FRAMEWORKS))
@pytest.mark.parametrize("case", list(CASES))
def test_the_export_passes_the_case(runtime, case, exports, tmp_path_factory, tmp_path) -> None:
    _skip_unless_ready(runtime)
    out = _export(exports, tmp_path_factory, runtime)
    c = json.loads(json.dumps(CASES[case]))
    observed, used = _drive(out, runtime, c, tmp_path)
    assert observed["unmatched"] == []
    differences = _differences(c, observed, tmp_path)
    assert differences == [], "\n".join(differences)
    # the part is the node's id as the design names it: the registered nodes the case's flows called
    for part in used:
        PASSED.setdefault((part, runtime), set()).add(case)


def _answer(notes: list[dict]) -> dict:
    return {"when": {"system": "You list the action items"}, "reply": {"json": {"notes": notes}}}


@pytest.mark.parametrize("runtime", list(FRAMEWORKS))
def test_an_entry_over_a_limit_loses_only_itself(runtime, exports, tmp_path_factory, tmp_path) -> None:
    """A summary over 200 characters, a `due` over 40 or a list over 20 elements drops only its own note."""
    _skip_unless_ready(runtime)
    out = _export(exports, tmp_path_factory, runtime)
    ok = {"noteId": "ok.md", "summary": "fine", "items": [{"what": "a", "owner": "Ann", "due": "x" * 40}]}
    long_summary = {"noteId": "summary.md", "summary": "s" * 201, "items": []}
    long_due = {"noteId": "due.md", "summary": "s", "items": [{"what": "a", "owner": "Ann", "due": "x" * 41}]}
    many = {"noteId": "many.md", "summary": "s", "items": [{"what": "a", "owner": "Ann"}] * 21}
    case = {
        "case_version": "0.1",
        "name": "limits",
        "files": {name: "text" for name in ("ok.md", "summary.md", "due.md", "many.md")},
        "model": [_answer([ok, long_summary, long_due, many])],
        "steps": [{"run": "extract"}, {"run": "digest"}],
        "expect": {
            "outcomes": [
                {"ok.md": "written", "summary.md": "unanswered", "due.md": "unanswered", "many.md": "unanswered"},
                {},
            ],
            "records": {
                "ok.md": {
                    "noteId": "ok.md",
                    "summary": "fine",
                    "items": [{"what": "a", "owner": "Ann", "due": "x" * 40}],
                }
            },
        },
    }
    observed, _ = _drive(out, runtime, case, tmp_path)
    assert observed["unmatched"] == []
    differences = _differences(case, observed, tmp_path)
    assert differences == [], "\n".join(differences)
    assert "\n## Ann\n" in observed["files"]["digest.md"]
