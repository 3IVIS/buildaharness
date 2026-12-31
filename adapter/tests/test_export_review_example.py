"""A batch review (packages/node-service/src/review-example), exported to each of the four frameworks.

Code steps run in the real node service, the judging step is generated code, and the model is scripted. Each export must
send the model what the buildaharness runtime sends and end with the same reviews, including for answers it has to
recover, trim or refuse.

Needs the four frameworks and the built packages (as test_export_registered_node.py), so it is skipped unless
EXPORT_BASELINE=1. CI job: "Exports run in all four frameworks".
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
EXAMPLE = ROOT / "packages" / "node-service" / "src" / "review-example"
INPUTS = {"batchSize": 2}


def _entry(document: str) -> dict:
    return {
        "documentId": document,
        "kind": "request",
        "needsAction": True,
        "urgency": "soon",
        "reason": "asks for a check",
        "owner": {"name": "Alex", "extra": "dropped"},
        "confidence": 0.9,
    }


class Judge:
    """A scripted answer per batch; the same batch always gets the same one."""

    def __init__(self) -> None:
        self.seen: dict[str, int] = {}

    def __call__(self, body: dict) -> str:
        user = body["messages"][-1]["content"]
        documents = [json.loads(match) for match in re.findall(r'^Document ("(?:[^"\\]|\\.)*")$', user, re.MULTILINE)]
        kind = self.seen.setdefault(user, len(self.seen)) % 4
        entries = [_entry(document) for document in documents]
        if kind == 1:  # recovered from prose and a fence, with entries to drop
            bad = {**_entry(documents[0]), "kind": "urgent"}
            text = json.dumps({"judged": [bad, {"documentId": "x"}, "text", *entries, _entry("not-in-the-batch")]})
            return f"Here you go:\n```json\n{text}\n```\nDone."
        if kind == 2:
            return "I cannot answer that."
        if kind == 3:  # nothing fits the schema
            return json.dumps({"judged": [{**entry, "needsAction": "yes"} for entry in entries]})
        return json.dumps({"judged": entries})


@pytest.fixture(scope="module")
def host(tmp_path_factory) -> Path:
    out = tmp_path_factory.mktemp("review-host") / "host.mjs"
    esbuild = ROOT / "node_modules" / ".bin" / "esbuild"
    subprocess.run(
        [str(esbuild), str(EXAMPLE / "host.ts"), "--bundle", "--platform=node", "--format=esm", f"--outfile={out}"],
        check=True,
        cwd=ROOT / "packages" / "node-service",
    )
    return out


@pytest.fixture(scope="module")
def model():
    with scripted_model(Judge()) as endpoint:
        yield endpoint


def _result(command: list[str], env: dict, cwd: Path) -> dict:
    proc = subprocess.run(
        command, capture_output=True, text=True, env=env, cwd=cwd, timeout=180, stdin=subprocess.DEVNULL
    )
    lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, proc.stderr[-1500:]
    return json.loads(lines[-1][7:])


def _asked(requests: list[dict]) -> list[tuple[str, str]]:
    sent = [r["body"]["messages"] for r in requests if r["path"].endswith("/chat/completions")]
    return [(m[0]["content"], m[-1]["content"]) for m in sent]


def _comparable(reviews: list[dict]) -> list:
    """The error messages are each runtime's own; which items failed, and everything else, must match."""
    return [item["outputs"] if item["status"] == "ok" else item["status"] for item in reviews]


@pytest.fixture(scope="module")
def here(host: Path, model, tmp_path_factory) -> tuple[list, list]:
    base_url, requests = model
    home = tmp_path_factory.mktemp("here")
    before = len(requests)
    command = ["node", str(EXPORTS / "run_here.mjs"), str(host), base_url, json.dumps(INPUTS)]
    run = _result(command, _environment(str(home), base_url), home)
    state = run.get("state", run)
    reviews = _comparable(state["reviews"])
    # every kind of answer the script gives has been met
    assert "error" in reviews and any(item != "error" for item in reviews), reviews
    return reviews, _asked(requests[before:])


def _export(runtime: str, host: Path, tmp_path: Path, base_url: str, *, service: bool = True) -> dict:
    manifest = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            f"import {{manifest}} from {json.dumps(host.as_uri())}; console.log(JSON.stringify(manifest))",
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    spec = json.loads((EXAMPLE / "flow.json").read_text())
    request = {"spec": spec, "runtime": runtime, "node_manifest": json.loads(manifest)}
    compiler = ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs"
    reply = json.loads(
        subprocess.run(
            ["node", str(compiler)], input=json.dumps(request), capture_output=True, text=True, check=True
        ).stdout
    )
    assert reply["ok"], reply
    flow_file = tmp_path / "flow.json"
    flow_file.write_text(json.dumps(spec))
    code_file = tmp_path / ("flow.js" if runtime == "mastra" else "flow_export.py")
    code_file.write_text(reply["code"])
    if runtime == "mastra":
        command = ["node", "--experimental-vm-modules", str(EXPORTS / "run_mastra.mjs"), str(code_file)]
    else:
        command = [sys.executable, str(EXPORTS / "run_export.py"), runtime, str(flow_file), "--code", str(code_file)]
    command.append(json.dumps(INPUTS))
    if service:
        data = tmp_path / "service-data"
        command = ["node", str(SERVICE), "run", "--registry", str(host), "--data", str(data), "--", *command]
    env = _environment(str(tmp_path), base_url) | {"PYTHONPATH": str(CLIENT)}
    return _result(command, env, tmp_path)


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_the_export_does_what_the_runtime_does(runtime: str, host: Path, here, model, tmp_path: Path) -> None:
    reviews, asked = here
    base_url, requests = model
    before = len(requests)
    result = _export(runtime, host, tmp_path, base_url)
    assert result["status"] == "done", result
    output = json.loads(result["output"])
    state = output.get("state", output) if isinstance(output, dict) else output
    assert _asked(requests[before:]) == asked
    assert _comparable(state["reviews"]) == reviews


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_without_the_service_nothing_is_asked(runtime: str, host: Path, model, tmp_path: Path) -> None:
    base_url, requests = model
    before = len(requests)
    result = _export(runtime, host, tmp_path, base_url, service=False)
    assert result["status"] == "error", result
    assert _asked(requests[before:]) == []


MASTRA_MODULES = ROOT / "mastra-runner" / "node_modules"


def _imported_export(host: Path, tmp_path: Path, base_url: str) -> dict:
    """The Mastra export with its code steps imported from the bundled steps module: no node service anywhere."""
    steps = tmp_path / "steps.mjs"
    subprocess.run(
        [
            str(ROOT / "node_modules" / ".bin" / "esbuild"),
            str(EXAMPLE / "steps.ts"),
            "--bundle",
            "--platform=node",
            "--format=esm",
            f"--outfile={steps}",
        ],
        check=True,
        cwd=ROOT / "packages" / "node-service",
        capture_output=True,
    )
    manifest = subprocess.run(
        [
            "node",
            "--input-type=module",
            "-e",
            f"import {{manifest}} from {json.dumps(host.as_uri())}; console.log(JSON.stringify(manifest))",
        ],
        capture_output=True,
        text=True,
        check=True,
    ).stdout
    request = {
        "spec": json.loads((EXAMPLE / "flow.json").read_text()),
        "runtime": "mastra",
        "node_manifest": json.loads(manifest),
        "code_nodes": {"mode": "import", "module": "./steps.mjs"},
    }
    compiler = ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs"
    reply = json.loads(
        subprocess.run(
            ["node", str(compiler)], input=json.dumps(request), capture_output=True, text=True, check=True
        ).stdout
    )
    assert reply["ok"], reply
    assert "NODE_SERVICE" not in reply["code"] and "/v1/run" not in reply["code"]
    # the generated code uses createStep and createWorkflow without importing them: the runner supplies them
    header = "import { createStep, createWorkflow } from '@mastra/core/workflows'\n"
    (tmp_path / "flow.mjs").write_text(header + reply["code"])
    (tmp_path / "run.mjs").write_text((EXPORTS / "run_mastra_import.mjs").read_text())
    (tmp_path / "node_modules").symlink_to(MASTRA_MODULES)
    env = _environment(str(tmp_path), base_url)  # no NODE_SERVICE_URL, no PYTHONPATH: nothing to call
    command = ["node", str(tmp_path / "run.mjs"), str(tmp_path / "flow.mjs"), json.dumps(INPUTS)]
    return _result(command, env, tmp_path)


def test_mastra_with_imported_steps_does_what_the_runtime_does(host: Path, here, model, tmp_path: Path) -> None:
    reviews, asked = here
    base_url, requests = model
    before = len(requests)
    result = _imported_export(host, tmp_path, base_url)
    assert result["status"] == "done", result
    state = json.loads(result["output"])
    assert _asked(requests[before:]) == asked
    assert _comparable(state["reviews"]) == reviews
