"""The /memory/* proxy path: ``MEMORY_BACKEND=ts`` forwards to the TypeScript service (packages/memory-service).

Three groups:

1. Proxy mechanics against a recording fake upstream (headers, query string, body, trailing slash, failure modes, and
   that the default backend never calls out). No node needed.
2. The language-neutral REST case file (spec/memory-rest-cases.json), all of it, run through the Python app with the
   proxy on, against the real TypeScript service (``packages/memory-service/dist/server.mjs`` in a subprocess on an
   ephemeral loopback port). Each case expects the TypeScript answer where the file records a divergence.
3. (test_memory_proxy_api.py) every test of ``test_memory_api.py``, run through the same proxy.

Needs node and the built service (``npm run build -w packages/memory-service``). Without them groups 2 and 3 are
skipped with that reason, unless ``MEMORY_PROXY_REQUIRED=1`` (set in CI), when a missing service is a failure.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

from harness.agent_memory.store_sql import SqlMemoryStore
from tests.test_memory_rest_cases import _SPEC, FLAG_ENV, _run_case

ROOT = Path(__file__).resolve().parents[2]
SERVER = ROOT / "packages" / "memory-service" / "dist" / "server.mjs"
SERVICE_KEY = "proxy-test-key-0123456789"
REQUIRED = os.environ.get("MEMORY_PROXY_REQUIRED") == "1"


# ── a TypeScript service per environment ─────────────────────────────────────────────────────────────────


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _unavailable() -> str | None:
    if shutil.which("node") is None:
        return "node is not on PATH"
    if not SERVER.exists():
        return f"{SERVER.relative_to(ROOT)} is not built (npm run build -w packages/memory-service)"
    return None


class ServiceFarm:
    """Starts ``dist/server.mjs`` (in-memory store) once per distinct flag environment and stops them all at the end."""

    def __init__(self) -> None:
        self.procs: dict[tuple[tuple[str, str], ...], tuple[subprocess.Popen[bytes], str]] = {}

    def url_for(self, env: dict[str, str]) -> str:
        why = _unavailable()
        if why:
            if REQUIRED:
                pytest.fail(f"MEMORY_PROXY_REQUIRED=1 but {why}")
            pytest.skip(why)
        flags = tuple(sorted((k, v) for k, v in env.items() if k in FLAG_ENV))
        if flags in self.procs and self.procs[flags][0].poll() is None:
            return self.procs[flags][1]
        port = _free_port()
        child_env = {k: v for k, v in os.environ.items() if k not in FLAG_ENV}
        child_env.update(dict(flags))
        child_env.update(MEMORY_STORE="memory", MEMORY_SERVICE_KEY=SERVICE_KEY, PORT=str(port), HOST="127.0.0.1")
        proc = subprocess.Popen(["node", str(SERVER)], env=child_env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        deadline = time.time() + 20
        while time.time() < deadline:
            if proc.poll() is not None:
                out = proc.stdout.read().decode() if proc.stdout else ""
                pytest.fail(f"memory service exited at start: {out[:500]}")
            try:
                with socket.create_connection(("127.0.0.1", port), timeout=0.2):
                    break
            except OSError:
                time.sleep(0.05)
        else:
            proc.kill()
            pytest.fail("memory service did not listen within 20s")
        url = f"http://127.0.0.1:{port}"
        self.procs[flags] = (proc, url)
        return url

    def close(self) -> None:
        for proc, _ in self.procs.values():
            proc.terminate()
        for proc, _ in self.procs.values():
            try:
                proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                proc.kill()
        self.procs.clear()


@pytest.fixture(scope="module")
def farm():
    f = ServiceFarm()
    yield f
    f.close()


# ── 1. proxy mechanics against a fake upstream ───────────────────────────────────────────────────────────


class _Upstream:
    def __init__(self) -> None:
        self.requests: list[dict[str, Any]] = []
        outer = self

        class Handler(BaseHTTPRequestHandler):
            def _do(self) -> None:
                n = int(self.headers.get("content-length") or 0)
                outer.requests.append(
                    {
                        "method": self.command,
                        "target": self.path,
                        "headers": {k.lower(): v for k, v in self.headers.items()},
                        "body": self.rfile.read(n),
                    }
                )
                data = json.dumps({"from": "upstream"}).encode()
                self.send_response(218)
                self.send_header("content-type", "application/json")
                self.send_header("content-length", str(len(data)))
                self.end_headers()
                self.wfile.write(data)

            do_GET = do_POST = do_PUT = do_DELETE = do_PATCH = _do

            def log_message(self, *a: Any) -> None:
                pass

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.url = f"http://127.0.0.1:{self.server.server_address[1]}"
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    def close(self) -> None:
        self.server.shutdown()
        self.server.server_close()


@pytest.fixture
def upstream():
    u = _Upstream()
    yield u
    u.close()


@pytest.fixture
def ts_backend(monkeypatch, upstream):
    monkeypatch.setenv("TESTING", "true")
    monkeypatch.setenv("MEMORY_BACKEND", "ts")
    monkeypatch.setenv("MEMORY_SERVICE_URL", upstream.url)
    monkeypatch.setenv("MEMORY_SERVICE_KEY", "k-fake")
    return upstream


async def test_proxy_forwards_method_path_query_body_and_owner(client, auth_headers, ts_backend):
    body = {"candidates": [{"text": "x"}]}
    r = await client.post(
        "/memory/facts", params={"project": "p1", "session_id": "s 2"}, json=body, headers=auth_headers
    )
    assert r.status_code == 218 and r.json() == {"from": "upstream"}  # status and body come from the service
    (seen,) = ts_backend.requests
    assert seen["method"] == "POST"
    assert seen["target"] == "/memory/facts?project=p1&session_id=s+2"
    assert json.loads(seen["body"]) == body
    assert seen["headers"]["x-memory-service-key"] == "k-fake"
    assert re.fullmatch(r"[0-9a-f-]{36}:[0-9a-f-]{36}", seen["headers"]["x-memory-owner"])
    assert "authorization" not in seen["headers"]  # the token never leaves Python


async def test_proxy_owner_is_org_and_user(client, auth_headers, ts_backend):
    await client.get("/memory/status", headers=auth_headers)
    created = await client.post("/orgs", json={"name": "Second org"}, headers=auth_headers)
    await client.get("/memory/status", headers={**auth_headers, "X-Org-ID": created.json()["id"]})
    first, second = (r["headers"]["x-memory-owner"] for r in ts_backend.requests)
    assert first.split(":")[1] == second.split(":")[1] and first.split(":")[0] != second.split(":")[0]
    assert second.split(":")[0] == created.json()["id"]
    assert "x-org-id" not in ts_backend.requests[1]["headers"]


@pytest.mark.parametrize(
    "method,path",
    [
        ("GET", "/memory/facts"),
        ("DELETE", "/memory/facts/3"),
        ("POST", "/memory/pending/0/confirm"),
        ("POST", "/memory/history/2/undo"),
        ("POST", "/memory/off"),
    ],
)
async def test_proxy_authenticates_known_routes_first(client, ts_backend, method, path):
    r = await client.request(method, path)
    assert r.status_code in (401, 403)
    r = await client.request(method, path, headers={"Authorization": "Bearer garbage"})
    assert r.status_code in (401, 403)
    assert ts_backend.requests == []  # nothing reached the service


async def test_proxy_unknown_path_and_wrong_method_go_unauthenticated_for_the_service_to_answer(client, ts_backend):
    for method, path in [("GET", "/memory/nope"), ("PUT", "/memory/facts"), ("GET", "/memory"), ("GET", "/memory/")]:
        assert (await client.request(method, path)).status_code == 218
    assert [("x-memory-owner" in r["headers"]) for r in ts_backend.requests] == [False] * 4
    assert [r["target"] for r in ts_backend.requests] == ["/memory/nope", "/memory/facts", "/memory", "/memory/"]


async def test_proxy_trailing_slash_redirects_like_fastapi(client, auth_headers, ts_backend):
    r = await client.get("/memory/facts/", params={"project": "p"}, headers=auth_headers)
    assert r.status_code == 307 and r.headers["location"] == "/memory/facts?project=p"
    assert ts_backend.requests == []


async def test_proxy_needs_a_service_key(client, auth_headers, ts_backend, monkeypatch):
    monkeypatch.delenv("MEMORY_SERVICE_KEY")
    r = await client.get("/memory/status", headers=auth_headers)
    assert r.status_code == 503 and "MEMORY_SERVICE_KEY" in r.json()["detail"]


async def test_proxy_reports_an_unreachable_service_as_502(client, auth_headers, ts_backend, monkeypatch):
    monkeypatch.setenv("MEMORY_SERVICE_URL", f"http://127.0.0.1:{_free_port()}")
    r = await client.get("/memory/status", headers=auth_headers)
    assert r.status_code == 502 and r.json() == {"detail": "memory service unavailable"}


@pytest.mark.parametrize("value", [None, "python", "", "PYTHON", "nonsense"])
async def test_default_backend_never_calls_the_service(client, auth_headers, db_engine, upstream, monkeypatch, value):
    await SqlMemoryStore(db_engine).create_all()
    monkeypatch.setenv("TESTING", "true")
    monkeypatch.setenv("MEMORY_SERVICE_URL", upstream.url)
    monkeypatch.setenv("MEMORY_SERVICE_KEY", "k")
    if value is None:
        monkeypatch.delenv("MEMORY_BACKEND", raising=False)
    else:
        monkeypatch.setenv("MEMORY_BACKEND", value)
    r = await client.get("/memory/status", headers=auth_headers)
    assert r.status_code == 200 and r.json()["off"] is False
    assert upstream.requests == []


# ── 2. the REST case file through the proxy ──────────────────────────────────────────────────────────────


def _as_typescript(step: dict[str, Any]) -> dict[str, Any]:
    """A divergence case pins one expectation per implementation; through the proxy the TypeScript one applies."""
    out = dict(step)
    if "parallel" in out:
        out["parallel"] = [_as_typescript(s) for s in out["parallel"]]
    elif "typescript" in out.get("expect", {}):
        out["expect"] = out["expect"]["typescript"]
    return out


@pytest.mark.parametrize("case", _SPEC["cases"], ids=[c["id"] for c in _SPEC["cases"]])
async def test_rest_case_through_proxy(case, farm, monkeypatch, client, db_engine):
    monkeypatch.setenv("TESTING", "true")
    for name in FLAG_ENV:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("MEMORY_BACKEND", "ts")
    monkeypatch.setenv("MEMORY_SERVICE_KEY", SERVICE_KEY)
    monkeypatch.setenv("MEMORY_SERVICE_URL", farm.url_for(case.get("env", {})))
    ts_case = {**case, "steps": [_as_typescript(s) for s in case["steps"]]}
    failures = await _run_case(ts_case, client)
    assert not failures, "\n".join(failures)
