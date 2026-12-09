"""Compiler mode harnessNodes: 'service' (H3): the generated code of the 13 harness canvas nodes and of the action gate,
run against a REAL node service process, must do what the in-process Python code does.

The 116 cases of packages/harness/fixtures/canvas-nodes/canvas-nodes.json were captured from the in-process ('local')
Python code, so their expectations (flow-state update, locals, error, halt) are what 'local' gives. Here the
service-mode text of each case (packages/compiler/fixtures/golden/harness-nodes-service.json) is run with the Python
client (packages/compiler/python/buildaharness_harness_client.py) against `node packages/node-service/dist/service.mjs`,
and the outcome is compared. Skipped where node or the built service is missing; CI builds it first.
"""

from __future__ import annotations

import http.server
import importlib.util
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import textwrap
import threading
import urllib.request
import uuid
from collections.abc import Iterator
from datetime import UTC, datetime
from itertools import pairwise
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest

ROOT = Path(__file__).resolve().parents[2]
SERVICE = ROOT / "packages" / "node-service" / "dist" / "service.mjs"
FIXTURES = ROOT / "packages" / "harness" / "fixtures" / "canvas-nodes"
CLIENT = ROOT / "packages" / "compiler" / "python" / "buildaharness_harness_client.py"
SERVICE_GOLDEN = ROOT / "packages" / "compiler" / "fixtures" / "golden" / "harness-nodes-service.json"
RUNS_SCRIPT = Path(__file__).with_name("service_mode_runs.mjs")
SECRET = "service-mode-test-secret-0123456789"

_NODE = shutil.which("node")
if os.environ.get("REQUIRE_NODE_SERVICE") and (_NODE is None or not SERVICE.exists()):
    # CI builds the service first: a missing build there is a failure, not a skip
    pytest.fail(
        "REQUIRE_NODE_SERVICE is set, but node or packages/node-service/dist/service.mjs is missing", pytrace=False
    )
pytestmark = [
    pytest.mark.skipif(_NODE is None, reason="needs node"),
    pytest.mark.skipif(
        not SERVICE.exists(),
        reason="the node service is not built (npm run build -w packages/node-service)",
    ),
]


def _load(name: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


# the comparison form of the Python capture (instants, ids, rounding): the same function that wrote the fixtures
# (not loaded when the harness package is absent, HARNESS_ABSENT=1: the module is then only a source of fixtures for
# tests/test_harness_service_process.py, and its own comparison tests are not collected, see tests/conftest.py)
_capture: Any = (
    None if os.environ.get("HARNESS_ABSENT") else _load("_canvas_nodes_capture", FIXTURES / "run_py_canvas_nodes.py")
)
canon: Any = _capture.canon if _capture is not None else None
client = _load("buildaharness_harness_client", CLIENT)

CASES: list[dict[str, Any]] = json.loads((FIXTURES / "canvas-nodes.json").read_text(encoding="utf-8"))["cases"]
SERVICE_CODE: dict[str, str] = {c["name"]: c["code"] for c in json.loads(SERVICE_GOLDEN.read_text(encoding="utf-8"))}


# ─── A real node service, a fake model, and fake tools ───────────────────────


class _Model(http.server.ThreadingHTTPServer):
    """An OpenAI-compatible endpoint: answers with `reply` (500 when it is None), and records each prompt."""

    reply: str | None = None
    prompts: list[str]
    models: list[str]


class _ModelHandler(http.server.BaseHTTPRequestHandler):
    server: _Model

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        self.server.prompts.append(body["messages"][0]["content"])
        self.server.models.append(body["model"])
        if self.server.reply is None:
            self.send_response(500)
            self.end_headers()
            return
        data = json.dumps({"choices": [{"message": {"role": "assistant", "content": self.server.reply}}]}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args: Any) -> None:
        pass


@pytest.fixture(scope="module")
def model() -> Iterator[_Model]:
    server = _Model(("127.0.0.1", 0), _ModelHandler)
    server.prompts, server.models = [], []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


def _start(tmp: Path, name: str, model_url: str, tools: list[str] | None) -> tuple[subprocess.Popen[str], str]:
    """`serve` on an ephemeral loopback port. With tools: a PATH of fake executables of those names, --probe-tools."""
    args = [str(_NODE), str(SERVICE), "serve", "--data", str(tmp / name), "--port", "0"]
    env = {**os.environ, "NODE_SERVICE_SECRET": SECRET, "NODE_SERVICE_MODEL_URL": model_url}
    if tools is not None:
        bin_dir = tmp / f"bin-{name}"
        bin_dir.mkdir()
        for tool in tools:
            (bin_dir / tool).write_text("#!/bin/sh\n")
            (bin_dir / tool).chmod(0o755)
        args.append("--probe-tools")
        env["PATH"] = str(bin_dir)
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
    assert proc.stdout is not None
    line = proc.stdout.readline()
    found = re.search(r"listening on (http://\S+)", line)
    if not found:
        proc.kill()
        raise AssertionError(f"the node service did not start: {line!r}")
    return proc, found.group(1)


@pytest.fixture(scope="module")
def services(model: _Model) -> Iterator[dict[str, str]]:
    """url by the tools its PATH has: '' (no tool found), 'grep,pytest,pyright', 'ruff'."""
    with tempfile.TemporaryDirectory(prefix="service-mode-") as raw:
        tmp = Path(raw)
        url = f"http://127.0.0.1:{model.server_address[1]}"
        started = [
            ("none", None, ""),
            ("a", ["grep", "pytest", "pyright"], "grep,pytest,pyright"),
            ("b", ["ruff"], "ruff"),
        ]
        procs: list[subprocess.Popen[str]] = []
        urls: dict[str, str] = {}
        try:
            for name, tools, key in started:
                proc, service_url = _start(tmp, name, url, tools)
                procs.append(proc)
                urls[key] = service_url
            yield urls
        finally:
            for proc in procs:
                proc.terminate()
            for proc in procs:
                proc.wait(timeout=10)


def _api(service_url: str, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    request = urllib.request.Request(
        service_url + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {SECRET}", "Content-Type": "application/json"},
        method=method,
    )
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=60) as response:
        return json.load(response)  # type: ignore[no-any-return]


@pytest.fixture(scope="module")
def serialized_runs() -> dict[str, Any]:
    out = subprocess.run([str(_NODE), str(RUNS_SCRIPT)], capture_output=True, text=True, check=False, cwd=ROOT)
    if out.returncode != 0:
        pytest.skip(f"packages/harness is not built (npm run build:harness): {out.stderr[-300:]}")
    return json.loads(out.stdout)  # type: ignore[no-any-return]


def _tools_key(case: dict[str, Any]) -> str:
    return ",".join(case.get("tools_found") or [])


def _without_details(value: Any) -> Any:
    """Layer details are free text that differs between the two verifiers (a listed difference)."""
    if isinstance(value, dict) and isinstance(value.get("layer_results"), list):
        return {
            **value,
            "layer_results": [{"layer": r["layer"], "status": r["status"]} for r in value["layer_results"]],
        }
    return value


def _locals_form(values: dict[str, Any]) -> dict[str, Any]:
    return {k: _without_details(v) if k == "verify_result" else v for k, v in values.items()}


# ─── The 116 cases ───────────────────────────────────────────────────────────


def test_the_fixture_is_whole() -> None:
    assert len(CASES) == 116
    assert set(SERVICE_CODE) == {c["name"] for c in CASES}
    assert {c["type"] for c in CASES} == {
        "gather_evidence", "apply_tool_reliability", "update_world_model", "world_model", "hypothesis_set",
        "control_state", "task_graph_node", "verification_gate", "recovery_node", "evidence_store_node",
        "experience_store_node", "reviewer_pass", "process_concept", "action_gate",
    }  # fmt: skip


@pytest.mark.parametrize("index", range(len(CASES)), ids=[f"{c['type']}-{i}" for i, c in enumerate(CASES)])
def test_service_mode_equals_local(
    index: int,
    monkeypatch: pytest.MonkeyPatch,
    model: _Model,
    services: dict[str, str],
    serialized_runs: dict[str, Any],
) -> None:
    case = CASES[index]
    expected = case["expected"]
    url = services[_tools_key(case)]
    run_id = f"case-{index}"
    imported = _api(
        url, "POST", "/v1/harness/runs", {"protocol": 1, "run_id": run_id, "run": serialized_runs[str(index)]}
    )
    assert imported["status"] == "ok"
    monkeypatch.setenv("NODE_SERVICE_URL", url)
    monkeypatch.setenv("NODE_SERVICE_SECRET", SECRET)
    monkeypatch.setenv("HARNESS_RUN_ID", run_id)
    model.prompts.clear()
    model.models.clear()
    llm = case.get("llm")
    model.reply = None if llm in (None, "RAISE") else llm
    code = SERVICE_CODE[case["name"]]
    flow = json.loads(json.dumps(case["flow"]))
    start = datetime.now(UTC).timestamp()

    if case["kind"] == "action_gate":
        ns: dict[str, Any] = {"_harness_gate": client.harness_gate}
        exec(compile(code, "<generated>", "exec"), ns)
        halt = None
        try:
            ns["_check_action"](flow, case["node_id"])
        except client.EscalationHalt as stop:
            halt = {
                "reason": stop.blocker.reason,
                "missing_info": list(stop.blocker.missing_info),
                "current_task_summary": stop.blocker.current_task_summary,
            }
        assert halt == expected["halt"]
        return

    source = "def _fn(state):\n" + textwrap.indent(code, "    ")
    ns = {"_harness_node": client.harness_node}
    exec(compile(source, "<generated>", "exec"), ns)
    captured: dict[str, Any] = {}

    def profiler(frame: Any, event: str, _arg: Any) -> None:
        if event == "return" and frame.f_code.co_name == "_fn":
            captured.update(frame.f_locals)

    if "error" in expected:
        # where the in-process code raised, the run fails with a clear error, from a 422 node_failed. The service names
        # the exception 'Error: text', not Python's class (ValueError, ...): a listed difference of the contract.
        with pytest.raises(client.HarnessServiceError, match=r"refused \(422 node_failed\) \w+: .+"):
            ns["_fn"](flow)
        return
    sys.setprofile(profiler)
    try:
        result = ns["_fn"](flow)
    finally:
        sys.setprofile(None)
    window = (start, datetime.now(UTC).timestamp())
    assert canon(result, window) == expected["flow_state_update"]
    got = _locals_form(canon({k: captured[k] for k in case.get("locals", []) if k in captured}, window))
    assert got == _locals_form(expected["locals"])
    assert model.prompts == expected.get("prompts", [])
    assert set(model.models) <= {case["model"]}


# ─── The run, the halt, the errors ───────────────────────────────────────────


@pytest.fixture
def live(monkeypatch: pytest.MonkeyPatch, services: dict[str, str]) -> str:
    url = services[""]
    monkeypatch.setenv("NODE_SERVICE_URL", url)
    monkeypatch.setenv("NODE_SERVICE_SECRET", SECRET)
    monkeypatch.setenv("HARNESS_RUN_ID", f"run-{uuid.uuid4().hex}")
    return url


def test_one_run_keeps_its_state_between_nodes(monkeypatch: pytest.MonkeyPatch, live: str) -> None:
    """Calls with one run id share the harness state, as in-process nodes share the HarnessRunState."""
    client.harness_node(None, "gather_evidence", {"source_tool": "t"}, {"tool_output": "the sky is blue"})
    update = client.harness_node(None, "update_world_model", {}, {}, appends_observations=True)["flow_state_update"]
    assert [o["content"] for o in update["world_model_state"]["observations"]] == ["the sky is blue"]
    snapshot = client.harness_node(None, "world_model", {}, {})["locals"]["wm_snapshot"]
    assert snapshot["observation_count"] == 1
    # another run starts empty (the id of the flow state counts only without HARNESS_RUN_ID)
    monkeypatch.delenv("HARNESS_RUN_ID")
    other = client.harness_node(f"other-{uuid.uuid4().hex}", "world_model", {}, {})["locals"]["wm_snapshot"]
    assert other["observation_count"] == 0


def test_observations_reducer(live: str) -> None:
    """LangGraph's flow state appends observations itself (only new ones come back); CrewAI and MAF keep the list."""
    old = [{"content": "old", "source": "x"}]
    client.harness_node(None, "gather_evidence", {}, {"tool_output": "new"})
    appended = client.harness_node(None, "update_world_model", {}, {"observations": old}, appends_observations=True)
    assert [o["content"] for o in appended["flow_state_update"]["observations"]] == ["new"]
    client.harness_node(None, "gather_evidence", {}, {"tool_output": "newer"})
    whole = client.harness_node(None, "update_world_model", {}, {"observations": old}, appends_observations=False)
    assert [o["content"] for o in whole["flow_state_update"]["observations"]][:1] == ["old"]


def test_run_id_comes_from_the_env_then_the_flow_then_the_process(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("HARNESS_RUN_ID", raising=False)
    client.use_run_id(None)  # a job id another test set in this context would make every new run share it
    assert client.harness_run_id("from-flow") == "from-flow"
    monkeypatch.setenv("HARNESS_RUN_ID", "from-env")
    assert client.harness_run_id("from-flow") == "from-env"
    monkeypatch.delenv("HARNESS_RUN_ID")
    first = client.new_run()
    assert client.harness_run_id(None) == first  # the run in progress
    assert client.new_run() != first  # each run of a flow has its own
    with pytest.raises(client.HarnessServiceError, match="not valid"):
        client.harness_run_id("has space")


def test_a_halt_raises_the_escalation_halt(
    monkeypatch: pytest.MonkeyPatch, live: str, services: dict[str, str], serialized_runs: dict[str, Any]
) -> None:
    monkeypatch.delenv("HARNESS_RUN_ID")
    blocked = next(i for i, c in enumerate(CASES) if c["kind"] == "action_gate" and c["expected"]["halt"])
    _api(
        services[""],
        "POST",
        "/v1/harness/runs",
        {"protocol": 1, "run_id": "halting", "run": {**serialized_runs[str(blocked)], "run_id": "halting"}},
    )
    with pytest.raises(client.EscalationHalt) as stop:
        client.harness_gate("halting", "call_model")
    assert stop.value.blocker.reason == "blocked_state"
    assert "was not run: the control state is BLOCKED" in stop.value.blocker.current_task_summary
    # with the gate asked inside the node call, the node does not run
    with pytest.raises(client.EscalationHalt):
        client.harness_node("halting", "gather_evidence", {}, {"tool_output": "x"}, gate_node_id="call_model")


def test_the_halt_without_the_harness_package(
    monkeypatch: pytest.MonkeyPatch, live: str, services: dict[str, str], serialized_runs: dict[str, Any]
) -> None:
    """An exported flow has no `harness` package: the client defines EscalationHalt and SurfaceBlocker itself."""
    monkeypatch.delenv("HARNESS_RUN_ID")
    monkeypatch.setitem(sys.modules, "harness", None)
    monkeypatch.setitem(sys.modules, "harness.escalation", None)
    bare = _load("buildaharness_harness_client_bare", CLIENT)
    assert bare.EscalationHalt.__module__ == "buildaharness_harness_client_bare"
    blocked = next(i for i, c in enumerate(CASES) if c["kind"] == "action_gate" and c["expected"]["halt"])
    _api(
        services[""],
        "POST",
        "/v1/harness/runs",
        {"protocol": 1, "run_id": "halting-bare", "run": {**serialized_runs[str(blocked)], "run_id": "halting-bare"}},
    )
    with pytest.raises(bare.EscalationHalt) as stop:
        bare.harness_gate("halting-bare", "call_model")
    assert stop.value.blocker.reason == "blocked_state"
    assert isinstance(stop.value.blocker.escalated_at, datetime)
    assert "Escalation halt: blocked_state" in str(stop.value)
    del sys.modules["buildaharness_harness_client_bare"]


def test_every_non_200_is_a_failed_run(monkeypatch: pytest.MonkeyPatch, live: str) -> None:
    # 401: the wrong secret
    monkeypatch.setenv("NODE_SERVICE_SECRET", "another-secret-0123456789")
    with pytest.raises(client.HarnessServiceError, match="refused \\(401"):
        client.harness_node(None, "world_model", {}, {})
    monkeypatch.setenv("NODE_SERVICE_SECRET", SECRET)
    # 400: an unknown node type
    with pytest.raises(client.HarnessServiceError, match="400 unknown_node_type"):
        client.harness_node(None, "no_such_node", {}, {})
    # 413: a flow slice over the limit
    with pytest.raises(client.HarnessServiceError, match="413"):
        client.harness_node(None, "world_model", {}, {"world_model_state": {"x": "a" * 800_000}})
    # not set / not reachable
    monkeypatch.setenv("NODE_SERVICE_URL", "http://127.0.0.1:1")
    with pytest.raises(client.HarnessServiceError, match="cannot be reached"):
        client.harness_node(None, "world_model", {}, {})
    with pytest.raises(client.HarnessServiceError, match="cannot be reached"):
        client.harness_gate(None, "n")
    monkeypatch.delenv("NODE_SERVICE_URL")
    with pytest.raises(client.HarnessServiceError, match="NODE_SERVICE_URL and NODE_SERVICE_SECRET are not set"):
        client.harness_node(None, "world_model", {}, {})


def test_state_that_is_not_json_fails_clearly(live: str) -> None:
    with pytest.raises(client.HarnessServiceError, match="cannot be sent as JSON"):
        client.harness_node(None, "world_model", {}, {"world_model_state": object()})


def test_the_helpers_that_were_unserved_are_served(live: str) -> None:
    """D5: list_processes, load_process, get_current_step, complete_step and harness_state answer (see
    test_harness_service_process.py for the cases Python and the service are compared on)."""
    assert next(p["id"] for p in client.list_processes()) == "code_review"
    assert client.get_current_step() is None
    assert client.harness_state()["format"]
    with pytest.raises(client.ProcessConceptNotFoundError):
        client.load_process("nope")
    with pytest.raises(ValueError, match="not found in task graph"):
        client.complete_step("nope")


# ─── Whole flows: the same flow compiled 'local' and 'service', run both ways, equal results ─────────────────────

COMPILER = ROOT / "packages" / "compiler" / "dist" / "buildaharness-compile.mjs"
_FLOW_RUNTIMES = {"langgraph": "langgraph", "microsoft_agent_framework": "semantic_kernel"}


def _compile(spec: dict[str, Any], runtime: str, mode: str) -> str:
    if not COMPILER.exists():
        pytest.skip("the compiler is not built (npm run build -w packages/compiler)")
    request = {"spec": spec, "runtime": runtime, "codegen_only": True, "harness_nodes": mode}
    done = subprocess.run(
        [str(_NODE), str(COMPILER)], input=json.dumps(request), capture_output=True, text=True, check=True, env={}
    )
    reply = json.loads(done.stdout)
    assert reply["ok"], reply
    return reply["code"]  # type: ignore[no-any-return]


def _flow(*nodes: tuple[str, dict[str, Any]]) -> dict[str, Any]:
    ids = [f"h{i}" for i in range(len(nodes))]
    chain = ["start", *ids, "done"]
    return {
        "spec_version": "0.2.0",
        "id": "service-flow",
        "name": "service-flow",
        "state_schema": {"type": "object", "properties": {"message": {"type": "string"}}},
        "harness_meta": {"enabled": True, "input_key": "message"},
        "nodes": [
            {"id": "start", "type": "input"},
            *({"id": i, "type": kind, "harness_config": config} for i, (kind, config) in zip(ids, nodes, strict=True)),
            {"id": "done", "type": "output"},
        ],
        "edges": [{"type": "direct", "from": a, "to": b} for a, b in pairwise(chain)],
    }


def _run_flow(runtime: str, code: str, state: dict[str, Any], harness: Any = None) -> dict[str, Any]:
    import asyncio

    ns: dict[str, Any] = {}
    exec(compile(code, "<generated>", "exec", dont_inherit=True), ns)
    if harness is not None:
        ns["_build_harness_run_state"] = lambda _run_id: harness
    if runtime == "langgraph":
        return ns["compiled"].invoke(state)  # type: ignore[no-any-return]
    return asyncio.run(ns["_run_flow_async"](state))  # type: ignore[no-any-return]


def _stable(value: dict[str, Any]) -> dict[str, Any]:
    window = (0.0, datetime.now(UTC).timestamp() + 10)
    out = {k: v for k, v in value.items() if k != "_harness_run"}
    return _locals_form(canon(out, window))  # type: ignore[no-any-return]


FLOW: tuple[tuple[str, dict[str, Any]], ...] = (
    ("gather_evidence", {"source_tool": "echo"}),
    ("apply_tool_reliability", {}),
    ("update_world_model", {}),
    ("control_state", {}),
    ("verification_gate", {"enabled_layers": ["consistency", "evidence_sufficiency"]}),
)


@pytest.mark.parametrize("runtime", list(_FLOW_RUNTIMES))
def test_a_flow_gives_the_same_state_in_both_modes(runtime: str, monkeypatch: pytest.MonkeyPatch, live: str) -> None:
    pytest.importorskip(_FLOW_RUNTIMES[runtime])
    spec = _flow(*FLOW)
    local = _run_flow(runtime, _compile(spec, runtime, "local"), {"message": "hello"})
    service_code = _compile(spec, runtime, "service")
    assert "from harness" not in service_code
    # the Python harness package is not importable: nothing in the service-mode flow reaches for it
    monkeypatch.setitem(sys.modules, "harness", None)
    monkeypatch.setitem(sys.modules, "harness.runtime", None)
    monkeypatch.setitem(sys.modules, "harness.escalation", None)
    service = _run_flow(runtime, service_code, {"message": "hello"})
    assert set(service) - {"_harness_run"} == set(local) - {"_harness_run"}
    for key in ("control_state", "verification_result", "message"):
        assert _stable({key: service[key]}) == _stable({key: local[key]})
    assert _stable({"w": service["world_model_state"]}) == _stable({"w": local["world_model_state"]})
    assert [o["content"] for o in service["observations"]] == [o["content"] for o in local["observations"]] == ["hello"]


@pytest.mark.parametrize("runtime", list(_FLOW_RUNTIMES))
def test_a_blocked_run_halts_the_flow_before_a_node_that_acts(
    runtime: str, monkeypatch: pytest.MonkeyPatch, services: dict[str, str], serialized_runs: dict[str, Any]
) -> None:
    pytest.importorskip(_FLOW_RUNTIMES[runtime])
    index = next(i for i, c in enumerate(CASES) if c["kind"] == "action_gate" and c["expected"]["halt"])
    case = CASES[index]
    spec = _flow(("control_state", {}))
    spec["nodes"].insert(1, {"id": "ask", "type": "llm_call", "prompt_template": "hi", "output_key": "answer"})
    spec["edges"] = [
        {"type": "direct", "from": "start", "to": "ask"},
        {"type": "direct", "from": "ask", "to": "h0"},
        {"type": "direct", "from": "h0", "to": "done"},
    ]
    # in-process: the run's state is the case's starting state
    from harness.escalation import EscalationHalt

    with pytest.raises(EscalationHalt) as local_stop:
        _run_flow(
            runtime, _compile(spec, runtime, "local"), {"message": "hi"}, harness=_capture.build_state(case["init"])
        )
    # the service: the same state, imported under the run id
    run_id = f"blocked-{runtime}"
    _api(
        services[""],
        "POST",
        "/v1/harness/runs",
        {"protocol": 1, "run_id": run_id, "run": {**serialized_runs[str(index)], "run_id": run_id}},
    )
    monkeypatch.setenv("NODE_SERVICE_URL", services[""])
    monkeypatch.setenv("NODE_SERVICE_SECRET", SECRET)
    monkeypatch.setenv("HARNESS_RUN_ID", run_id)
    with pytest.raises(client.EscalationHalt) as service_stop:
        _run_flow(runtime, _compile(spec, runtime, "service"), {"message": "hi"})
    for field in ("reason", "missing_info", "current_task_summary"):
        assert getattr(service_stop.value.blocker, field) == getattr(local_stop.value.blocker, field)
    assert service_stop.value.blocker.reason == "blocked_state"


def test_service_mode_compiles_the_process_helpers_and_refuses_a_non_string_input_key() -> None:
    spec = _flow()
    spec["nodes"].insert(
        1, {"id": "t", "type": "transform", "mode": "fn_ref", "fn_ref": "harness.process_tools:load_process"}
    )
    spec["edges"] = [{"type": "direct", "from": "start", "to": "t"}, {"type": "direct", "from": "t", "to": "done"}]

    def compile_it(spec: dict[str, Any], runtime: str, mode: str) -> dict[str, Any]:
        request = {"spec": spec, "runtime": runtime, "codegen_only": True, "harness_nodes": mode}
        done = subprocess.run(
            [str(_NODE), str(COMPILER)], input=json.dumps(request), capture_output=True, text=True, check=True, env={}
        )
        return json.loads(done.stdout)  # type: ignore[no-any-return]

    refused = {**_flow(), "harness_meta": {"enabled": True, "input_key": 3}}
    for runtime in ("langgraph", "crewai", "microsoft_agent_framework"):
        served = compile_it(spec, runtime, "service")
        assert served["ok"] is True and "buildaharness_harness_client" in served["code"]
        assert compile_it(spec, runtime, "local")["ok"]
        reply = compile_it(refused, runtime, "service")
        assert reply["ok"] is False and reply["status"] == 422
        assert "input_key must be a string" in reply["detail"]
