"""Against the real server: `npm run build -w packages/memory` first."""

import os
import shutil
import socket
import subprocess
import time
from pathlib import Path

import pytest

from buildaharness_memory import MemoryClient, MemoryServerError

CLI = Path(__file__).resolve().parents[3] / "packages/memory/dist/server/cli.js"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


@pytest.fixture(scope="module")
def server(tmp_path_factory):
    if not CLI.exists() or not shutil.which("node"):
        if os.environ.get("MEMORY_SERVER_REQUIRED"):
            pytest.fail("the server is not built")
        pytest.skip("the server is not built")
    folder = tmp_path_factory.mktemp("memory")
    env = {**os.environ, "MEMORY_STORE": str(folder / "memory.db"), "MEMORY_TOKENS": str(folder / "tokens.json")}
    for name in ("MEMORY_MODEL_URL", "MEMORY_MODEL", "MEMORY_ANTHROPIC_MODEL"):
        env.pop(name, None)

    def token(*args):
        return subprocess.run(["node", str(CLI), "token", *args], env=env, capture_output=True, text=True, check=True).stdout.strip()

    host = token("--kind", "host", "--user", "alice")
    agent = token("--kind", "agent", "--user", "alice", "--agent", "bot")
    port = free_port()
    process = subprocess.Popen(["node", str(CLI), "serve", "--port", str(port)], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            socket.create_connection(("127.0.0.1", port), timeout=0.2).close()
            break
        except OSError:
            time.sleep(0.1)
    yield MemoryClient(url, host), MemoryClient(url, agent)
    process.terminate()
    process.wait(timeout=10)


def test_round_trip(server):
    host, _ = server
    added = host.add("I live in Gdansk", userId="alice", runId="c1", facts=[{"claim": "lives in Gdansk"}])
    memory_id = added["results"][0]["id"]
    assert "lives in Gdansk" in host.build_context("Gdansk", {"userId": "alice", "runId": "c2"})
    assert host.get(memory_id, "alice")["strength"] == "established"
    assert host.why(memory_id, "alice")["entries"][0]["text"] == "I live in Gdansk"
    assert [c["reason"] for c in host.history(memory_id, "alice")] == ["added"]
    assert host.update(memory_id, "alice", "lives in Oslo")["memory"] == "lives in Oslo"
    host.record_action("alice", {"tool": "send", "summary": "sent it", "outcome": "succeeded", "observedBy": "runtime"}, runId="c1")
    assert [e["kind"] for e in host.timeline("alice", runId="c1")["results"]] == ["message", "action"]
    assert host.export("alice")["memories"][0]["id"] == memory_id
    host.delete(memory_id, "alice", erase=True)
    assert host.get_all("alice")["results"] == []


def test_agent_waits_and_the_person_decides(server):
    host, agent = server
    proposed = agent.propose("likes tea", userId="alice")["results"][0]
    assert proposed["status"] == "waiting"
    with pytest.raises(MemoryServerError) as refused:
        agent.confirm(proposed["id"], "alice")
    assert refused.value.status == 403
    assert [m["id"] for m in host.pending("alice")["results"]] == [proposed["id"]]
    assert host.confirm(proposed["id"], "alice")["status"] == "active"


def test_another_user_is_refused(server):
    host, _ = server
    with pytest.raises(MemoryServerError) as refused:
        host.get_all("bob")
    assert refused.value.status == 403
