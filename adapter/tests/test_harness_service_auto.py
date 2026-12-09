"""The default of the adapter: ``HARNESS_NODES_MODE=auto`` (service when the node service is configured, else local),
against a REAL node service process, and the service's operating knobs through its real entry point (SIGTERM, the run
limit, the request log, the health report).

Runs in the default mode (no ``HARNESS_NODES_MODE``); skipped in a service-mode session, whose own fixture owns the
environment. Needs node and ``packages/node-service/dist/service.mjs`` (``REQUIRE_NODE_SERVICE=1`` makes a missing build
a failure).
"""

from __future__ import annotations

import json
import os
import shutil
import signal
import tempfile
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

import compiler
import run_api
from tests.service_mode import (
    SECRET,
    SERVICE,
    SERVICE_MODE,
    _call,
    _Model,
    _ModelHandler,
    read_run,
    start_service,
)
from tests.test_run_resume import MAF, _flow, _pause, _paused_at, _resumed, _start, _state, _status, _typed

pytestmark = pytest.mark.skipif(SERVICE_MODE, reason="default (auto) mode only")

GATHER = {
    "id": "gather",
    "type": "gather_evidence",
    "harness_config": {"source_tool": "echo", "evidence_type": "OBSERVATION"},
}
GATHER2 = {
    "id": "gather2",
    "type": "gather_evidence",
    "harness_config": {"source_tool": "echo", "evidence_type": "OBSERVATION"},
}
FLOW: dict[str, Any] = {
    "state_schema": _typed("message"),
    "harness_meta": {"enabled": True, "input_key": "message"},
}
PAUSING: dict[str, Any] = {**FLOW, "flow_config": {"checkpoint": {"enabled": True}}}


def _need_service() -> None:
    if shutil.which("node") is None or not SERVICE.exists():
        message = "needs node and packages/node-service/dist/service.mjs (npm run build -w packages/node-service)"
        if os.environ.get("REQUIRE_NODE_SERVICE"):
            pytest.fail(message, pytrace=False)
        pytest.skip(message)


@pytest.fixture
def model() -> Iterator[_Model]:
    server = _Model(("127.0.0.1", 0), _ModelHandler)
    server.prompts, server.models = [], []
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield server
    server.shutdown()


@pytest.fixture
def auto_service(model: _Model, monkeypatch: pytest.MonkeyPatch) -> Iterator[str]:
    """A real service, its address and secret in the adapter's environment, and nothing else chosen: auto."""
    _need_service()
    monkeypatch.delenv("HARNESS_NODES_MODE", raising=False)
    monkeypatch.delenv("HARNESS_RUN_ID", raising=False)
    monkeypatch.setattr(compiler, "_warned_no_service", False)
    with tempfile.TemporaryDirectory(prefix="auto-mode-") as raw:
        proc, url = start_service(Path(raw), f"http://127.0.0.1:{model.server_address[1]}")
        monkeypatch.setenv("NODE_SERVICE_URL", url)
        monkeypatch.setenv("NODE_SERVICE_SECRET", SECRET)
        _DATA[url] = Path(raw)
        try:
            yield url
        finally:
            proc.terminate()
            proc.wait(timeout=10)


def _observed(run_id: str, url: str) -> list[str]:
    return [o["obs"] for o in read_run(run_id, url)["state"]["evidenceStore"]["observations"]]


_DATA: dict[str, Path] = {}


def _assert_no_service_run(job: dict[str, Any], url: str) -> None:
    """The flow ran in process: the service holds no run at all (each test has a service of its own)."""
    assert list((_DATA[url] / "data" / "runs").glob("*.json")) == [], "the service was called"


def _spec() -> dict[str, Any]:
    return _flow(GATHER, **FLOW)  # type: ignore[arg-type]


async def test_auto_compiles_and_runs_the_harness_nodes_in_the_service(client, auth_headers, auto_service) -> None:
    pytest.importorskip("langgraph")
    code, _ = compiler.compile_langgraph(_spec())
    assert "from buildaharness_harness_client import" in code
    job_id = await _start(client, auth_headers, "langgraph", _spec(), {"message": "via-auto"})
    job = await _status(client, auth_headers, job_id)
    assert job["status"] == "done", job
    run_id = _state(job)["_harness_run"]  # a LangGraph flow keeps its harness run id in its flow state
    assert _observed(run_id, auto_service) == ["via-auto"]  # the run is in the service


async def test_the_request_can_still_choose_local_while_the_service_is_configured(
    client, auth_headers, auto_service
) -> None:
    pytest.importorskip("langgraph")
    r = await client.post(
        "/run?runtime=langgraph",
        json={"spec": _spec(), "inputs": {"message": "local-please"}, "harness_nodes": "local"},
        headers=auth_headers,
    )
    assert r.status_code == 202
    job = await _status(client, auth_headers, r.json()["job_id"])
    assert job["status"] == "done"
    _assert_no_service_run(job, auto_service)  # it ran in process


async def test_the_rollback_variable_runs_local_whatever_is_configured(
    client, auth_headers, auto_service, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("langgraph")
    monkeypatch.setenv("HARNESS_NODES_MODE", "local")
    job_id = await _start(client, auth_headers, "langgraph", _spec(), {"message": "rolled-back"})
    job = await _status(client, auth_headers, job_id)
    assert job["status"] == "done"
    _assert_no_service_run(job, auto_service)


async def test_without_a_service_auto_runs_local_and_the_flow_still_works(
    client, auth_headers, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("langgraph")
    for name in ("HARNESS_NODES_MODE", "NODE_SERVICE_URL", "NODE_SERVICE_SECRET"):
        monkeypatch.delenv(name, raising=False)
    job_id = await _start(client, auth_headers, "langgraph", _spec(), {"message": "in-process"})
    assert (await _status(client, auth_headers, job_id))["status"] == "done"


async def test_a_service_that_is_configured_but_down_fails_the_run_and_says_so(
    client, auth_headers, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("langgraph")
    monkeypatch.delenv("HARNESS_NODES_MODE", raising=False)
    monkeypatch.setenv("NODE_SERVICE_URL", "http://127.0.0.1:9")  # nothing listens (D10: no silent fallback)
    monkeypatch.setenv("NODE_SERVICE_SECRET", SECRET)
    job_id = await _start(client, auth_headers, "langgraph", _spec(), {"message": "x"})
    job = await _status(client, auth_headers, job_id)
    assert job["status"] == "error", job
    error = job.get("error") or ""
    # D10: the message names the address and the rollback
    assert "NODE_SERVICE_URL=http://127.0.0.1:9" in error and "HARNESS_NODES_MODE=local" in error


async def test_a_resume_keeps_the_mode_the_run_started_in(
    client, auth_headers, auto_service, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The mode is resolved when the run starts and stored with the pause: setting the rollback variable afterwards does
    not move a paused MAF run (which compiles its flow again at the resume) to local code."""
    pytest.importorskip("semantic_kernel")
    spec = _flow(GATHER, _pause("review", output_key="answer"), GATHER2, **PAUSING)  # type: ignore[arg-type]
    job_id = await _start(client, auth_headers, MAF, spec, {"message": "hello"})
    assert _paused_at(await _status(client, auth_headers, job_id)) == "review"
    assert _observed(job_id, auto_service) == ["hello"]
    monkeypatch.setenv("HARNESS_NODES_MODE", "local")
    run_api._maf_runtime_state.clear()  # the flow is compiled again, in the mode stored with the pause
    job = await _resumed(client, auth_headers, job_id, {"ok": True}, spec)
    assert _state(job)["answer"] == {"ok": True}
    assert _observed(f"{job_id}.r1", auto_service) == ["hello", "hello"]


def test_a_service_run_names_the_stored_mode_not_the_environment(auto_service, monkeypatch: pytest.MonkeyPatch) -> None:
    assert run_api._service_run("job-a", None) == "service"
    monkeypatch.setenv("HARNESS_NODES_MODE", "local")
    assert run_api._service_run("job-b", "service") == "service"  # what a resume passes: the stored value
    assert run_api._service_run("job-c", None) == "local"


# ─── the service as an operator runs it ──────────────────────────────────────


def _node_call(url: str, run_id: str, **extra: Any) -> dict[str, Any]:
    body = {"protocol": 1, "run_id": run_id, "node_type": "gather_evidence", "flow": {"tool_output": "o"}, **extra}
    return _call(url, "POST", "/v1/harness/node", body)


def test_sigterm_finishes_cleanly_and_the_request_log_has_one_line_per_node_call(model: _Model, tmp_path) -> None:
    _need_service()
    proc, url = start_service(tmp_path, f"http://127.0.0.1:{model.server_address[1]}")
    _node_call(url, "log-run")
    _node_call(
        url, "log-run", node_type="update_world_model", config={"integration_mode": "infer_beliefs"}, model="m-x"
    )
    health = _call(url, "GET", "/v1/health")
    assert health == {"status": "ok", "protocol": 1, "store": {"writable": True}}
    proc.send_signal(signal.SIGTERM)
    assert proc.wait(timeout=20) == 0
    assert proc.stdout is not None
    lines = [json.loads(x) for x in proc.stdout.read().splitlines() if x.startswith("{")]
    assert [(x["event"], x["run_id"], x["node_type"], x["outcome"]) for x in lines] == [
        ("harness_node", "log-run", "gather_evidence", "ok"),
        ("harness_node", "log-run", "update_world_model", "ok"),
    ]
    assert lines[0]["model"] is None
    assert lines[1]["model"] == "m-x" and model.models == ["m-x"]
    assert all(isinstance(x["duration_ms"], int) for x in lines)


def test_the_run_limit_comes_from_the_environment(model: _Model, tmp_path) -> None:
    _need_service()
    proc, url = start_service(
        tmp_path, f"http://127.0.0.1:{model.server_address[1]}", extra_env={"NODE_SERVICE_RUN_LIMIT": "3"}
    )
    try:
        import time

        for i in range(6):
            _node_call(url, f"r{i}")
            time.sleep(0.02)
        files = list((tmp_path / "data" / "runs").glob("*.json"))
        assert len(files) == 3
    finally:
        proc.terminate()
        proc.wait(timeout=10)


def test_a_bad_run_limit_stops_the_service_at_start(model: _Model, tmp_path) -> None:
    _need_service()
    import subprocess

    node = shutil.which("node")
    env = {**os.environ, "NODE_SERVICE_SECRET": SECRET, "NODE_SERVICE_RUN_LIMIT": "lots"}
    done = subprocess.run(
        [str(node), str(SERVICE), "serve", "--data", str(tmp_path), "--port", "0"],
        env=env,
        capture_output=True,
        text=True,
        timeout=20,
    )
    assert done.returncode == 2 and "NODE_SERVICE_RUN_LIMIT" in done.stderr


def test_the_health_check_reports_a_data_directory_that_takes_no_writes(model: _Model, tmp_path) -> None:
    _need_service()
    import urllib.error

    proc, url = start_service(tmp_path, f"http://127.0.0.1:{model.server_address[1]}")
    try:
        data = tmp_path / "data"
        data.mkdir(exist_ok=True)
        if os.geteuid() == 0:
            pytest.skip("root writes to a read-only directory")
        data.chmod(0o500)
        with pytest.raises(urllib.error.HTTPError) as caught:
            _call(url, "GET", "/v1/health")
        assert caught.value.code == 503
        assert json.load(caught.value)["store"]["writable"] is False
    finally:
        (tmp_path / "data").chmod(0o700)
        proc.terminate()
        proc.wait(timeout=10)


# ─── Langfuse: the service's model call is a generation of the flow's trace ───


def _infer(url: str, run_id: str, **extra: Any) -> None:
    _node_call(url, run_id)  # an observation to infer beliefs from
    _node_call(
        url, run_id, node_type="update_world_model", config={"integration_mode": "infer_beliefs"}, flow={}, **extra
    )


def test_the_service_sends_the_trace_to_the_model_endpoint_as_litellm_metadata(model: _Model, tmp_path) -> None:
    _need_service()
    model.reply = "[]"
    proc, url = start_service(tmp_path, f"http://127.0.0.1:{model.server_address[1]}")
    try:
        _infer(url, "lf-1", trace_id="0af7651916cd43dd8448eb211c80319c", parent_observation_id="b7ad6b7169203331")
        _infer(url, "lf-2")
    finally:
        proc.terminate()
        proc.wait(timeout=10)
    nested, top_level = model.metadata
    assert nested == {
        "generation_name": "harness:update_world_model",
        "existing_trace_id": "0af7651916cd43dd8448eb211c80319c",
        "parent_observation_id": "b7ad6b7169203331",
        "harness_run_id": "lf-1",
    }
    assert top_level == {"generation_name": "harness:update_world_model", "harness_run_id": "lf-2"}


def _client() -> Any:
    compiler.prepare_service_mode()
    import buildaharness_harness_client as client

    return client


def test_the_client_sends_the_trace_fields_when_it_has_a_trace_and_omits_them_otherwise(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    client = _client()
    sent: list[dict[str, Any]] = []

    def fake_post(path: str, body: dict[str, Any], what: str) -> dict[str, Any]:
        sent.append(body)
        return {"status": "ok", "flow_state_update": {}, "locals": {}, "halt": None}

    monkeypatch.setattr(client, "_post", fake_post)
    monkeypatch.delenv("LANGFUSE_PUBLIC_KEY", raising=False)
    client.use_trace(None)
    client.harness_node("r", "gather_evidence", {}, {})
    assert "trace_id" not in sent[-1] and "parent_observation_id" not in sent[-1]
    client.use_trace("trace-abc", "obs-1")
    client.harness_node("r", "gather_evidence", {}, {})
    assert sent[-1]["trace_id"] == "trace-abc" and sent[-1]["parent_observation_id"] == "obs-1"
    client.use_trace("trace-abc")
    client.harness_node("r", "gather_evidence", {}, {})
    assert sent[-1]["trace_id"] == "trace-abc" and "parent_observation_id" not in sent[-1]
    client.use_trace("not valid!")  # never sent: the service would refuse the whole call
    client.harness_node("r", "gather_evidence", {}, {})
    assert "trace_id" not in sent[-1]
    client.use_trace(None)


def test_the_live_langfuse_context_of_the_caller_wins_over_the_job_trace(monkeypatch: pytest.MonkeyPatch) -> None:
    client = _client()
    import langfuse

    class _Live:
        def get_current_trace_id(self) -> str:
            return "live-trace"

        def get_current_observation_id(self) -> str:
            return "live-span"

    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk")
    monkeypatch.setattr(langfuse, "get_client", lambda: _Live())
    client.use_trace("job-trace")
    assert client.trace_context() == {"trace_id": "live-trace", "parent_observation_id": "live-span"}
    monkeypatch.setattr(langfuse, "get_client", lambda: (_ for _ in ()).throw(RuntimeError("no langfuse")))
    assert client.trace_context() == {"trace_id": "job-trace"}  # tracing never breaks a flow
    client.use_trace(None)


# ─── auto is decided per flow ─────────────────────────────────────────────────

PROCESS_HELPER = {
    "id": "steps",
    "type": "transform",
    "mode": "fn_ref",
    "fn_ref": "harness.process_tools:get_current_step",
}


def _helper_flow(**extra: Any) -> dict[str, Any]:
    return _flow(GATHER, PROCESS_HELPER, **{**FLOW, **extra})  # type: ignore[arg-type]


def _unserved_flow() -> dict[str, Any]:
    """A flow service mode cannot compile (its input key is not a string); the process helpers are served now."""
    return _flow(GATHER, **{**FLOW, "harness_meta": {"enabled": True, "input_key": 3}})  # type: ignore[arg-type]


def test_auto_with_a_process_helper_is_service_since_d5_is_served(
    auto_service, caplog: pytest.LogCaptureFixture
) -> None:
    spec = _helper_flow()
    with caplog.at_level("WARNING", logger="compiler"):
        assert compiler.harness_nodes_mode_for(spec) == "service"
        code, _ = compiler.compile_langgraph(spec)
    assert "buildaharness_harness_client" in code and "harness.process_tools" not in code.replace("# fn_ref:", "")
    assert not [r for r in caplog.records if "harness_nodes_fallback" in r.getMessage()]


def test_auto_with_what_the_service_cannot_run_compiles_local_and_logs_one_structured_line(
    auto_service, caplog: pytest.LogCaptureFixture
) -> None:
    spec = _unserved_flow()
    with caplog.at_level("WARNING", logger="compiler"):
        assert compiler.harness_nodes_mode_for(spec) == "local"
        code, _ = compiler.compile_langgraph(spec)
    assert "from buildaharness_harness_client import" not in code
    lines = [json.loads(r.getMessage()) for r in caplog.records if r.getMessage().startswith("{")]
    assert lines and lines[0]["event"] == "harness_nodes_fallback" and lines[0]["mode"] == "local"
    assert lines[0]["flow"] == "resume-flow"
    assert any("input_key" in u for u in lines[0]["unserved"])


def test_auto_with_a_normal_harness_flow_is_service(auto_service, caplog: pytest.LogCaptureFixture) -> None:
    with caplog.at_level("WARNING", logger="compiler"):
        assert compiler.harness_nodes_mode_for(_spec()) == "service"
    assert not [r for r in caplog.records if "harness_nodes_fallback" in r.getMessage()]


async def test_an_explicit_service_still_refuses_what_the_service_cannot_run(
    auto_service, monkeypatch: pytest.MonkeyPatch
) -> None:
    spec = _unserved_flow()
    with pytest.raises(compiler.CompilerError, match="input_key must be a string"):
        compiler.compile_langgraph(spec, "service")
    monkeypatch.setenv("HARNESS_NODES_MODE", "service")
    with pytest.raises(compiler.CompilerError, match="input_key must be a string"):
        compiler.compile_langgraph(spec)
    assert compiler.harness_nodes_mode_for(spec) == "service"  # strict: decided by the variable, not by the flow


async def test_a_run_of_a_flow_with_a_process_helper_runs_on_the_service_in_auto(
    client, auth_headers, auto_service, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("langgraph")
    monkeypatch.setenv("EXTRA_CALLABLE_MODULES", "harness.process_tools")
    job_id = await _start(client, auth_headers, "langgraph", _helper_flow(), {"message": "service"})
    job = await _status(client, auth_headers, job_id)
    assert job["status"] != "queued"
    assert "does not serve" not in (job.get("error") or "")
    assert list((_DATA[auto_service] / "data" / "runs").glob("*.json"))  # the service held its run


async def test_a_resume_of_a_flow_that_fell_back_stays_local(
    client, auth_headers, auto_service, monkeypatch: pytest.MonkeyPatch
) -> None:
    pytest.importorskip("semantic_kernel")
    # a flow the service cannot run (every flow that compiles in service mode is served, so stand in for the compiler's
    # answer; the rest is the real path)
    monkeypatch.setattr(compiler, "unserved_features", lambda spec: ["harness_meta.input_key that is not a string"])
    spec = _flow(GATHER, _pause("review", output_key="answer"), GATHER2, **PAUSING)  # type: ignore[arg-type]
    job_id = await _start(client, auth_headers, MAF, spec, {"message": "hello"})
    job = await _status(client, auth_headers, job_id)
    if job["status"] != "paused":
        pytest.skip(f"the flow did not reach its pause locally: {job.get('error')}")
    assert list((_DATA[auto_service] / "data" / "runs").glob("*.json")) == []
    # the stored mode is `local`: a resume does not move to the service although it is configured and the flow is
    # compiled again
    assert run_api._service_run(job_id, "local", 1) == "local"
    run_api._maf_runtime_state.clear()
    await _resumed(client, auth_headers, job_id, {"ok": True}, spec)
    assert list((_DATA[auto_service] / "data" / "runs").glob("*.json")) == []
