"""Runs the Python text of the harness canvas nodes on Python harness state and records what happened.

Input: a JSON list of cases (written by regenerate.mjs, which asks the TypeScript compiler for each node's Python
function body). Output: a JSON object name -> {flow_state_update, locals, state, error | halt}. Only regenerating the
fixtures needs this (and Python with adapter/ on PYTHONPATH); the TypeScript tests read the committed result.

    PYTHONPATH=adapter python3 packages/harness/fixtures/canvas-nodes/run_py_canvas_nodes.py in.json out.json
"""

from __future__ import annotations

import dataclasses
import json
import re
import shutil
import sys
import textwrap
from datetime import UTC, datetime
from typing import Any

from harness.escalation import EscalationHalt
from harness.experience_store import InMemoryExperienceStore, UnavailableExperienceStore
from harness.runtime import build_harness_run_state
from harness.state_store import HarnessRunState
from harness.tool_manifest import ToolAvailabilityManifest

# the structures a case may set, and the name of the attribute each is stored under on HarnessRunState
STRUCTURES = [
    "world_model", "evidence_store", "hypothesis_set", "diagnostics", "control_state", "task_graph",
    "strategy_state", "failure_diagnostics", "memory_state", "belief_dep_graph", "caller_state", "output_contract",
]
ISO = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)?$")
UUID = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
BELIEF = re.compile(r"^belief-[0-9a-f]{8}$")


def instant(text: str) -> datetime | None:
    try:
        value = datetime.fromisoformat(text)
    except ValueError:
        return None
    return value if value.tzinfo is not None else value.replace(tzinfo=UTC)


def canon(value: Any, window: tuple[float, float]) -> Any:
    """The comparison form both languages use: instants as UTC ISO text (the ones made while the node ran as '<now>'),
    generated ids as placeholders, numbers rounded, sets as sorted lists, objects as plain data."""
    if value is None or isinstance(value, bool):
        return value
    if isinstance(value, float):
        return round(value, 9)
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        if UUID.match(value):
            return "<uuid>"
        if BELIEF.match(value):
            return "<belief-id>"
        if ISO.match(value):
            moment = instant(value)
            if moment is not None:
                stamp = moment.timestamp()
                if window[0] - 2 <= stamp <= window[1] + 2:
                    return "<now>"
                return moment.astimezone(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")
        return value
    if isinstance(value, datetime):
        return canon(value.isoformat(), window)
    if isinstance(value, (set, frozenset)):
        return sorted(canon(v, window) for v in value)
    if isinstance(value, dict):
        return {str(k): canon(v, window) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [canon(v, window) for v in value]
    if hasattr(value, "to_dict"):
        return canon(value.to_dict(), window)
    if dataclasses.is_dataclass(value):
        return canon({f.name: getattr(value, f.name) for f in dataclasses.fields(value)}, window)
    raise TypeError(f"cannot project {type(value).__name__}")


def build_state(init: dict[str, Any]) -> HarnessRunState:
    base = build_harness_run_state("run-1")
    data = base.to_dict()
    for name in STRUCTURES:
        if name in init:
            data[name] = init[name]
    for name in ("process_concept_id", "pending_reviewer_verdict"):
        if name in init:
            data[name] = init[name]
    state = HarnessRunState.from_dict("run-1", data)
    if init.get("tool_manifest") is not None:
        state.tool_manifest = ToolAvailabilityManifest.from_dict(init["tool_manifest"])
    store = init.get("experience_store")
    if store is not None:
        if store == "unavailable":
            state.experience_store = UnavailableExperienceStore()
        else:
            mem = InMemoryExperienceStore()
            for key, weight in (store.get("strategy_weights") or {}).items():
                mem.set_strategy_weight(key, weight)
            for key, prior in (store.get("class_priors") or {}).items():
                mem.set_class_prior(key, prior)
            state.experience_store = mem
    return state


def dump_state(state: HarnessRunState, names: list[str]) -> dict[str, Any]:
    data = state.to_dict()
    out: dict[str, Any] = {name: data[name] for name in names if name in data}
    if "tool_manifest" in names:
        out["tool_manifest"] = state.tool_manifest.to_dict() if state.tool_manifest is not None else None
    return out


STATE_NAMES = STRUCTURES + ["process_concept_id", "pending_reviewer_verdict", "tool_manifest"]


class _Msg:
    def __init__(self, content: str) -> None:
        self.content = content


def run_case(case: dict[str, Any]) -> dict[str, Any]:
    state = build_state(case.get("init") or {})
    touched = case["state_names"]
    init_state = json.loads(json.dumps(dump_state(state, touched)))
    prompts: list[str] = []
    reply = case.get("llm")

    def make_llm(model: str, temperature: float = 0) -> Any:
        return {"model": model, "temperature": temperature}

    def invoke(_name: str, _model: str, _llm: Any, messages: list[Any]) -> Any:
        prompts.append(messages[0].content)
        if reply is None or reply == "RAISE":
            raise RuntimeError("model unavailable")
        return _Msg(reply)

    which_found = set(case.get("tools_found") or [])
    real_which = shutil.which
    shutil.which = lambda tool, *a, **k: f"/usr/bin/{tool}" if tool in which_found else None  # type: ignore[assignment]
    ns: dict[str, Any] = {
        "__name__": "generated", "re": re, "json": json, "_make_llm": make_llm, "_invoke_with_trace": invoke,
        "HumanMessage": lambda content: _Msg(content), "harness_state": lambda _run_id: state,
    }
    captured: dict[str, Any] = {}
    start = datetime.now(UTC).timestamp()
    result: dict[str, Any] = {}
    error = None
    halt = None
    try:
        if case["kind"] == "node":
            source = "def _fn(state):\n    _harness_state = harness_state('')\n" + textwrap.indent(case["code"], "    ")
            exec(compile(source, "<generated>", "exec"), ns)

            def profiler(frame: Any, event: str, _arg: Any) -> None:
                if event == "return" and frame.f_code.co_name == "_fn":
                    captured.update(frame.f_locals)

            sys.setprofile(profiler)
            try:
                result = ns["_fn"](json.loads(json.dumps(case["flow"]))) or {}
            finally:
                sys.setprofile(None)
        else:  # the action gate the acting nodes call first
            exec(compile(case["code"], "<generated>", "exec"), ns)
            try:
                ns["_check_action"](json.loads(json.dumps(case["flow"])), case["node_id"])
            except EscalationHalt as stop:
                blocker = stop.blocker
                halt = {
                    "reason": blocker.reason, "missing_info": list(blocker.missing_info),
                    "current_task_summary": blocker.current_task_summary,
                }
    except Exception as exc:  # the node raised: recorded, and the TypeScript must raise too
        error = type(exc).__name__
    finally:
        shutil.which = real_which
    end = datetime.now(UTC).timestamp()
    window = (start, end)
    after = canon(dump_state(state, touched), window)
    before = canon(init_state, window)
    # only the structures the node changed are kept; the others must come out as they went in
    out: dict[str, Any] = {"init_state": init_state, "state": {k: v for k, v in after.items() if before.get(k) != v}}
    if error is not None:
        out["error"] = error
    elif case["kind"] == "node":
        out["flow_state_update"] = canon(result, window)
        out["locals"] = canon({k: captured[k] for k in case.get("locals", []) if k in captured}, window)
    else:
        out["halt"] = halt
    if prompts:
        out["prompts"] = prompts
    return out


def main() -> None:
    cases = json.loads(open(sys.argv[1], encoding="utf-8").read())
    results = {case["name"]: run_case(case) for case in cases}
    with open(sys.argv[2], "w", encoding="utf-8") as fh:
        json.dump(results, fh, indent=1, sort_keys=True)
        fh.write("\n")


if __name__ == "__main__":
    main()
