"""A registered node run inside each of the four exports, through the real node service.

Needs the four frameworks and the built packages (`npm run build -w packages/node-service`, mastra-runner built), so it
is skipped unless EXPORT_BASELINE=1. CI job: "Exports run in all four frameworks".
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from pathlib import Path

import pytest

from tests.exports.baseline import RUNTIMES, _environment
from tests.exports.scripted_model import scripted_model

pytestmark = pytest.mark.skipif(os.environ.get("EXPORT_BASELINE") != "1", reason="needs the four frameworks")

ROOT = Path(__file__).resolve().parents[2]
EXPORTS = Path(__file__).resolve().parent / "exports"
SERVICE = ROOT / "packages" / "node-service" / "dist" / "service.mjs"
CLIENT = ROOT / "packages" / "node-service" / "python"
REGISTRY = EXPORTS / "nodes" / "registry.mjs"


def flow(node: str) -> dict:
    return {
        "spec_version": "1.0.0",
        "id": "count-flow",
        "name": "count",
        "state_schema": {
            "type": "object",
            "properties": {"name": {"type": "string"}, "total": {"type": "number"}, "message": {"type": "string"}},
        },
        "nodes": [
            {"id": "input", "type": "input"},
            {
                "id": "count",
                "type": "registered_node",
                "node_id": node,
                "node_version": 1,
                "input_map": {"name": "$.state.name"},
                "output_map": {"total": "total", "message": "message"},
            },
            {"id": "output", "type": "output"},
        ],
        "edges": [
            {"type": "direct", "from": "input", "to": "count"},
            {"type": "direct", "from": "count", "to": "output"},
        ],
    }


@pytest.fixture(scope="module")
def model():
    with scripted_model() as endpoint:
        yield endpoint


def run(runtime: str, node: str, tmp_path: Path, base_url: str, *, service: bool = True) -> dict:
    """Runs the exported flow once. With `service`, under `buildaharness-node-service run`, which starts both."""
    manifest = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            f"import {{manifest}} from {json.dumps(REGISTRY.as_uri())}; console.log(JSON.stringify(manifest))",
        ],
        capture_output=True,
        text=True,
        check=True,
        cwd=ROOT,
    ).stdout
    spec = flow(node)
    flow_file = tmp_path / "flow.json"
    flow_file.write_text(json.dumps(spec))
    request = {"spec": spec, "runtime": runtime, "node_manifest": json.loads(manifest)}
    reply = json.loads(
        subprocess.run(
            ["node", str(ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs")],
            input=json.dumps(request),
            capture_output=True,
            text=True,
            check=True,
        ).stdout
    )
    assert reply["ok"], reply
    code_file = tmp_path / ("flow.js" if runtime == "mastra" else "flow_export.py")
    code_file.write_text(reply["code"])

    if runtime == "mastra":
        command = ["node", "--experimental-vm-modules", str(EXPORTS / "run_mastra.mjs"), str(code_file)]
    else:
        command = [sys.executable, str(EXPORTS / "run_export.py"), runtime, str(flow_file), "--code", str(code_file)]
    command.append(json.dumps({"name": "ada"}))
    if service:
        data = tmp_path / "service-data"
        command = ["node", str(SERVICE), "run", "--registry", str(REGISTRY), "--data", str(data), "--", *command]
    env = _environment(str(tmp_path), base_url) | {"PYTHONPATH": str(CLIENT), "BUILDAHARNESS_RUN_ID": "export-test"}
    proc = subprocess.run(
        command, capture_output=True, text=True, env=env, cwd=tmp_path, timeout=120, stdin=subprocess.DEVNULL
    )
    lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, proc.stderr[-1500:]
    return json.loads(lines[-1][7:])


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_a_stateful_node_runs_inside_the_export(runtime: str, tmp_path: Path, model) -> None:
    for expected in (1, 2):  # the second run sees what the first stored
        result = run(runtime, "test.counter", tmp_path, model[0])
        assert result["status"] == "done", result
        assert re.search(rf"COUNTED ada {expected}\b", result["output"]), result


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_without_the_service_the_step_fails(runtime: str, tmp_path: Path, model) -> None:
    result = run(runtime, "test.counter", tmp_path, model[0], service=False)
    assert result["status"] == "error", result
    assert "COUNTED" not in json.dumps(result)


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_a_node_that_needs_approval_runs_only_once_approved(runtime: str, tmp_path: Path, model) -> None:
    first = run(runtime, "test.guarded", tmp_path, model[0])
    assert first["status"] == "error" and "approv" in first["error"], first
    data = str(tmp_path / "service-data")
    listed = subprocess.run(
        ["node", str(SERVICE), "approvals", "--data", data], capture_output=True, text=True, check=True, cwd=ROOT
    ).stdout.split("\n")
    waiting = [json.loads(line) for line in listed if line]
    assert [w["status"] for w in waiting] == ["pending"]
    subprocess.run(["node", str(SERVICE), "approve", waiting[0]["id"], "--data", data], check=True, cwd=ROOT)

    second = run(runtime, "test.guarded", tmp_path, model[0])
    assert second["status"] == "done", second
    assert "COUNTED ada 1" in second["output"]  # the refused attempt did not count
    # the approval was used up
    assert run(runtime, "test.guarded", tmp_path, model[0])["status"] == "error"
