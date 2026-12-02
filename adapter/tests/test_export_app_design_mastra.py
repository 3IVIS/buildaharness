"""The Mastra export of an app design (packages/app-exporter), run in Mastra.

The exporter writes the note-check design (the generator's second example, with its temperature of 0.2) with
`--bundle`: the flows import their code steps from host/mastra-steps.mjs, so no node service runs. The model is
scripted. The export must ask the model what the design says, at temperature 0.2, and end with the notes judged
and recorded.

Runs the shared parts parts.documents and parts.judge_batch in Mastra
(spec/support.json part_cases cites this file; `partial`).
The decision cases are in test_export_app_design_decisions_mastra.py.

Needs the repository's Mastra runner packages (mastra-runner/node_modules), esbuild and a built exporter
(`npm run build -w packages/app-exporter`); it is skipped without them.
"""

from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

from tests.exports.baseline import _environment
from tests.exports.scripted_model import scripted_model

ROOT = Path(__file__).resolve().parents[2]
EXPORTS = Path(__file__).resolve().parent / "exports"
EXPORTER = ROOT / "packages" / "app-exporter" / "dist" / "cli.js"
DESIGN = ROOT / "packages" / "app-generator" / "examples" / "notes" / "design" / "note-check.app.json"
MASTRA_MODULES = ROOT / "mastra-runner" / "node_modules"
ESBUILD = ROOT / "node_modules" / ".bin" / "esbuild"


def _exporter_writes_mastra() -> bool:
    # the exporter's dist may be one bundle with chunks: look in every file of it
    return any("mastra" in p.read_text() for p in EXPORTER.parent.rglob("*.js") if "node_modules" not in p.parts)


pytestmark = pytest.mark.skipif(
    not (
        (MASTRA_MODULES / "@mastra" / "core").is_dir()
        and ESBUILD.is_file()
        and EXPORTER.is_file()
        and _exporter_writes_mastra()
        and (ROOT / "packages" / "app-node" / "dist" / "index.js").is_file()
        and DESIGN.is_file()
    ),
    reason="needs mastra-runner/node_modules, esbuild and the built exporter and app-node packages",
)

NOTES = {"idea.md": "Build the shelf on Saturday.", "lunch.md": "Soup.", "todo.md": "Call the dentist."}


def _verdicts(body: dict) -> str:
    shown = re.findall(r"^Document: (.+)$", body["messages"][-1]["content"], re.MULTILINE)
    entries = [
        {
            "noteId": name,
            "keep": name != "lunch.md",
            "importance": "high" if name == "idea.md" else "low",
            "summary": f"About {name}.",
        }
        for name in shown
    ]
    return json.dumps({"verdicts": entries})


@pytest.fixture(scope="module")
def exported(tmp_path_factory) -> Path:
    work = tmp_path_factory.mktemp("note-check")
    design = json.loads(DESIGN.read_text())
    design_file = work / "note-check.app.json"
    design_file.write_text(json.dumps(design))
    out = work / "export"
    done = subprocess.run(
        ["node", str(EXPORTER), str(design_file), "--runtime", "mastra", "--out", str(out), "--bundle"],
        capture_output=True,
        text=True,
        cwd=ROOT,
        env={"PATH": _environment("/nonexistent", "")["PATH"]},
    )
    assert done.returncode == 0, done.stderr
    (out / "node_modules").symlink_to(MASTRA_MODULES)
    (out / "run.mjs").write_text((EXPORTS / "run_mastra_import.mjs").read_text())
    return out


def _result(command: list[str], env: dict, cwd: Path) -> dict:
    proc = subprocess.run(
        command, capture_output=True, text=True, env=env, cwd=cwd, timeout=180, stdin=subprocess.DEVNULL
    )
    lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, proc.stderr[-1500:]
    return json.loads(lines[-1][7:])


def test_the_export_has_no_node_service_in_it(exported: Path) -> None:
    code = (exported / "mastra" / "check.mjs").read_text()
    assert 'from "../host/mastra-steps.mjs"' in code
    assert "NODE_SERVICE" not in code and "/v1/run" not in code
    assert (exported / "host" / "mastra-steps.mjs").is_file()
    assert not (exported / "service").exists()


def test_the_check_flow_judges_the_notes_and_records_them(exported: Path, tmp_path: Path) -> None:
    folder = tmp_path / "notes"
    folder.mkdir()
    for name, text in NOTES.items():
        (folder / name).write_text(text)
    with scripted_model(_verdicts) as (base_url, requests):
        env = _environment(str(tmp_path), base_url) | {"NOTECHECK_FOLDER": str(folder)}
        command = ["node", str(exported / "run.mjs"), str(exported / "mastra" / "check.mjs"), "{}"]
        result = _result(command, env, tmp_path)
    assert result["status"] == "done", result
    state = json.loads(result["output"])
    written = sorted(item["id"] if isinstance(item, dict) else item for item in state["kept"])
    assert written == sorted(NOTES), json.dumps(state)
    assert state["unanswered"] == [] and state["failed"] == []
    asked = [r["body"] for r in requests if r["path"].endswith("/chat/completions")]
    assert len(asked) == 1  # three notes, one batch
    assert asked[0]["model"] == "gpt-5-mini"
    assert asked[0]["temperature"] == 0.2
    assert asked[0]["messages"][0]["content"].startswith("You sort notes")
    for text in NOTES.values():
        assert text in asked[0]["messages"][-1]["content"]
    # the records are the app's own files, written by the imported steps
    records = list((tmp_path / ".note-check-data").rglob("*"))
    assert any(p.is_file() for p in records), records
