"""How a Mastra job ends, with the real runner server: failures are errors, and a resume ends like a run does.

The API tests drive POST /run and /run/{id}/resume against that server. Skipped when mastra-runner is not built
(`npm ci && npm run build` in mastra-runner).
"""

from __future__ import annotations

import json
import os
import socket
import subprocess
import time
import urllib.error
import urllib.request
import uuid
from collections.abc import Iterator

import pytest

import run_api
from compiler import compile_mastra
from tests.test_generated_mastra_maf import RUNNER, RUNNER_BUILT, flow
from tests.test_generated_mastra_state import copy, graph, route, when


@pytest.fixture(scope="module")
def runner() -> Iterator[str]:
    if not RUNNER_BUILT:
        pytest.skip("mastra-runner is not built")
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        port = s.getsockname()[1]
    env = {"PATH": os.environ["PATH"], "MASTRA_RUNNER_PORT": str(port), "MASTRA_EXEC_TIMEOUT_MS": "30000"}
    server = subprocess.Popen(
        ["node", "--experimental-vm-modules", str(RUNNER / "dist" / "server.js")],
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    url = f"http://127.0.0.1:{port}"
    try:
        deadline = time.monotonic() + 30
        while True:
            try:
                call(url, "/health")
                break
            except (urllib.error.URLError, ConnectionError):
                assert server.poll() is None and time.monotonic() < deadline, "the runner did not start"
                time.sleep(0.2)
        yield url
    finally:
        server.terminate()
        server.wait(timeout=10)


def call(url: str, path: str, body: dict | None = None) -> dict:
    data = None if body is None else json.dumps(body).encode()
    request = urllib.request.Request(url + path, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.loads(response.read())


def settled(url: str, job_id: str) -> dict:
    deadline = time.monotonic() + 40
    while (job := call(url, f"/jobs/{job_id}"))["status"] == "running":
        assert time.monotonic() < deadline, job
        time.sleep(0.1)
    return job


def start(url: str, spec: dict, inputs: dict) -> dict:
    job_id = str(uuid.uuid4())
    call(url, "/execute", {"job_id": job_id, "code": compile_mastra(spec)[0], "trigger_data": inputs})
    return settled(url, job_id)


def resume(url: str, job: dict, answer: dict) -> dict:
    call(url, f"/jobs/{job['job_id']}/resume", {"step_id": job["hitl_state"]["node_id"], "resume_data": answer})
    return settled(url, job["job_id"])


# a tool without an implementation throws
BROKEN = {"id": "broken", "type": "tool_invoke", "tool_id": "s"}
TOOLS = {"s": {"tool_ref": "s", "source": "local"}}


def pause(node_id: str, key: str) -> dict:
    return {"id": node_id, "type": "hitl_breakpoint", "output_key": key}


FAILING = {
    "in-a-chain": flow([copy("a", "message", "b"), BROKEN], tools=TOOLS),
    "in-a-branch": graph(
        [route("r", when("$.state.message == 'hi'", "broken"), default="done"), BROKEN],
        "start r broken done",
        tools=TOOLS,
    ),
    "in-parallel": graph(
        [{"id": "fork", "type": "parallel_fork"}, {"id": "join", "type": "parallel_join"}, BROKEN, copy("a", "x", "y")],
        "start fork broken join done",
        "fork a join",
        tools=TOOLS,
    ),
    "with-fail-branch": flow([{**BROKEN, "fail_branch": {"target": "done"}}], tools=TOOLS),
    "in-a-loop": graph(
        [BROKEN, route("check", when("$.state.again == true", "broken"), default="done")],
        "start broken check done",
        "check broken",
        tools=TOOLS,
    ),
}


@pytest.mark.parametrize("shape", FAILING)
def test_a_failed_workflow_is_an_error(shape: str, runner: str) -> None:
    job = start(runner, FAILING[shape], {"message": "hi"})
    assert job["status"] == "error", job
    assert "Implement s tool" in job["error"]
    assert "result" not in job
    assert {"node_id": "broken", "status": "error"}.items() <= next(
        e for e in job["node_events"] if e["status"] == "error" and e["node_id"] == "broken"
    ).items()


def test_a_run_that_fails_after_a_pause_is_an_error(runner: str) -> None:
    job = start(runner, flow([pause("ask", "said"), BROKEN], tools=TOOLS), {"message": "hi"})
    assert job["status"] == "suspended", job
    job = resume(runner, job, {"decision": "go"})
    assert job["status"] == "error", job
    assert "Implement s tool" in job["error"]


def test_a_resumed_run_ends_like_a_run_without_a_pause(runner: str) -> None:
    nodes = [copy("a", "message", "before"), pause("ask", "said"), copy("b", "before", "after")]
    job = start(runner, flow(nodes), {"message": "hi"})
    assert job["status"] == "suspended", job
    assert "_run" not in job
    job = resume(runner, job, {"decision": "yes"})
    assert job["status"] == "done", job
    expected = {"message": "hi", "before": "hi", "said": {"decision": "yes"}, "after": "hi"}
    assert json.loads(job["result"]) == expected


def test_a_pause_inside_a_loop_is_named_and_resumed_each_round(runner: str) -> None:
    nodes = [pause("ask", "said"), route("check", when("$.state.said.decision == 'revise'", "ask"), default="done")]
    spec = graph(nodes, "start ask check done", "check ask")
    job = start(runner, spec, {"message": "hi"})
    for answer in ({"decision": "revise"}, {"decision": "ok"}):
        assert job["status"] == "suspended", job
        assert job["hitl_state"]["node_id"] == "ask"
        job = resume(runner, job, answer)
    assert job["status"] == "done", job
    assert json.loads(job["result"]) == {"message": "hi", "said": {"decision": "ok"}}


# ─── through the API ─────────────────────────────────────────────────────────


@pytest.fixture
def api_runner(runner: str, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(run_api, "MASTRA_RUNNER_URL", runner)
    monkeypatch.setattr(run_api, "MASTRA_POLL_INTERVAL", 0.1)


async def run_job(client, headers: dict, spec: dict) -> dict:
    # the background task runs to a pause or the end before the response is handed over
    r = await client.post("/run?runtime=mastra", json={"spec": spec, "inputs": {"message": "hi"}}, headers=headers)
    assert r.status_code == 202, r.text
    return (await client.get(f"/run/{r.json()['job_id']}", headers=headers)).json()


async def resume_job(client, headers: dict, job: dict, answer: dict) -> dict:
    r = await client.post(f"/run/{job['job_id']}/resume", json={"payload": answer}, headers=headers)
    assert r.status_code == 202, r.text
    return (await client.get(f"/run/{job['job_id']}", headers=headers)).json()


@pytest.mark.asyncio
async def test_api_reports_a_failed_mastra_run(client, auth_headers, api_runner) -> None:
    job = await run_job(client, auth_headers, FAILING["in-a-chain"])
    assert job["status"] == "error", job
    assert "Implement s tool" in job["error"]


@pytest.mark.asyncio
async def test_api_resume_stores_the_state_and_each_event_once(client, auth_headers, api_runner) -> None:
    job = await run_job(client, auth_headers, flow([pause("ask", "said"), copy("b", "message", "after")]))
    assert job["status"] == "paused", job
    job = await resume_job(client, auth_headers, job, {"decision": "yes"})
    assert job["status"] == "done", job
    assert json.loads(job["result"]) == {"message": "hi", "said": {"decision": "yes"}, "after": "hi"}
    done = [e["ts"] for e in job["node_events"] if e["node_id"] == "ask" and e["status"] == "done"]
    assert len(done) == len(set(done)), job["node_events"]


@pytest.mark.asyncio
async def test_api_resume_that_loses_the_runner_job_is_an_error(
    client, auth_headers, api_runner, monkeypatch: pytest.MonkeyPatch
) -> None:
    job = await run_job(client, auth_headers, flow([pause("ask", "said")]))
    assert job["status"] == "paused", job
    real = run_api._httpx.AsyncClient

    class Forgets(real):  # type: ignore[valid-type,misc]
        """The runner takes the resume and then no longer knows the job."""

        resumed = False

        async def post(self, url, **kwargs):
            Forgets.resumed = True
            return await super().post(url, **kwargs)

        async def get(self, url, **kwargs):
            return await super().get(url + "-gone" if Forgets.resumed else url, **kwargs)

    monkeypatch.setattr(run_api._httpx, "AsyncClient", Forgets)
    r = await client.post(f"/run/{job['job_id']}/resume", json={"payload": {}}, headers=auth_headers)
    assert r.status_code == 202, r.text
    monkeypatch.setattr(run_api._httpx, "AsyncClient", real)
    job = (await client.get(f"/run/{job['job_id']}", headers=auth_headers)).json()
    assert job["status"] == "error", job
    assert "poll error" in job["error"]
