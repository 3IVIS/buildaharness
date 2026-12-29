"""Compile one flow for one Python runtime and run it once, the way run_api.py does, in a process of its own.

    python run_export.py <langgraph|crewai|microsoft_agent_framework> <flow.json> [--code <file>] <inputs json>

--code runs code that was compiled elsewhere instead of compiling the flow here.

Prints one line starting with RESULT and holding {"status": "done"|"paused"|"asked-console"|"error", ...}.
Tool stubs are filled in the way a user would, so that each returns "TOOL:" and the query it was given.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ADAPTER = HERE.parents[1]
FLOW_DIRS = [ADAPTER.parent / "packages" / "compiler" / "fixtures" / "flows", ADAPTER.parent / "flows"]
INPUTS: dict = {}
RESUME: list = []  # non-empty: answer the first pause and carry on
CODE: list = []  # non-empty: the exported code to run

STUBS = {
    "langgraph": r"raise NotImplementedError\('Implement \w+'\)",
    "crewai": r"raise NotImplementedError\('Implement \w+'\)",
    "microsoft_agent_framework": r"raise NotImplementedError\('Tool \w+ is not yet configured in this runtime\.'\)",
}


def fill_stubs(runtime: str, code: str) -> str:
    return re.sub(STUBS[runtime], 'return "TOOL:" + str(query)', code)


def find_flow(flow_id: str) -> dict | None:
    for directory in FLOW_DIRS:
        for path in sorted(directory.glob("*.json")):
            spec = json.loads(path.read_text())
            if spec.get("id") == flow_id:
                return spec
    return None


def initial_state(spec: dict) -> dict:
    from run_api import _build_initial_state

    return _build_initial_state(spec, INPUTS)


def run_langgraph(spec: dict) -> dict:
    from compiler import compile_langgraph, safe_id

    code = CODE[0] if CODE else compile_langgraph(spec)[0]
    namespace: dict = {}
    generated = compile(fill_stubs("langgraph", code), "<langgraph_generated>", "exec", dont_inherit=True)
    exec(generated, namespace)
    for node in spec["nodes"]:
        if node["type"] == "subgraph" and (sub := find_flow(node["flow_ref"])):
            sub_ns: dict = {}
            exec(compile(compile_langgraph(sub)[0], "<langgraph_sub>", "exec", dont_inherit=True), sub_ns)
            namespace[safe_id(node["flow_ref"]) + "_compiled"] = sub_ns["compiled"]
    config = {"configurable": {"thread_id": "export-baseline"}, "recursion_limit": 150}
    state = namespace["compiled"].invoke(initial_state(spec), config=config)
    if RESUME and isinstance(state, dict) and state.get("__interrupt__"):
        from langgraph.types import Command

        state = namespace["compiled"].invoke(Command(resume={"approved": True}), config=config)
    if isinstance(state, dict) and state.get("__interrupt__"):
        return {"status": "paused"}
    return {"status": "done", "output": json.dumps(state, default=str)}


def run_crewai(spec: dict) -> dict:
    from compiler import compile_crewai

    code = CODE[0] if CODE else compile_crewai(spec)[0]
    subflows: dict = {}
    pending = [spec]
    while pending:
        for node in pending.pop()["nodes"]:
            ref = node.get("flow_ref")
            if node["type"] == "subgraph" and ref not in subflows and (sub := find_flow(ref)):
                subflows[ref] = fill_stubs("crewai", compile_crewai(sub)[0])
                pending.append(sub)
    namespace: dict = {"_inputs": dict(INPUTS), "_subflows": subflows}
    exec(compile(fill_stubs("crewai", code), "<crewai_generated>", "exec"), namespace)
    crew = namespace["crew"]
    flow_state = namespace.get("_flow_state") or {}
    inputs = dict(flow_state) if flow_state else dict(INPUTS)
    result = asyncio.run(crew.kickoff_async(inputs=inputs))
    if callable(post := namespace.get("_post_crew")):
        post(str(result))
        flow_state = namespace.get("_flow_state") or flow_state
    return {"status": "done", "output": json.dumps({"result": str(result), "state": flow_state}, default=str)}


def run_maf(spec: dict) -> dict:
    from compiler import compile_maf

    code = CODE[0] if CODE else compile_maf(spec)[0]
    namespace: dict = {}
    generated = compile(fill_stubs("microsoft_agent_framework", code), "<maf_generated>", "exec", dont_inherit=True)
    exec(generated, namespace)

    async def go(**resume: dict) -> dict:
        return await namespace["_run_flow_async"](initial_state(spec), **resume)

    try:
        state = asyncio.run(go())
    except Exception as exc:
        pause = namespace.get("_HitlPause")
        if not (pause and isinstance(exc, pause)):
            raise
        if not RESUME:
            return {"status": "paused"}
        # MAF resumes by running the flow again with the person's answer.
        state = asyncio.run(go(_hitl_resume={exc.node_id: [{"approved": True}]}))
    return {"status": "done", "output": json.dumps(state, default=str)}


RUNNERS = {"langgraph": run_langgraph, "crewai": run_crewai, "microsoft_agent_framework": run_maf}


def main() -> None:
    sys.path.insert(0, str(ADAPTER))
    if os.environ.get("NODE_SERVICE_URL"):
        # the flow must run where the Python harness package does not exist (proof 2)
        from tests.exports.harness_blocker import HarnessBlocker

        HarnessBlocker().install()
    if len(sys.argv) > 3 and sys.argv[3] == "--code":
        CODE.append(Path(sys.argv.pop(4)).read_text())
        sys.argv.pop(3)
    runtime, flow_path = sys.argv[1], sys.argv[2]
    try:
        spec = json.loads(Path(flow_path).read_text())
        INPUTS.update(json.loads(sys.argv[3]))
        if INPUTS.pop("_resume", False):
            RESUME.append(True)
        result = RUNNERS[runtime](spec)
    except EOFError:
        # CrewAI's human input is a console prompt; with no console it ends here.
        result = {"status": "asked-console"}
    except BaseException as exc:  # the failure is the result being recorded
        result = {"status": "error", "error": f"{type(exc).__name__}: {exc}"[:600]}
    print("RESULT " + json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
