"""The process helpers (D5), Python against the node service: ``list_processes``, ``load_process``,
``get_current_step``, ``complete_step`` of ``harness/process_tools.py``, and their TypeScript twin served by the node
service (``POST /v1/harness/process``) through the client.

One fixture file serves both sides (``packages/node-service/fixtures/process-helpers.cases.json``): its expected results
are captured from the Python helpers (``UPDATE_FIXTURES=1`` rewrites them) and checked on every run; the node service
is run on the same steps and has to give the same results.
"""

from __future__ import annotations

import json
import os
import sys
import uuid
from pathlib import Path
from typing import Any

import pytest

from tests.exports.harness_blocker import HarnessBlocker

# the fixtures that start a real node service and the helpers that compile and run a flow in either mode
from tests.test_harness_service_mode import (  # noqa: F401
    _FLOW_RUNTIMES,
    _NODE,
    SECRET,
    SERVICE,
    _compile,
    _flow,
    _run_flow,
    client,
    live,
    model,
    services,
)

ROOT = Path(__file__).resolve().parents[2]

# the tests that start a real node service skip, as in test_harness_service_mode, when it is not built
# (the service-mode-proof job builds it)
_SKIP_NO_NODE = pytest.mark.skipif(_NODE is None, reason="needs node")
_SKIP_NO_SERVICE = pytest.mark.skipif(
    not SERVICE.exists(), reason="the node service is not built (npm run build -w packages/node-service)"
)
FIXTURE = ROOT / "packages" / "node-service" / "fixtures" / "process-helpers.cases.json"
sys.path.append(str(ROOT / "packages" / "compiler" / "python"))


def outcome(call: Any) -> dict[str, Any]:
    """What a helper gave or raised: the type name, and for a ValueError the text a person is told (a KeyError's text is
    its repr, so a KeyError is compared by type)."""
    try:
        return {"ok": call()}
    except Exception as exc:
        return {"error": type(exc).__name__, **({"message": str(exc)} if isinstance(exc, ValueError) else {})}


def run_steps(steps: list[list[Any]], calls: dict[str, Any]) -> list[dict[str, Any]]:
    """The steps of a case through ``calls`` (op name to a function of the step's args)."""
    return [outcome(lambda op=op, args=args: calls[op](args)) for op, args in steps]


def python_calls() -> dict[str, Any]:
    # imported here: the rest of this file runs with the harness package absent (HARNESS_ABSENT=1)
    from harness.process_registry import DEFAULT_REGISTRY
    from harness.process_tools import complete_step, get_current_step, list_processes, load_process
    from harness.task_graph import TaskGraph

    graph = TaskGraph()

    def drain(_args: dict[str, Any]) -> list[str]:
        ids: list[str] = []
        while (step := get_current_step(graph)) is not None:
            complete_step(step["id"], graph)
            ids.append(step["id"])
        return ids

    return {
        "list_processes": lambda a: list_processes(DEFAULT_REGISTRY),
        "load_process": lambda a: load_process(a["concept_id"], graph, DEFAULT_REGISTRY),
        "get_current_step": lambda a: get_current_step(graph),
        "complete_step": lambda a: complete_step(a["step_id"], graph),
        "drain": drain,
    }


@pytest.mark.skipif(
    bool(os.environ.get("HARNESS_ABSENT")), reason="reads the Python helpers: needs the harness package"
)
def test_the_fixture_is_what_the_python_helpers_give() -> None:
    document = json.loads(FIXTURE.read_text())
    captured = {case["name"]: run_steps(case["steps"], python_calls()) for case in document["cases"]}
    if os.environ.get("UPDATE_FIXTURES") == "1":
        for case in document["cases"]:
            case["expected"] = captured[case["name"]]
        FIXTURE.write_text(json.dumps(document, indent=2) + "\n")
        return
    for case in document["cases"]:
        assert case.get("expected") == captured[case["name"]], case["name"]


# ─── The same steps through the client and a real node service ───────────────


def _service_calls() -> dict[str, Any]:
    """The client's functions (the code a service-mode flow calls) as ops; the run is the HARNESS_RUN_ID of the test."""

    def drain(_args: dict[str, Any]) -> list[str]:
        ids: list[str] = []
        while (step := client.get_current_step()) is not None:
            client.complete_step(step["id"])
            ids.append(step["id"])
        return ids

    return {
        "list_processes": lambda a: client.list_processes(),
        "load_process": lambda a: client.load_process(a["concept_id"]),
        "get_current_step": lambda a: client.get_current_step(),
        "complete_step": lambda a: client.complete_step(a["step_id"]),
        "drain": drain,
    }


@pytest.mark.parametrize("case", json.loads(FIXTURE.read_text())["cases"], ids=lambda c: c["name"])
@_SKIP_NO_NODE
@_SKIP_NO_SERVICE
@pytest.mark.usefixtures("live")
def test_the_service_gives_what_python_gave(case: dict[str, Any]) -> None:
    got = run_steps(case["steps"], _service_calls())
    assert got == case["expected"]


@_SKIP_NO_NODE
@_SKIP_NO_SERVICE
@pytest.mark.usefixtures("live")
def test_the_helpers_follow_the_run_not_the_process(monkeypatch: pytest.MonkeyPatch) -> None:
    """Two runs have two task graphs; LangGraph's flow passes its run as `run_id`, and so does a fn_ref's state."""
    monkeypatch.delenv("HARNESS_RUN_ID")
    a, b = f"a-{uuid.uuid4().hex}", f"b-{uuid.uuid4().hex}"
    client.load_process("code_review", a)
    assert client.get_current_step(b) is None
    assert client.get_current_step(a)["id"] == "code_review:understand_change"
    assert client.get_current_step({"_harness_run": a, "other": 1})["id"] == "code_review:understand_change"
    with pytest.raises(TypeError):
        client.get_current_step(3)


@_SKIP_NO_NODE
@_SKIP_NO_SERVICE
@pytest.mark.usefixtures("live")
def test_harness_state_is_a_read_only_snapshot(monkeypatch: pytest.MonkeyPatch) -> None:
    client.load_process("code_review")
    snapshot = client.harness_state()
    assert snapshot["run_id"] == os.environ["HARNESS_RUN_ID"]
    assert len(snapshot["state"]["taskGraph"]["tasks"]) == 6
    snapshot["state"]["taskGraph"]["tasks"].clear()  # a change is not sent back
    assert len(client.harness_state()["state"]["taskGraph"]["tasks"]) == 6
    # a run that is not there yet is made, as the local harness_state makes one (HARNESS_RUN_ID would name the same run)
    monkeypatch.delenv("HARNESS_RUN_ID")
    fresh = client.harness_state(f"fresh-{uuid.uuid4().hex}")
    assert fresh["state"]["taskGraph"]["tasks"] == []


# ─── Flows that use them, with the Python harness package un-importable ──────

_STEP_FIELDS = ("id", "description", "risk_level", "expected_tools", "success_criteria")


def _steps_flow() -> dict[str, Any]:
    """A process_concept node seeds the run's graph, then a transform's fn_ref asks for the current step."""
    spec = _flow(("process_concept", {"concept_id": "code_review"}))
    spec["state_schema"]["properties"].update({k: {"type": "string"} for k in _STEP_FIELDS})
    spec["nodes"].insert(
        2, {"id": "steps", "type": "transform", "mode": "fn_ref", "fn_ref": "harness.process_tools:get_current_step"}
    )
    spec["edges"] = [
        {"type": "direct", "from": a, "to": b} for a, b in [("start", "h0"), ("h0", "steps"), ("steps", "done")]
    ]
    return spec


@_SKIP_NO_NODE
@_SKIP_NO_SERVICE
@pytest.mark.usefixtures("live")
@pytest.mark.parametrize("runtime", list(_FLOW_RUNTIMES))
def test_a_flow_that_asks_for_the_current_step_runs_in_service_mode(runtime: str) -> None:
    pytest.importorskip(_FLOW_RUNTIMES[runtime])
    code = _compile(_steps_flow(), runtime, "service")
    assert "from harness" not in code and "harness.process_tools" not in code.replace("# fn_ref:", "")
    assert "buildaharness_harness_client" in code
    blocker = HarnessBlocker()
    blocker.install()
    try:
        out = _run_flow(runtime, code, {"message": "hi"})
    finally:
        blocker.remove()
    assert out["id"] == "code_review:understand_change"
    assert out["risk_level"] == "LOW"
    # the only thing refused is the client's own optional imports (its fallback classes serve without them)
    assert not [name for name in blocker.refused if name not in ("harness.escalation", "harness.process_concept")]
