"""The real server, built from this repository: `npm run build -w packages/memory` first."""

import os
import shutil
import socket
import subprocess
import time
from pathlib import Path

import pytest

from buildaharness_memory import MemoryClient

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
