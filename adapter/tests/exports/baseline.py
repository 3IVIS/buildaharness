"""The export baseline: one case per node type, run in each runtime, with a check of what the node is meant to do.

Outcomes: "pass" (the behaviour happened), "weak" (a lesser, stated property holds), "fail".
spec/node-support.json records the expected outcome of every case; test_export_baseline.py compares.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
from collections.abc import Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent
ADAPTER = HERE.parents[1]
FLOWS = HERE.parents[2] / "packages" / "compiler" / "fixtures" / "flows"
RUNTIMES = ("langgraph", "crewai", "mastra", "microsoft_agent_framework")
REPLY = "SCRIPTED-REPLY"


@dataclass
class Run:
    status: str
    output: str = ""
    error: str = ""
    requests: list[dict] = field(default_factory=list)

    def sent(self, *texts: str) -> bool:
        """One model request held all of these texts."""
        return any(all(t in json.dumps(r.get("messages", [])) for t in texts) for r in self.requests)

    def opens_with(self, text: str) -> bool:
        """Some request's first message (the speaker's instructions) holds this text."""
        return any(text in json.dumps(r.get("messages", [])[:1]) for r in self.requests)


def _ok(condition: bool) -> str:
    return "pass" if condition else "fail"


def _done(run: Run) -> bool:
    return run.status == "done"


def llm(runs: list[Run]) -> str:
    r = runs[0]
    return _ok(_done(r) and r.sent("ASK hello") and REPLY in r.output)


def tool(runs: list[Run]) -> str:
    r = runs[0]
    return _ok(_done(r) and ("TOOL:hello" in r.output or r.sent("TOOL:hello")))


def branches(runs: list[Run]) -> str:
    yes, no = runs
    return _ok(
        _done(yes)
        and _done(no)
        and yes.sent("BRANCH-A")
        and not yes.sent("BRANCH-B")
        and no.sent("BRANCH-B")
        and not no.sent("BRANCH-A")
    )


def parallel(runs: list[Run]) -> str:
    r = runs[0]
    joined = any(
        "AFTER-JOIN" in json.dumps(q.get("messages", [])) and json.dumps(q.get("messages", [])).count(REPLY) >= 2
        for q in r.requests
    )
    return _ok(_done(r) and r.sent("BRANCH-A hello") and r.sent("BRANCH-B hello") and joined)


def parallel_agents(runs: list[Run]) -> str:
    # weak: both branches ran and the flow ended, but only checked with agents as branches.
    r = runs[0]
    return "weak" if _done(r) and r.sent("BRANCH-A hello") and r.sent("BRANCH-B hello") else "fail"


def resume(runs: list[Run]) -> str:
    r = runs[0]
    return _ok(_done(r) and r.sent("BEFORE-PAUSE") and r.sent("AFTER-PAUSE"))


def hitl(runs: list[Run]) -> str:
    r = runs[0]
    if not r.sent("BEFORE-PAUSE") or r.sent("AFTER-PAUSE"):
        return "fail"
    # weak: it stops for a person, but at a console prompt, which a server cannot answer.
    return {"paused": "pass", "asked-console": "weak"}.get(r.status, "fail")


def memory(runs: list[Run]) -> str:
    return _ok(_done(runs[0]) and runs[0].sent("RECALLED=S3CRET"))


def subgraph(runs: list[Run]) -> str:
    r = runs[0]
    return _ok(_done(r) and r.sent("ASK hello") and r.sent(f"CHILD={REPLY}"))


def transform(runs: list[Run]) -> str:
    return _ok(_done(runs[0]) and runs[0].sent("COPY=hello"))


def agent_role(runs: list[Run]) -> str:
    r = runs[0]
    return _ok(_done(r) and r.sent("ROLE-X", "TASK hello") and REPLY in r.output)


def debate(runs: list[Run]) -> str:
    r = runs[0]
    return _ok(_done(r) and r.opens_with("ROLE-X") and r.opens_with("ROLE-Y"))


def harness_runs(runs: list[Run]) -> str:
    # Never "pass": this only shows that the harness node does not break the flow, not that it does anything.
    r = runs[0]
    return "weak" if _done(r) and r.sent("ASK hello") and REPLY in r.output else "fail"


HELLO = ({"message": "hello"},)
YES_NO = ({"message": "yes"}, {"message": "hello"})

HARNESS_TYPES = (
    "world_model",
    "hypothesis_set",
    "gather_evidence",
    "apply_tool_reliability",
    "update_world_model",
    "control_state",
    "task_graph_node",
    "verification_gate",
    "recovery_node",
    "evidence_store_node",
    "experience_store_node",
    "reviewer_pass",
    "process_concept",
)


@dataclass(frozen=True)
class Case:
    flow: str
    covers: tuple[str, ...]
    check: Callable[[list[Run]], str]
    inputs: tuple[dict, ...] = HELLO
    # A second flow with a weaker property, tried when the main check fails.
    fallback: Case | None = None
    runtimes: tuple[str, ...] = RUNTIMES


CASES: tuple[Case, ...] = (
    Case("node-llm-call", ("input", "llm_call", "output"), llm),
    Case("node-tool-invoke", ("tool_invoke",), tool),
    Case("node-condition", ("condition",), branches, YES_NO),
    Case(
        "node-parallel",
        ("parallel_fork", "parallel_join"),
        parallel,
        fallback=Case("node-parallel-agents", (), parallel_agents),
    ),
    Case("node-hitl", ("hitl_breakpoint",), hitl),
    Case("node-memory", ("memory_read", "memory_write"), memory, ({"message": "hello", "secret": "S3CRET"},)),
    Case("node-subgraph", ("subgraph",), subgraph),
    Case("node-transform", ("transform",), transform),
    Case("node-agent-role", ("agent_role",), agent_role),
    Case("node-agent-debate", ("agent_debate",), debate),
    *(Case("harness-" + t.replace("_", "-"), (t,), harness_runs) for t in HARNESS_TYPES),
    Case("edge-conditional", ("edge:conditional",), branches, YES_NO),
    # Resuming after the pause, in the same process: what "partial" durable checkpointing rests on.
    Case(
        "node-hitl",
        ("capability:resume",),
        resume,
        ({"message": "hello", "_resume": True},),
        runtimes=("langgraph", "microsoft_agent_framework"),
    ),
)


def compile_flow(runtime: str, spec: dict) -> str:
    sys.path.insert(0, str(ADAPTER))
    import compiler

    compile_: Any = {
        "langgraph": compiler.compile_langgraph,
        "crewai": compiler.compile_crewai,
        "mastra": compiler.compile_mastra,
    }.get(runtime, compiler.compile_maf)
    return str(compile_(spec)[0])


def _environment(home: str, base_url: str) -> dict[str, str]:
    """Nothing of the caller's environment but PATH: no real keys, and no way out except the scripted model."""
    dead_proxy = "http://127.0.0.1:9"
    return {
        "PATH": os.environ["PATH"],
        "HOME": home,
        "PYTHONUSERBASE": os.environ.get("PYTHONUSERBASE", str(Path.home() / ".local")),
        "PYTHONDONTWRITEBYTECODE": "1",
        "OPENAI_BASE_URL": base_url,
        "OPENAI_API_BASE": base_url,
        "OPENAI_API_KEY": "scripted",
        "HTTP_PROXY": dead_proxy,
        "HTTPS_PROXY": dead_proxy,
        "NO_PROXY": "127.0.0.1,localhost",
        # what importing the adapter modules needs, as in conftest.py
        "JWT_SECRET": "test-secret-for-ci-only-not-production",
        "DATABASE_URL": "sqlite+aiosqlite:///:memory:",
        "WEB_CONCURRENCY": "1",
        "TESTING": "true",
        "CREWAI_TRACING_ENABLED": "false",
        "CREWAI_DISABLE_TELEMETRY": "true",
        "OTEL_SDK_DISABLED": "true",
        "MASTRA_EXEC_TIMEOUT_MS": "30000",
        # service mode (HARNESS_NODES_MODE=service): the process compiles in that mode and finds the node service
        **{
            k: os.environ[k]
            for k in ("HARNESS_NODES_MODE", "NODE_SERVICE_URL", "NODE_SERVICE_SECRET")
            if k in os.environ
        },
    }


def run_flow(runtime: str, flow: str, inputs: dict, base_url: str, requests: list[dict]) -> Run:
    path = FLOWS / f"{flow}.json"
    before = len(requests)
    with tempfile.TemporaryDirectory() as home:
        if runtime == "mastra":
            code = compile_flow(runtime, json.loads(path.read_text()))
            code = re.sub(
                r'throw new Error\("Implement \w+ tool"\)', "return { result: 'TOOL:' + context.query }", code
            )
            code_file = Path(home) / "workflow.js"
            code_file.write_text(code)
            command = ["node", "--experimental-vm-modules", str(HERE / "run_mastra.mjs"), str(code_file)]
        else:
            command = [sys.executable, str(HERE / "run_export.py"), runtime, str(path)]
        try:
            proc = subprocess.run(
                [*command, json.dumps(inputs)],
                capture_output=True,
                text=True,
                env=_environment(home, base_url),
                cwd=home,
                timeout=90,
                stdin=subprocess.DEVNULL,
            )
        except subprocess.TimeoutExpired:
            result = {"status": "timeout"}
        else:
            lines = [line for line in proc.stdout.splitlines() if line.startswith("RESULT ")]
            result = json.loads(lines[-1][7:]) if lines else {"status": "error", "error": proc.stderr[-400:]}
    sent = [r["body"] for r in requests[before:]]
    return Run(result["status"], result.get("output", ""), result.get("error", ""), sent)


def run_case(runtime: str, case: Case, base_url: str, requests: list[dict]) -> tuple[str, list[Run]]:
    runs = [run_flow(runtime, case.flow, inputs, base_url, requests) for inputs in case.inputs]
    outcome = case.check(runs)
    if outcome == "fail" and case.fallback:
        fallback_outcome, fallback_runs = run_case(runtime, case.fallback, base_url, requests)
        if fallback_outcome != "fail":
            return fallback_outcome, fallback_runs
    return outcome, runs
