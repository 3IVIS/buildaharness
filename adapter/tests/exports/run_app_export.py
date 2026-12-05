"""run_export.py for an app export: the same runner, except that CrewAI gives back the flow state as the run left it.

run_export.py reads CrewAI's state before the run (`namespace.get("_flow_state") or {}` makes a new dict when it is
still empty), so the answer of a run that fills the state later shows `{}`. Here the state is read after the run.

    python run_app_export.py <langgraph|crewai|microsoft_agent_framework> <flow.json> --code <file> <inputs json>
"""

from __future__ import annotations

import asyncio
import json

import run_export


def run_crewai(spec: dict) -> dict:
    namespace: dict = {"_inputs": dict(run_export.INPUTS), "_subflows": {}}
    exec(compile(run_export.fill_stubs("crewai", run_export.CODE[0]), "<crewai_generated>", "exec"), namespace)
    crew = namespace["crew"]
    result = asyncio.run(crew.kickoff_async(inputs=dict(run_export.INPUTS)))
    if callable(post := namespace.get("_post_crew")):
        post(str(result))
    state = namespace.get("_flow_state") or {}
    return {"status": "done", "output": json.dumps({"result": str(result), "state": state}, default=str)}


run_export.RUNNERS["crewai"] = run_crewai

if __name__ == "__main__":
    run_export.main()
