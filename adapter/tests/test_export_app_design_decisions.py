"""The document app's decision cases (move approved, declined, refused after a change, undo) through the exported flows.

The design is packages/doc-triage-reference/design/doc-triage.app.json and the cases are its cases 10 to 14 (the test
kit's format). An action with a decision is exported as two flows: `plan_<action>` stages the plan, `apply_<action>`
takes the pending id and the fingerprint. Both run in the real framework (LangGraph, CrewAI, Microsoft Agent
Framework), their code steps in the real node service, and the model is scripted from the case. Approval is the node
service's: the apply step fails the first time and records what is waiting, the operator (here: this test, through the
service's command line) approves or denies it, and the flow is run again with the same BUILDAHARNESS_RUN_ID. What the
case expects is compared by the test kit's own `checkCase`, as the same case is in packages/app-
exporter/test/cases.test.ts.

parts.file_move was `missing` in spec/support.json until these cases passed, so the export is written by
tests/exports/export_with_move.mjs, which claims the part `partial` for the framework being exported (the exporter's
`catalogue` option). The command line has no such switch.

Reports which (part, framework) pairs passed which named case at the end of the run (spec/support.json part_cases cites
this file). Needs the built packages and the frameworks, so it is skipped unless EXPORT_BASELINE=1, and for a framework
that is not installed. Mastra is run in test_export_app_design_decisions_mastra.py (its apply step suspends and the
host decides).
"""

from __future__ import annotations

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
REFERENCE = ROOT / "packages" / "doc-triage-reference"
DESIGN = REFERENCE / "design" / "doc-triage.app.json"
EXPORT_SCRIPT = EXPORTS / "export_with_move.mjs"
BUILT = [
    ROOT / "packages" / "runtime" / "dist" / "testkit.js",
    ROOT / "packages" / "nodes" / "dist" / "index.js",
    ROOT / "packages" / "app-node" / "dist" / "index.js",
    ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs",
    ROOT / "packages" / "node-service" / "dist" / "service.mjs",
    ROOT / "packages" / "app-exporter" / "dist" / "index.js",
]
FRAMEWORKS = {"langgraph": "langgraph", "crewai": "crewai", "microsoft_agent_framework": "semantic_kernel"}
# The CrewAI compiler's model object sends no token limit, so its cases are checked without maxTokens.
NO_MAX_TOKENS = {"crewai"}
CASE_NAMES = (
    "move approved",
    "move declined",
    "move after the file changed is refused",
    "undo",
    "undo leaves an edited file alone",
)
CASES = {c["name"]: c for c in (json.loads(f.read_text()) for f in sorted((REFERENCE / "cases").glob("*.json")))}

PASSED: dict[tuple[str, str], set[str]] = {}


def _prepared() -> dict:
    design = json.loads(DESIGN.read_text())
    for judgement in design["judgements"].values():
        judgement["temperature"] = 0  # an export asks the model at temperature 0
    return design


def _skip_unless_ready(runtime: str) -> None:
    if importlib.util.find_spec(FRAMEWORKS[runtime]) is None:
        pytest.skip(f"{FRAMEWORKS[runtime]} is not installed")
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


def _export(exports: dict, tmp_path_factory, runtime: str) -> Path:
    if runtime not in exports:
        folder = tmp_path_factory.mktemp(f"export-decisions-{runtime}")
        design = folder / "doc-triage.app.json"
        design.write_text(json.dumps(_prepared()))
        out = folder / "out"
        done = subprocess.run(
            ["node", str(EXPORT_SCRIPT), str(design), runtime, str(out)], capture_output=True, text=True, timeout=120
        )
        assert done.returncode == 0 and "EXPORTED" in done.stdout, done.stderr[-1500:] + done.stdout[-500:]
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


class Drive:
    """One case, driven through the exported flows."""

    def __init__(self, out: Path, runtime: str, env: dict, root: Path) -> None:
        self.out, self.runtime, self.env, self.root = out, runtime, env, root
        self.service_data = env["NODE_SERVICE_DATA"]
        self.used: set[str] = set()
        self.pending: dict | None = None
        self.decisions = 0

    def _service(self, *args: str) -> subprocess.CompletedProcess:
        return subprocess.run(
            ["node", str(self.out / "service" / "service.mjs"), *args, "--data", self.service_data],
            capture_output=True,
            text=True,
            env=self.env,
            cwd=self.out,
            timeout=60,
        )

    def flow(self, name: str, inputs: object, run_id: str | None = None) -> dict:
        """Runs one exported flow in the real framework, inside the node service. Gives the runner's answer."""
        env = self.env | {"PYTHONPATH": str(self.out / "service" / "python")}
        if run_id:
            env["BUILDAHARNESS_RUN_ID"] = run_id
        command = [
            "node",
            str(self.out / "service" / "service.mjs"),
            "run",
            "--registry",
            str(self.out / "host" / "host.mjs"),
            "--data",
            self.service_data,
            "--",
            sys.executable,
            str(EXPORTS / "run_app_export.py"),
            self.runtime,
            str(self.out / "flows" / f"{name}.flow.json"),
            "--code",
            str(self.out / self.runtime / f"{name}.py"),
            json.dumps(inputs or {}),
        ]
        proc = subprocess.run(
            command, capture_output=True, text=True, env=env, cwd=self.out, timeout=240, stdin=subprocess.DEVNULL
        )
        lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
        assert lines, proc.stderr[-1500:]
        self.used |= _nodes(json.loads((self.out / "flows" / f"{name}.flow.json").read_text()))
        return json.loads(lines[-1][7:])

    def state(self, name: str, inputs: object) -> dict:
        result = self.flow(name, inputs)
        assert result["status"] == "done", result
        output = json.loads(result["output"])
        return output.get("state", output)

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
        self.decisions += 1
        run_id = f"decision-{self.decisions}"
        inputs = {"pendingId": pending["pendingId"], "fingerprint": pending["fingerprint"]}
        # the first run of the apply step records that a person has to approve, and changes nothing
        first = self.flow(pending["apply"], inputs, run_id)
        assert first["status"] == "error" and "needs approval" in first["error"], first
        waiting = [json.loads(line) for line in self._service("approvals").stdout.splitlines() if line.strip()]
        found = [a for a in waiting if a["runId"] == run_id and a["status"] == "pending"]
        assert len(found) == 1, waiting
        done = self._service("approve" if choice == "approve" else "deny", found[0]["id"])
        assert done.returncode == 0, done.stderr
        result = self.flow(pending["apply"], inputs, run_id)
        if choice != "approve":
            assert result["status"] == "error", result  # a denied step does not run
            return {"move": "declined"}
        assert result["status"] == "done", result
        output = json.loads(result["output"])
        s = output.get("state", output)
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


@pytest.mark.parametrize("runtime", list(FRAMEWORKS))
@pytest.mark.parametrize("case", CASE_NAMES)
def test_the_export_passes_the_decision_case(runtime, case, exports, tmp_path_factory, tmp_path) -> None:
    _skip_unless_ready(runtime)
    out = _export(exports, tmp_path_factory, runtime)
    design = _prepared()
    c = json.loads(json.dumps(CASES[case]))
    # the export asks at 0, the case at the app's own temperature: no call may ask for more; the case omits it
    for call in c["expect"].get("calls", []):
        call.pop("temperature", None)
        if runtime in NO_MAX_TOKENS:
            call.pop("maxTokens", None)
    root, data, service_data = tmp_path / "folder", tmp_path / "data", tmp_path / "service"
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
            "NODE_SERVICE_DATA": str(service_data),
        }
        drive = Drive(out, runtime, env, root)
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
        PASSED.setdefault((part, runtime), set()).add(case)
