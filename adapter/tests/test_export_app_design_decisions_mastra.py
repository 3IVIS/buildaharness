"""The document app's decision cases through the Mastra export: the apply step suspends the workflow, the host decides.

The design is packages/doc-triage-reference/design/doc-triage.app.json and the cases are its cases 10 to 14 (the test
kit's format), the same as in test_export_app_design_decisions.py. An action with a decision is exported as two
workflows: `plan_<action>` stages the plan, `apply_<action>` takes the pending id and the fingerprint. Their code
steps are imported from host/mastra-steps.mjs (no node service) and run in the real Mastra (mastra-runner's
@mastra/core); the model is scripted from the case. Approval is the host's: the apply step suspends the workflow with
what is to be approved, and the host (tests/exports/run_mastra_decide.mjs, driven by this test) resumes it with
{approved: true} or {approved: false}. A step that was not approved does not run. What the case expects is compared by
the test kit's own `checkCase`.

parts.file_move was `missing` for mastra in spec/support.json until these cases passed, so the export is written by
tests/exports/export_mastra_with_move.mjs, which claims the part `partial` for mastra (the exporter's `catalogue`
option). The command line has no such switch.

Reports which (part, framework) pairs passed which named case at the end of the run (spec/support.json part_cases
cites this file). Needs the built packages and mastra-runner/node_modules, so it is skipped unless EXPORT_BASELINE=1.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

from tests.exports.baseline import _environment
from tests.exports.case_model import case_model

pytestmark = pytest.mark.skipif(os.environ.get("EXPORT_BASELINE") != "1", reason="needs the frameworks and builds")

ROOT = Path(__file__).resolve().parents[2]
EXPORTS = Path(__file__).resolve().parent / "exports"
REFERENCE = ROOT / "packages" / "doc-triage-reference"
DESIGN = REFERENCE / "design" / "doc-triage.app.json"
EXPORT_SCRIPT = EXPORTS / "export_mastra_with_move.mjs"
MASTRA_MODULES = ROOT / "mastra-runner" / "node_modules"
BUILT = [
    ROOT / "packages" / "runtime" / "dist" / "testkit.js",
    ROOT / "packages" / "nodes" / "dist" / "index.js",
    ROOT / "packages" / "app-node" / "dist" / "index.js",
    ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs",
    ROOT / "packages" / "app-exporter" / "dist" / "index.js",
    MASTRA_MODULES / "@mastra" / "core" / "package.json",
    ROOT / "node_modules" / ".bin" / "esbuild",
]
CASE_NAMES = (
    "move approved",
    "move declined",
    "move after the file changed is refused",
    "undo",
    "undo leaves an edited file alone",
)
CASES = {c["name"]: c for c in (json.loads(f.read_text()) for f in sorted((REFERENCE / "cases").glob("*.json")))}

PASSED: dict[tuple[str, str], set[str]] = {}
RUNTIME = "mastra"


def _prepared() -> dict:
    design = json.loads(DESIGN.read_text())
    for judgement in design["judgements"].values():
        judgement["temperature"] = 0  # an export asks the model at temperature 0
    return design


def _skip_unless_ready() -> None:
    missing = [str(p.relative_to(ROOT)) for p in BUILT if not p.exists()]
    if missing:
        pytest.skip(f"not built: {', '.join(missing)}")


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
    return {}


def _export(exports: dict, tmp_path_factory) -> Path:
    if RUNTIME not in exports:
        folder = tmp_path_factory.mktemp("export-decisions-mastra")
        design = folder / "doc-triage.app.json"
        design.write_text(json.dumps(_prepared()))
        out = folder / "out"
        done = subprocess.run(
            ["node", str(EXPORT_SCRIPT), str(design), str(out)], capture_output=True, text=True, timeout=120
        )
        assert done.returncode == 0 and "EXPORTED" in done.stdout, done.stderr[-1500:] + done.stdout[-500:]
        (out / "node_modules").symlink_to(MASTRA_MODULES)
        (out / "run.mjs").write_text((EXPORTS / "run_mastra_decide.mjs").read_text())
        exports[RUNTIME] = out
    return exports[RUNTIME]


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


class Drive:
    """One case, driven through the exported workflows. The host of the apply workflow is the runner script."""

    def __init__(self, out: Path, env: dict) -> None:
        self.out, self.env = out, env
        self.used: set[str] = set()
        self.pending: dict | None = None

    def flow(self, name: str, inputs: object, decision: str | None = None) -> dict:
        """Runs one exported workflow in Mastra. Gives the runner's answer."""
        command = [
            "node",
            str(self.out / "run.mjs"),
            str(self.out / "mastra" / f"{name}.mjs"),
            json.dumps(inputs or {}),
        ]
        if decision:
            command.append(decision)
        proc = subprocess.run(
            command, capture_output=True, text=True, env=self.env, cwd=self.out, timeout=240, stdin=subprocess.DEVNULL
        )
        lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
        assert lines, proc.stderr[-1500:]
        self.used |= _nodes(json.loads((self.out / "flows" / f"{name}.flow.json").read_text()))
        return json.loads(lines[-1][7:])

    def state(self, name: str, inputs: object) -> dict:
        result = self.flow(name, inputs)
        assert result["status"] == "done", result
        assert result.get("suspended") is None, result  # only the apply workflow asks for approval
        return json.loads(result["output"])

    def run(self, action: str, inputs: object) -> dict:
        base = action.replace("-", "_")
        if (self.out / "flows" / f"{base}.flow.json").exists():
            state = self.state(base, inputs)
            return _outcomes(state) if action == "review" else {}
        state = self.state(f"plan_{base}", inputs)
        self.pending = (
            {"apply": f"apply_{base}", "pendingId": state["plan_pending_id"], "fingerprint": state["plan_fingerprint"]}
            if state.get("plan_staged")
            else None
        )
        return {}

    def decide(self, choice: str) -> dict:
        assert self.pending, "nothing is waiting for a decision"
        pending, self.pending = self.pending, None
        inputs = {"pendingId": pending["pendingId"], "fingerprint": pending["fingerprint"]}
        # with no decision the apply workflow stays suspended: the step asked for approval and changed nothing
        asked = self.flow(pending["apply"], inputs)
        assert asked["status"] == "suspended", asked
        approval = asked["suspended"]["payload"]["approval"]
        assert approval["step"] == "apply" and approval["input"] == inputs, asked
        result = self.flow(pending["apply"], inputs, "approve" if choice == "approve" else "deny")
        assert result["suspended"]["payload"]["approval"] == approval, result
        if choice != "approve":
            # a denied step does not run
            assert result["status"] == "error" and "was not approved" in result["error"], result
            return {"move": "declined"}
        assert result["status"] == "done", result
        s = json.loads(result["output"])
        if s["status"] == "refused":
            return {"move": "refused:changed" if s.get("reason") == "changed" else "refused"}
        assert s["status"] == "applied", s
        r = s["result"]
        out = {x: "moved" for x in r.get("moved", [])} | {x: "restored" for x in r.get("restored", [])}
        for f in [*r.get("failed", []), *r.get("conflicts", [])]:
            out[f["id"]] = f["reason"]
        return out


def _outcomes(state: dict) -> dict:
    """What became of each item in the state the review action left (the test kit's outcomesOf)."""
    out: dict[str, str] = {}
    for item in state.get("written", []):
        out[item["id"]] = "written"
    for item in state.get("alreadyDone", []):
        out[item] = "alreadyDone"
    for item in state.get("notJudged", []):
        out[item["id"]] = f"skipped:{item['reason']}"
    for item in state.get("skippedPaths", []):
        out[item["path"]] = f"skipped:{item['reason']}"
    for key in ("unanswered", "failed", "notAsked"):
        for item in state.get(key, []):
            out[item] = key
    return out


def _folder(root: Path) -> dict[str, str]:
    files = [p for p in sorted(root.rglob("*")) if p.is_file()]
    return {str(p.relative_to(root)).replace(os.sep, "/"): p.read_text() for p in files}


def _records(data: Path, prefixes: list[str]) -> dict:
    found: dict = {}
    for path in sorted((data / "data").glob("*.json")) if (data / "data").exists() else []:
        entry = json.loads(path.read_text())
        key = str(entry.get("key", "")) if isinstance(entry, dict) else ""
        for prefix in prefixes:
            if key.startswith(prefix):
                found[key[len(prefix) :]] = (entry.get("value") or {}).get("record")
    return found


@pytest.mark.parametrize("case", CASE_NAMES)
def test_the_mastra_export_passes_the_decision_case(case, exports, tmp_path_factory, tmp_path) -> None:
    _skip_unless_ready()
    out = _export(exports, tmp_path_factory)
    design = _prepared()
    c = json.loads(json.dumps(CASES[case]))
    # the export asks at 0, the case at the app's own temperature: no call may ask for more; the case omits it
    for call in c["expect"].get("calls", []):
        call.pop("temperature", None)
    root, data = tmp_path / "folder", tmp_path / "data"
    root.mkdir()
    for file, content in (c.get("files") or {}).items():
        (root / file).parent.mkdir(parents=True, exist_ok=True)
        (root / file).write_text(content)
    outcomes: list[dict] = []
    with case_model(c.get("model", [])) as (base_url, rules):
        prefix = design["identity"]["envPrefix"]
        env = _environment(str(tmp_path), base_url) | {
            prefix + "_FOLDER": str(root),
            prefix + "_DATA_DIR": str(data),
        }
        drive = Drive(out, env)
        for step in c["steps"]:
            if "run" in step:
                outcomes.append(drive.run(step["run"], step.get("input")))
            elif "decide" in step:
                outcomes.append(drive.decide(step["decide"]))
            else:
                for file, content in (step.get("write") or {}).items():
                    (root / file).parent.mkdir(parents=True, exist_ok=True)
                    (root / file).write_text(content)
                for file in step.get("remove") or []:
                    (root / file).unlink()
    observed = {
        "calls": rules.calls,
        "records": _records(data, [f"{j['records']}:" for j in design["judgements"].values()]),
        "outcomes": outcomes,
        "files": _folder(root),
        "unmatched": rules.unmatched,
    }
    assert observed["unmatched"] == []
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
    for part in drive.used:
        PASSED.setdefault((part, RUNTIME), set()).add(case)
