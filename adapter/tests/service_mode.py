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


def current_run_id() -> str:
    """The run the calling context is in, as the client keeps it."""
    import buildaharness_harness_client as client

    return client.harness_run_id(None, create=False)
