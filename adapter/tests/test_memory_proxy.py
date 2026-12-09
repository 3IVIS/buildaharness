"""The /memory/* proxy: the only path (the Python memory twin was deleted on 2026-12-09). The adapter authenticates the
caller and forwards each request to the TypeScript service (packages/memory-service).

Groups:

1. Proxy mechanics against a recording fake upstream (headers, query string, body, trailing slash, failure modes, the
   missing-key behaviour and the startup message). No node needed.
2. The language-neutral REST case file (spec/memory-rest-cases.json), all of it, run through the Python app with the
   proxy against the real TypeScript service (``packages/memory-service/dist/server.mjs`` in a subprocess on an
   ephemeral loopback port).
3. (test_memory_proxy_api.py) every test of ``memory_api_suite.py`` (the old router's own suite, unchanged), run
   through the same proxy.

Needs node and the built service (``npm run build -w packages/memory-service``) for groups 2 and 3. Without them they
are skipped with that reason, unless ``MEMORY_PROXY_REQUIRED=1`` (set in CI), when a missing service is a failure.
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
    monkeypatch.delenv("MEMORY_BACKEND", raising=False)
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


async def test_proxy_forwards_without_any_backend_setting(client, auth_headers, upstream, monkeypatch):
    """There is nothing to choose: no MEMORY_BACKEND, only the key and the URL."""
    monkeypatch.delenv("MEMORY_BACKEND", raising=False)
    monkeypatch.setenv("MEMORY_SERVICE_URL", upstream.url)
    monkeypatch.setenv("MEMORY_SERVICE_KEY", "k-fake")
    r = await client.get("/memory/status", headers=auth_headers)
    assert r.status_code == 218 and r.json() == {"from": "upstream"}
    assert upstream.requests[0]["headers"]["x-memory-service-key"] == "k-fake"


@pytest.mark.parametrize("value", ["python", "PYTHON", "ts", "auto", ""])
async def test_memory_backend_is_ignored(client, auth_headers, upstream, monkeypatch, value):
    """The old switch no longer routes anywhere: whatever it says, the request goes to the service."""
    monkeypatch.setenv("MEMORY_BACKEND", value)
    monkeypatch.setenv("MEMORY_SERVICE_URL", upstream.url)
    monkeypatch.setenv("MEMORY_SERVICE_KEY", "k")
    r = await client.get("/memory/status", headers=auth_headers)
    assert r.status_code == 218 and len(upstream.requests) == 1


async def test_no_key_is_a_clear_503_and_the_service_is_never_called(client, auth_headers, upstream, monkeypatch):
    monkeypatch.setenv("MEMORY_SERVICE_URL", upstream.url)
    monkeypatch.delenv("MEMORY_SERVICE_KEY", raising=False)
    for method, path in [("GET", "/memory/status"), ("POST", "/memory/off"), ("GET", "/memory/nope")]:
        r = await client.request(method, path, headers=auth_headers)
        assert r.status_code == 503, (method, path)
        assert r.json()["detail"] == "memory service is not configured (MEMORY_SERVICE_KEY)"
    assert upstream.requests == []
    # the rest of the API does not care
    assert (await client.get("/auth/me", headers=auth_headers)).status_code == 200


def test_startup_says_what_is_missing(monkeypatch, caplog):
    import memory_api

    monkeypatch.delenv("MEMORY_SERVICE_KEY", raising=False)
    monkeypatch.setenv("MEMORY_BACKEND", "python")
    with caplog.at_level("WARNING", logger="memory_api"):
        memory_api.check_memory_config()
    errors = [r for r in caplog.records if r.levelname == "ERROR"]
    warnings = [r for r in caplog.records if r.levelname == "WARNING"]
    assert len(errors) == 1 and "MEMORY_SERVICE_KEY is not set" in errors[0].getMessage()
    assert len(warnings) == 1 and "MEMORY_BACKEND=python is ignored" in warnings[0].getMessage()

    caplog.clear()
    monkeypatch.setenv("MEMORY_SERVICE_KEY", "k")
    monkeypatch.delenv("MEMORY_BACKEND")
    with caplog.at_level("WARNING", logger="memory_api"):
        memory_api.check_memory_config()
    assert caplog.records == []


# ── 2. the REST case file through the proxy ──────────────────────────────────────────────────────────────


@pytest.mark.parametrize("case", _SPEC["cases"], ids=[c["id"] for c in _SPEC["cases"]])
async def test_rest_case_through_proxy(case, farm, monkeypatch, client):
    monkeypatch.setenv("TESTING", "true")
    for name in FLAG_ENV:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.delenv("MEMORY_BACKEND", raising=False)
    monkeypatch.setenv("MEMORY_SERVICE_KEY", SERVICE_KEY)
    monkeypatch.setenv("MEMORY_SERVICE_URL", farm.url_for(case.get("env", {})))
    failures = await _run_case(case, client)
    assert not failures, "\n".join(failures)
