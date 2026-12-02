"""An app design, exported to each Python framework by packages/app-exporter, run with its behaviour cases.

Each case of the design (the test kit's format) is driven through the exported code: the action's flow runs in the
real framework, its code steps run in the real node service (the bundled host of the export), and the model is
scripted from the case. What the model was asked, the records, what became of each item and the files must be what
the case expects, which the same case already gets from the export's lowered flows run in-process
(packages/app-exporter/test/cases.test.ts, notes.test.ts).

Designs: the guide's note-check (docs/app-from-parts/README.md section 3) and the generator's notes example. Both
ask the model at temperature 0.2, which an export cannot carry (the compilers ask at 0), so they are exported with 0
and no call may ask for more.

Runs the shared parts parts.documents and parts.judge_batch in LangGraph, CrewAI and Microsoft Agent Framework
(spec/support.json part_cases cites this file;
the level is `partial`, never `supported`: temperature is fixed at 0 and CrewAI sends no token limit).

Reports which (part, framework) pairs passed which named case at the end of the run. Nothing here marks a part as
supported. Needs the built packages and the frameworks, so it is skipped unless EXPORT_BASELINE=1, and for a
framework that is not installed.
"""

from __future__ import annotations

import functools
import importlib.util
import json
import os
import re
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
GUIDE = ROOT / "docs" / "app-from-parts" / "README.md"
NOTES = ROOT / "packages" / "app-generator" / "examples" / "notes"
BUILT = [
    ROOT / "packages" / "runtime" / "dist" / "testkit.js",
    ROOT / "packages" / "nodes" / "dist" / "index.js",
    ROOT / "packages" / "app-node" / "dist" / "index.js",
    ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs",
    SERVICE,
    EXPORTER,
]
# the framework's Python package, to know whether it is installed
FRAMEWORKS = {"langgraph": "langgraph", "crewai": "crewai", "microsoft_agent_framework": "semantic_kernel"}

# The CrewAI compiler's model object takes neither temperature nor max tokens, so a limit in the design never
# reaches the model.
# Its cases are checked without maxTokens, and test_the_export_sends_the_token_limit records the gap.
NO_MAX_TOKENS = {"crewai"}

PASSED: dict[tuple[str, str], set[str]] = {}


def _guide() -> tuple[dict, dict]:
    """The design and the case written out in the guide's section 3."""
    section = GUIDE.read_text().split("## 3. A first design, end to end")[1].split("\n## ")[0]
    blocks = re.findall(r"```json\n(.*?)\n```", section, re.DOTALL)
    return json.loads(blocks[0]), json.loads(blocks[1])


def _notes() -> tuple[dict, list[dict]]:
    design = json.loads((NOTES / "design" / "note-check.app.json").read_text())
    return design, [json.loads(f.read_text()) for f in sorted((NOTES / "cases").glob("*.json"))]


def _designs() -> dict[str, tuple[dict, list[dict]]]:
    guide, guide_case = _guide()
    notes, notes_cases = _notes()
    return {"guide": (guide, [guide_case]), "notes": (notes, notes_cases)}


DESIGNS = _designs()
CASES = [(name, case["name"]) for name, (_, cases) in DESIGNS.items() for case in cases]


def _prepared(name: str) -> dict:
    design = json.loads(json.dumps(DESIGNS[name][0]))
    for judgement in design["judgements"].values():
        judgement["temperature"] = 0
    return design


def _case(design: str, case: str) -> dict:
    return next(c for c in DESIGNS[design][1] if c["name"] == case)


@functools.cache
def _probe() -> str:
    """Why the built exporter cannot start (a package it imports is out of date), or ''."""
    done = subprocess.run(["node", str(EXPORTER), "--version"], capture_output=True, text=True)
    return "" if done.returncode == 0 else (done.stderr.strip().splitlines() or ["?"])[-1] + " " + done.stderr[:200]


def _skip_unless_ready(runtime: str) -> None:
    if importlib.util.find_spec(FRAMEWORKS[runtime]) is None:
        pytest.skip(f"{FRAMEWORKS[runtime]} is not installed")
    missing = [str(p.relative_to(ROOT)) for p in BUILT if not p.exists()]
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
def exports(tmp_path_factory) -> dict:
    """(design, runtime) to the export folder, written by the exporter's command line with the host bundled."""
    return {}


def _export(exports: dict, tmp_path_factory, name: str, runtime: str) -> Path:
    if (name, runtime) not in exports:
        folder = tmp_path_factory.mktemp(f"export-{name}-{runtime}")
        design = folder / f"{name}.app.json"
        design.write_text(json.dumps(_prepared(name)))
        out = folder / "out"
        done = subprocess.run(
            ["node", str(EXPORTER), str(design), "--runtime", runtime, "--out", str(out), "--bundle"],
            capture_output=True,
            text=True,
        )
        assert done.returncode == 0, done.stderr[-1500:] + done.stdout[-500:]
        exports[(name, runtime)] = out
    return exports[(name, runtime)]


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
    flow = out / "flows" / f"{action}.flow.json"
    code = out / runtime / f"{action}.py"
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
        str(flow),
        "--code",
        str(code),
        json.dumps(inputs or {}),
    ]
    proc = subprocess.run(
        command, capture_output=True, text=True, env=app_env, cwd=out, timeout=240, stdin=subprocess.DEVNULL
    )
    lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, proc.stderr[-1500:]
    return json.loads(lines[-1][7:])


def _state(result: dict) -> dict:
    assert result["status"] == "done", result
    output = json.loads(result["output"])
    return output.get("state", output)


def _outcomes(state: dict) -> dict:
    """What became of each item, from where the check action's flow put each result (test kit: outcomesOf)."""
    out: dict[str, str] = {}
    for item in state.get("kept", []):
        out[item["id"]] = "written"
    for item in state.get("unchanged", []):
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


def _records(data: Path, judgement: dict) -> dict:
    found: dict = {}
    for path in sorted((data / "data").glob("*.json")) if (data / "data").exists() else []:
        entry = json.loads(path.read_text())
        prefix = f"{judgement['records']}:"
        if isinstance(entry, dict) and str(entry.get("key", "")).startswith(prefix):
            found[entry["key"][len(prefix) :]] = (entry.get("value") or {}).get("record")
    return found


def _drive(out: Path, runtime: str, design: dict, case: dict, tmp_path: Path) -> tuple[dict, set[str]]:
    """Runs the case's steps through the exported code: what the kit observes, and the registered nodes used."""
    root, data, service_data = tmp_path / "folder", tmp_path / "data", tmp_path / "service"
    root.mkdir()
    for file, content in (case.get("files") or {}).items():
        (root / file).parent.mkdir(parents=True, exist_ok=True)
        (root / file).write_text(content)
    judgement = next(iter(design["judgements"].values()))
    used: set[str] = set()
    outcomes: list[dict] = []
    with case_model(case.get("model", [])) as (base_url, rules):
        env = _environment(str(tmp_path), base_url) | {
            design["identity"]["envPrefix"] + "_FOLDER": str(root),
            design["identity"]["envPrefix"] + "_DATA_DIR": str(data),
            "NODE_SERVICE_DATA": str(service_data),
        }
        for step in case["steps"]:
            if "run" in step:
                action = step["run"].replace("-", "_")
                state = _state(_run_action(out, runtime, action, step.get("input"), env))
                flow = json.loads((out / "flows" / f"{action}.flow.json").read_text())
                used |= _nodes(flow)
                outcomes.append(_outcomes(state) if action == "check" else {})
            elif "decide" in step:
                raise AssertionError("these designs have no decision")
            else:
                for file, content in (step.get("write") or {}).items():
                    (root / file).parent.mkdir(parents=True, exist_ok=True)
                    (root / file).write_text(content)
                for file in step.get("remove") or []:
                    (root / file).unlink()
    observed = {
        "calls": rules.calls,
        "records": _records(data, judgement),
        "outcomes": outcomes,
        "files": _folder(root),
        "unmatched": rules.unmatched,
    }
    return observed, used


@pytest.mark.parametrize("runtime", list(FRAMEWORKS))
@pytest.mark.parametrize(("design", "case"), CASES)
def test_the_export_passes_the_case(runtime, design, case, exports, tmp_path_factory, tmp_path) -> None:
    _skip_unless_ready(runtime)
    out = _export(exports, tmp_path_factory, design, runtime)
    spec = _prepared(design)
    c = json.loads(json.dumps(_case(design, case)))
    # the export asks at 0, the case at the app's own temperature: no call may ask for more; the case omits it
    for call in c["expect"].get("calls", []):
        call.pop("temperature", None)
        if runtime in NO_MAX_TOKENS:
            call.pop("maxTokens", None)
    observed, used = _drive(out, runtime, spec, c, tmp_path)
    assert observed["unmatched"] == []
    # (langchain-openai leaves the temperature out of requests for gpt-5 models, so it is 0 or not sent)
    assert all(call.get("temperature", 0) == 0 for call in observed["calls"]), observed["calls"]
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
    differences = json.loads(lines[-1][len("DIFFERENCES ") :])
    assert differences == [], "\n".join(differences)
    # the part is the node's id as the design names it: the registered nodes the case's flows called
    for part in used:
        PASSED.setdefault((part, runtime), set()).add(f"{design}/{case}")


@pytest.mark.parametrize("runtime", list(FRAMEWORKS))
def test_the_export_sends_the_token_limit(runtime, exports, tmp_path_factory, tmp_path) -> None:
    _skip_unless_ready(runtime)
    if runtime in NO_MAX_TOKENS:
        pytest.xfail(f"the {runtime} export does not send the judgement's max tokens (compiler: _make_llm)")
    out = _export(exports, tmp_path_factory, "guide", runtime)
    observed, _ = _drive(out, runtime, _prepared("guide"), _case("guide", "keeps and drops"), tmp_path)
    assert [call.get("maxTokens") for call in observed["calls"]] == [1024]
