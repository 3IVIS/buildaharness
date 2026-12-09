"""Service mode for the adapter's test suites (proof 2 of the Python to TypeScript conversion).

``HARNESS_NODES_MODE=service pytest ...`` runs the suites that compile and run flows with harness canvas nodes in
compiler mode ``harnessNodes: 'service'``: the compiler default of ``adapter/compiler.py`` is read from that
variable, so every ``compile_langgraph``/``compile_crewai``/``compile_maf`` of a test produces code that calls a REAL
node service process (``packages/node-service/dist/service.mjs``, started once for the session) through the
standard-library client.

While the session runs, the Python ``harness`` package is un-importable *for the generated code and the client*: an
import hook refuses ``harness`` and ``harness.*`` when the importing module is code that was exec()'d without a
module name (every generated flow) or the client itself. The tests' own modules and the adapter keep importing it,
since they build fixtures with it; only the code that has to run without it is cut off, which is what a flow
exported without the harness package sees.

A test that cannot be asserted in this mode carries ``@pytest.mark.local_only("Dn: reason")``; ``Dn`` is a row of
``docs/service-mode-differences.md`` (a test checks that every id used is in the ledger).
"""

from __future__ import annotations

import http.server
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from tests.exports.harness_blocker import CLIENT_MODULE, HarnessBlocker

ROOT = Path(__file__).resolve().parents[2]
SERVICE = ROOT / "packages" / "node-service" / "dist" / "service.mjs"
CLIENT_DIR = ROOT / "packages" / "compiler" / "python"
LEDGER = ROOT / "docs" / "service-mode-differences.md"
SECRET = "service-mode-proof-secret-0123456789"

# HARNESS_ABSENT=1: the whole `harness` package is un-importable (conftest.py puts None in sys.modules before anything
# is imported, so the adapter and the tests lose it too) and the mode is the DEFAULT (`auto`: HARNESS_NODES_MODE is not
# set), which picks service because the session's node service is configured. The service-mode branches of the tests
# apply; whatever cannot run without the package fails there, and that list is docs/service-mode-differences.md D12.
ABSENT = bool(os.environ.get("HARNESS_ABSENT"))
SERVICE_MODE = os.environ.get("HARNESS_NODES_MODE") == "service" or ABSENT
# HARNESS_ABSENT=1 (docs/service-mode-differences.md, D12): the files that cannot be collected without the Python
# harness package, and why (each still needs local mode, or the package as a fixture library).
# tests/test_service_mode_ledger.py checks that every file here really imports it.
ABSENT_NEEDS_HARNESS = {
    "test_generated_harness_export.py": "fixture library: seeds and reads state with Belief, Contradiction, "
    "Evidence, Task and the 13 structures of RunMirror (its flows run in service mode; proof 2 runs it with the "
    "generated code cut off)",
    "test_harness_compiled_nodes_on_runtime_state.py": "D3: runs the LOCAL node code text on Python state "
    "(harness.runtime.HarnessRuntime); the thing it tests is local mode",
    "test_harness_e2e.py": "tests the Python harness runtime and loop itself (not generated code)",
    "test_harness_service_mode.py": "proof 1: compares the service with the Python capture of the same cases",
}


_CLIENT_MODULE = CLIENT_MODULE


class _Model(http.server.ThreadingHTTPServer):
    reply: str | None = None
    respond: Any = None  # prompt -> reply text, when the reply depends on the prompt
    prompts: list[str]
    models: list[str]
    metadata: list[Any]  # the request metadata of each call (LiteLLM's Langfuse keys), None when absent


class _ModelHandler(http.server.BaseHTTPRequestHandler):
    server: _Model

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        self.server.prompts.append(body["messages"][0]["content"])
        self.server.models.append(body["model"])
        self.server.__dict__.setdefault("metadata", []).append(body.get("metadata"))
        if self.server.respond is not None:
            self.server.reply = self.server.respond(body["messages"][0]["content"])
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


class ServiceSession:
    """The running service of the session, and the fake model it asks."""

    def __init__(self, url: str, model: _Model, blocker: HarnessBlocker) -> None:
        self.url = url
        self.model = model
        self.blocker = blocker
        self.proc: subprocess.Popen[str] | None = None
        self.tmp: Path | None = None


def start_service(
    tmp: Path, model_url: str, port: int = 0, extra_env: dict[str, str] | None = None
) -> tuple[subprocess.Popen[str], str]:
    node = shutil.which("node")
    args = [str(node), str(SERVICE), "serve", "--data", str(tmp / "data"), "--port", str(port)]
    env = {**os.environ, "NODE_SERVICE_SECRET": SECRET, "NODE_SERVICE_MODEL_URL": model_url, **(extra_env or {})}
    proc = subprocess.Popen(args, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, env=env)
    assert proc.stdout is not None
    line = proc.stdout.readline()
    found = re.search(r"listening on (http://\S+)", line)
    if not found:
        proc.kill()
        raise AssertionError(f"the node service did not start: {line!r}")
    return proc, found.group(1)


@pytest.fixture(scope="session", autouse=True)
def service_mode_session() -> Iterator[ServiceSession | None]:
    """In service mode: a real node service, its address and secret in the environment, `harness` cut off."""
    if not SERVICE_MODE:
        yield None
        return
    if shutil.which("node") is None or not SERVICE.exists():
        message = "service mode needs node and packages/node-service/dist/service.mjs (npm run build -w node-service)"
        if os.environ.get("REQUIRE_NODE_SERVICE"):
            pytest.fail(message, pytrace=False)
        pytest.skip(message)
    model = _Model(("127.0.0.1", 0), _ModelHandler)
    model.prompts, model.models = [], []
    threading.Thread(target=model.serve_forever, daemon=True).start()
    saved = {k: os.environ.get(k) for k in ("NODE_SERVICE_URL", "NODE_SERVICE_SECRET", "HARNESS_RUN_ID")}
    with tempfile.TemporaryDirectory(prefix="service-mode-proof-") as raw:
        proc, url = start_service(Path(raw), f"http://127.0.0.1:{model.server_address[1]}")
        os.environ["NODE_SERVICE_URL"] = url
        os.environ["NODE_SERVICE_SECRET"] = SECRET
        os.environ.pop("HARNESS_RUN_ID", None)
        if str(CLIENT_DIR) not in sys.path:
            sys.path.append(str(CLIENT_DIR))
        # a client loaded earlier (by a test that imports it with the harness package in reach) would keep the
        # in-process
        # classes: the generated code gets a fresh one, loaded with `harness` cut off
        sys.modules.pop(_CLIENT_MODULE, None)
        blocker = HarnessBlocker()
        blocker.install()
        session = ServiceSession(url, model, blocker)
        session.proc, session.tmp = proc, Path(raw)
        global _SESSION
        _SESSION = session
        try:
            yield session
        finally:
            _SESSION = None
            proc = session.proc
            blocker.remove()
            sys.modules.pop(_CLIENT_MODULE, None)
            proc.terminate()
            proc.wait(timeout=10)
            model.shutdown()
            for key, value in saved.items():
                if value is None:
                    os.environ.pop(key, None)
                else:
                    os.environ[key] = value


_SESSION: ServiceSession | None = None


def restart_service() -> None:
    """Stops the service and starts it again on the same port and data directory (a run is read back from files)."""
    session = _SESSION
    assert session is not None and session.proc is not None and session.tmp is not None
    port = int(session.url.rsplit(":", 1)[1])
    session.proc.terminate()
    session.proc.wait(timeout=10)
    session.proc, url = start_service(session.tmp, f"http://127.0.0.1:{session.model.server_address[1]}", port)
    assert url == session.url


@pytest.fixture
def service(service_mode_session: ServiceSession | None) -> ServiceSession:
    if service_mode_session is None:
        pytest.skip("not in service mode (HARNESS_NODES_MODE=service)")
    return service_mode_session


def ledger_ids() -> set[str]:
    text = LEDGER.read_text(encoding="utf-8") if LEDGER.exists() else ""
    return set(re.findall(r"^\|\s*(D\d+)\s*\|", text, re.M))


def apply_local_only(items: list[pytest.Item]) -> None:
    """In service mode a `local_only` test is skipped with its ledger reason."""
    if not SERVICE_MODE:
        return
    for item in items:
        mark = item.get_closest_marker("local_only")
        if mark is not None:
            item.add_marker(pytest.mark.skip(reason=f"service mode difference {mark.args[0]}"))


# ─── The state of a run, as the tests seed it and read it ────────────────────

# the structures of a serialized run (packages/harness/src/canvas-nodes/serialize.ts): attribute -> key in `state`
_STRUCTURES = {
    "world_model": "worldModel",
    "caller_state": "callerState",
    "control_state": "controlState",
    "diagnostics": "diagnostics",
    "task_graph": "taskGraph",
    "output_contract": "outputContract",
    "evidence_store": "evidenceStore",
    "hypothesis_set": "hypothesisSet",
    "memory_state": "memoryState",
    "strategy_state": "strategyState",
    "failure_diagnostics": "failureDiagnostics",
    "belief_dep_graph": "beliefDepGraph",
}


def _call(url: str, method: str, path: str, body: dict[str, Any] | None = None) -> dict[str, Any]:
    import urllib.request

    request = urllib.request.Request(
        url + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": f"Bearer {SECRET}", "Content-Type": "application/json"},
        method=method,
    )
    with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=60) as response:
        return json.load(response)  # type: ignore[no-any-return]


def read_run(run_id: str, url: str | None = None) -> dict[str, Any]:
    """The serialized run the service holds (GET /v1/harness/runs/<id>)."""
    return _call(url or os.environ["NODE_SERVICE_URL"], "GET", f"/v1/harness/runs/{run_id}")["run"]


class _ToolManifest:
    """What the tests ask of the tool manifest of a run the service holds."""

    def __init__(self, data: dict[str, Any]) -> None:
        self.entries = data.get("entries", {})

    def all_tools(self) -> list[str]:
        return sorted(self.entries)

    def to_dict(self) -> dict[str, Any]:
        return {"entries": self.entries}


class RunMirror:
    """A Python ``HarnessRunState`` that stands for a run in the node service, so that a test written against the
    in-process state (seed it, run the flow, read what the nodes did) asserts the same thing against the service.

    ``harness`` is a real ``harness.state_store.HarnessRunState`` built as the generated code's preamble builds it.
    ``before_run`` sends it to the service when the test changed it (``replace``), ``after_run`` reads the service's run
    back into the same object (the 13 structures through their ``from_dict``). The per-structure dicts have the shape of
    the TS schemas (test_harness_ts_state_shapes.py), which is what makes this exact. Not the generated code's concern:
    a flow never sees the mirror, it talks to the service only.
    """

    def __init__(self, url: str) -> None:
        from harness.runtime import build_harness_run_state

        self.url = url
        self.run_id = "mirror-" + os.urandom(8).hex()
        self.harness: Any = build_harness_run_state(self.run_id)
        self._seen = self._structures()

    def _structures(self) -> dict[str, Any]:
        return {name: getattr(self.harness, name).to_dict() for name in _STRUCTURES}

    def _serialized(self) -> dict[str, Any]:
        h = self.harness
        return {
            "format": 1,
            "run_id": self.run_id,
            "state": {key: getattr(h, name).to_dict() for name, key in _STRUCTURES.items()},
            "tool_manifest": h.tool_manifest.to_dict() if h.tool_manifest is not None else None,
            "pending_reviewer_verdict": h.pending_reviewer_verdict.to_dict() if h.pending_reviewer_verdict else None,
            "process_concept_id": h.process_concept_id,
            "experience_store": None,
        }

    def before_run(self) -> None:
        """Pins the run id for the generated code, and sends the seeded state (only when the test seeded something)."""
        os.environ["HARNESS_RUN_ID"] = self.run_id
        if self._structures() != self._seen or self.harness.process_concept_id:
            _call(
                self.url,
                "POST",
                "/v1/harness/runs",
                {"protocol": 1, "run_id": self.run_id, "run": self._serialized(), "replace": True},
            )
            self._seen = self._structures()

    def after_run(self) -> None:
        os.environ.pop("HARNESS_RUN_ID", None)
        try:
            run = read_run(self.run_id, self.url)
        except Exception:  # the flow stopped before any node ran: there is no run to read
            return
        load_run(self.harness, run)
        self._seen = self._structures()


def load_run(harness: Any, run: dict[str, Any]) -> None:
    """Reads a serialized run into a ``HarnessRunState`` (the 13 structures through their ``from_dict``)."""
    from harness.state_store import _deserialise_reviewer_verdict

    for name, key in _STRUCTURES.items():
        if run["state"].get(key) is not None:
            setattr(harness, name, type(getattr(harness, name)).from_dict(run["state"][key]))
    harness.pending_reviewer_verdict = _deserialise_reviewer_verdict(run.get("pending_reviewer_verdict"))
    harness.process_concept_id = run.get("process_concept_id")
    manifest = run.get("tool_manifest")
    harness.tool_manifest = _ToolManifest(manifest) if manifest else None


def state_of(run_id: str) -> Any:
    """The harness state of a run in the node service, as a ``HarnessRunState`` (`harness_state(run_id)` locally)."""
    from harness.runtime import build_harness_run_state

    harness = build_harness_run_state(run_id)
    load_run(harness, read_run(run_id))
    return harness


class LazyRun:
    """A run of the service whose state is read when a test asks, after the runs it compares have all ended."""

    def __init__(self, run_id: str) -> None:
        self.run_id = run_id

    def __getattr__(self, name: str) -> Any:
        return getattr(state_of(self.run_id), name)


def current_run_id() -> str:
    """The run the calling context is in, as the client keeps it."""
    import buildaharness_harness_client as client

    return client.harness_run_id(None, create=False)
