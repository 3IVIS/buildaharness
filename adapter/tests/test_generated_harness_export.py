"""
The harness node types in the LangGraph and Microsoft Agent Framework exports: the generated code is run, and what
each node did to the harness state and added to the flow state is checked. No model is called.
"""

from __future__ import annotations

import asyncio
import contextlib
import json
import os
import re
import subprocess
import threading
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from itertools import pairwise
from pathlib import Path
from types import SimpleNamespace
from typing import Any, cast

import pytest

from compiler import compile_crewai, compile_langgraph, compile_maf, compile_mastra
from harness.escalation import EscalationHalt
from harness.evidence import Evidence
from harness.task_graph import Task
from harness.world_model import Belief, Contradiction
from tests.exports.baseline import HARNESS_TYPES
from tests.service_mode import SERVICE_MODE, LazyRun, RunMirror, current_run_id, state_of
from tests.test_generated_crewai import _execute, model
from tests.test_generated_mastra_maf import RUNNER_BUILT, TESTS

__all__ = ["model"]  # the fixture

RUNTIMES = ("langgraph", "microsoft_agent_framework")
_MODULE = {"langgraph": "langgraph", "microsoft_agent_framework": "semantic_kernel"}


def _flow(*nodes: tuple[str, dict | None], meta: dict | None = None, **extra: Any) -> dict:
    """input -> the harness nodes in order -> output."""
    ids = [f"h{i}" for i in range(len(nodes))]
    chain = ["start", *ids, "done"]
    return {
        "spec_version": "0.2.0",
        "id": "harness-export",
        "name": "harness-export",
        "state_schema": {"type": "object", "properties": {"message": {"type": "string"}}},
        "harness_meta": {"enabled": True, "input_key": "message"} if meta is None else meta,
        "nodes": [
            {"id": "start", "type": "input"},
            *(
                {"id": i, "type": kind, **({"harness_config": config} if config is not None else {})}
                for i, (kind, config) in zip(ids, nodes, strict=True)
            ),
            {"id": "done", "type": "output"},
        ],
        "edges": [{"type": "direct", "from": a, "to": b} for a, b in pairwise(chain)],
        **extra,
    }


def _halts() -> type[EscalationHalt]:
    """What a halt raises: the harness package's class in local mode, the client's own in service mode (where the flow
    runs without the harness package; the two have the same fields)."""
    if not SERVICE_MODE:
        return EscalationHalt
    import buildaharness_harness_client as client

    return cast(type[EscalationHalt], client.EscalationHalt)


class Export:
    def __init__(self, runtime: str, spec: dict) -> None:
        pytest.importorskip(_MODULE[runtime])
        self.runtime = runtime
        code, self.warnings = (compile_langgraph if runtime == "langgraph" else compile_maf)(spec)
        self.code = code
        self.ns: dict[str, Any] = {}
        exec(compile(code, "<generated>", "exec", dont_inherit=True), self.ns)
        # an export builds a harness state per run: give every run of this one a single object, to seed and inspect
        self.harness: Any = None
        self.mirror: RunMirror | None = None
        if SERVICE_MODE:
            # the run is in the node service: the object stands for it, sent before and read back after each run
            self.mirror = RunMirror(os.environ["NODE_SERVICE_URL"])
            self.harness = self.mirror.harness
        elif "_build_harness_run_state" in self.ns:
            self.harness = self.ns["_build_harness_run_state"]("pinned")
            self.ns["_build_harness_run_state"] = lambda _run_id: self.harness

    @contextlib.contextmanager
    def syncing(self) -> Iterator[None]:
        """For a test that calls the compiled flow itself: what `run` does around a run, in service mode."""
        if self.mirror is not None:
            self.mirror.before_run()
        try:
            yield
        finally:
            if self.mirror is not None:
                self.mirror.after_run()

    def run(self, **inputs: Any) -> dict:
        state = {"message": "hello", **inputs}
        if self.mirror is not None:
            self.mirror.before_run()
        try:
            if self.runtime == "langgraph":
                return self.ns["compiled"].invoke(state)
            return asyncio.run(self.ns["_run_flow_async"](state))
        finally:
            if self.mirror is not None:
                self.mirror.after_run()
                self.harness = self.mirror.harness


def _contradiction(severity: Any, description: str = "two beliefs disagree") -> Contradiction:
    return Contradiction(id="c1", type="pairwise", severity=severity, scope="global", description=description)


def _evidence(source: str, reliability: Any, kind: Any = "INFERENCE") -> Evidence:
    return Evidence(id="e1", obs="seen", reliability=reliability, source=source, evidence_type=kind)


GATHER = ("gather_evidence", {"source_tool": "echo"})
GATE = ("verification_gate", {"enabled_layers": ["consistency", "evidence_sufficiency"]})


@pytest.mark.parametrize("runtime", RUNTIMES)
@pytest.mark.parametrize("kind", HARNESS_TYPES)
@pytest.mark.parametrize("meta", [{}, {"enabled": True}], ids=["without-harness-meta", "with-harness-meta"])
def test_every_harness_node_runs(runtime: str, kind: str, meta: dict) -> None:
    config = {"gather_evidence": {"source_tool": "echo"}, "process_concept": {"concept_id": "no-such"}}.get(kind)
    Export(runtime, _flow((kind, config), meta=meta)).run()


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_gather_evidence_stores_the_input_named_by_harness_meta(runtime: str) -> None:
    export = Export(runtime, _flow(GATHER))
    export.run()
    assert [(e.obs, e.source) for e in export.harness.evidence_store.observations] == [("hello", "echo")]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_gather_evidence_prefers_tool_output(runtime: str) -> None:
    export = Export(runtime, _flow(GATHER))
    export.run(tool_output="from the tool")
    assert [e.obs for e in export.harness.evidence_store.observations] == ["from the tool"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_apply_tool_reliability_caps_evidence(runtime: str) -> None:
    export = Export(runtime, _flow(("apply_tool_reliability", None)))
    export.harness.evidence_store.append(_evidence("grep", "HIGH"))
    export.run()
    assert [e.reliability for e in export.harness.evidence_store.observations] == ["LOW"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_update_world_model_writes_the_world_model_its_health_and_the_flow_state(runtime: str) -> None:
    export = Export(runtime, _flow(GATHER, ("update_world_model", None)))
    export.harness.diagnostics.belief_health.consistency = 0.0
    state = export.run()
    assert [o.content for o in export.harness.world_model.observations] == ["hello"]
    assert export.harness.diagnostics.belief_health.consistency == 1.0
    assert [o["content"] for o in state["observations"]] == ["hello"]
    assert [o["content"] for o in state["world_model_state"]["observations"]] == ["hello"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_a_saved_world_model_is_restored(runtime: str) -> None:
    first = Export(runtime, _flow(GATHER, ("update_world_model", None))).run()
    export = Export(runtime, _flow(("update_world_model", None)))
    export.run(world_model_state=first["world_model_state"])
    assert [o.content for o in export.harness.world_model.observations] == ["hello"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_update_world_model_infers_beliefs_with_the_default_model(runtime: str, request: pytest.FixtureRequest) -> None:
    node = ("update_world_model", {"integration_mode": "infer_beliefs"})
    export = Export(runtime, _flow(GATHER, node, model_defaults={"model": "my-model"}))
    asked: list[str] = []

    def reply(evidence_id: str) -> Any:
        return f'{{"beliefs": [{{"statement": "greeted", "derived_from": ["{evidence_id}"]}}]}}'

    if SERVICE_MODE:
        # the node service asks its model (a scripted endpoint): the reply names the evidence the prompt shows
        model = request.getfixturevalue("service").model
        model.models.clear()
        evidence_id = re.compile(r"\bev[-_][\w-]+|[0-9a-f]{8}-[0-9a-f-]{27}")
        model.respond = lambda prompt: reply(str(evidence_id.search(prompt)[0]))  # type: ignore[index]
        try:
            export.run()
        finally:
            model.respond = None
        asked = list(model.models)
    else:

        def answer(_node_id: str, model: str, _llm: Any, _messages: list) -> Any:
            asked.append(model)
            return SimpleNamespace(content=reply(export.harness.world_model.observations[0].id))

        export.ns["_make_llm"] = lambda *a, **kw: None
        export.ns["_invoke_with_trace"] = answer
        export.run()
    assert asked == ["my-model"]
    assert [b.statement for b in export.harness.world_model.beliefs] == ["greeted"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_world_model_and_task_graph_nodes_only_read(runtime: str) -> None:
    export = Export(runtime, _flow(("world_model", None), ("task_graph_node", None)))
    export.harness.world_model.add_belief(Belief(id="b", statement="s", confidence=0.5, derived_from=["e"]))
    before = export.harness.world_model.to_dict(), export.harness.task_graph.to_dict()
    export.run()
    assert (export.harness.world_model.to_dict(), export.harness.task_graph.to_dict()) == before


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_hypothesis_set_adds_hypotheses_from_the_evidence(runtime: str) -> None:
    export = Export(runtime, _flow(GATHER, ("hypothesis_set", None)))
    export.run()
    assert any("hello" in h.explanation for h in export.harness.hypothesis_set.active)


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_control_state_reports_what_was_resolved(runtime: str) -> None:
    export = Export(runtime, _flow(("control_state", None)))
    export.harness.world_model.add_contradiction(_contradiction("SYSTEM_BREAKING"))
    state = export.run()
    assert state["control_state"] == "BLOCKED"
    assert export.harness.control_state.permission == "DENY"


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_verification_gate_fails_without_enough_evidence(runtime: str) -> None:
    state = Export(runtime, _flow(GATE)).run()
    assert state["verification_result"]["failed_layers"] == ["evidence_sufficiency"]
    assert state["verification_result"]["passed"] is False


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_verification_gate_passes_with_evidence_and_fails_on_a_contradiction(runtime: str) -> None:
    export = Export(runtime, _flow(GATHER, GATHER, GATE))
    assert export.run()["verification_result"]["passed"] is True
    export.harness.world_model.add_contradiction(_contradiction("HIGH"))
    assert export.run()["verification_result"]["failed_layers"] == ["consistency"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_recovery_switches_strategy_when_the_gate_failed(runtime: str) -> None:
    export = Export(runtime, _flow(GATE, ("recovery_node", None)))
    state = export.run()
    assert export.harness.strategy_state.current_strategy == "TRACE_EXEC"
    assert export.harness.strategy_state.switch_count == 1
    assert "evidence_sufficiency" in state["loop_break_hint"]


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_a_read_only_recovery_node_changes_nothing(runtime: str) -> None:
    export = Export(runtime, _flow(GATE, ("recovery_node", {"read_only": True})))
    state = export.run()
    assert export.harness.strategy_state.switch_count == 0
    assert "loop_break_hint" not in state


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_evidence_store_node_keeps_the_tool_manifest(runtime: str) -> None:
    export = Export(runtime, _flow(("evidence_store_node", None)))
    export.run()
    assert "ruff" in export.harness.tool_manifest.all_tools()


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_reviewer_findings_reach_the_next_control_state(runtime: str) -> None:
    export = Export(runtime, _flow(GATHER, ("reviewer_pass", None)))
    export.harness.world_model.add_contradiction(_contradiction("HIGH", "task t1 was not done"))
    export.harness.task_graph.tasks.append(Task(id="t1", description="t", status="COMPLETE"))
    export.run()
    assert export.harness.pending_reviewer_verdict.severity in ("MEDIUM", "HIGH")
    assert [t.status for t in export.harness.task_graph.tasks if t.id == "t1"] == ["PENDING"]
    assert any("hello" in h.explanation for h in export.harness.hypothesis_set.active)

    after = Export(runtime, _flow(("reviewer_pass", None), ("control_state", None)))
    after.harness.world_model.add_contradiction(_contradiction("HIGH"))
    assert after.run()["control_state"] == "CAUTIOUS"
    assert after.harness.pending_reviewer_verdict is None
    assert any("reviewer verdict" in note for note in after.harness.control_state.notes)


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_process_concept_seeds_the_task_graph_once(runtime: str) -> None:
    node = ("process_concept", {"concept_id": "debug_test_failure"})
    export = Export(runtime, _flow(node, node))
    export.run()
    ids = [t.id for t in export.harness.task_graph.tasks]
    assert ids and len(ids) == len(set(ids)) and all(i.startswith("debug_test_failure:") for i in ids)


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_an_unregistered_process_concept_adds_nothing(runtime: str) -> None:
    export = Export(runtime, _flow(("process_concept", {"concept_id": "no_such_concept"})))
    export.run()
    assert export.harness.task_graph.tasks == []


def test_a_node_named_like_a_harness_state_key_still_builds() -> None:
    spec = _flow(("control_state", None))
    spec["nodes"][1]["id"] = "control_state"
    for edge in spec["edges"]:
        edge.update({k: "control_state" for k in ("from", "to") if edge[k] == "h0"})
    export = Export("langgraph", spec)
    export.run()
    assert any("control_state" in w for w in export.warnings)


# ── LangGraph: one harness state per run ──────────────────────────────────────


def _compiled(spec: dict) -> dict:
    """The exec'd LangGraph export as a user gets it."""
    pytest.importorskip("langgraph")
    ns: dict[str, Any] = {}
    exec(compile(compile_langgraph(spec)[0], "<generated>", "exec", dont_inherit=True), ns)
    return ns


def _seen(ns: dict, state: dict) -> list[str]:
    """What the evidence store of the run that ended in `state` holds."""
    if SERVICE_MODE:  # the run is in the node service, by the id its flow state carries
        return [e.obs for e in state_of(state["_harness_run"]).evidence_store.observations]
    return [e.obs for e in ns["harness_state"](state["_harness_run"]).evidence_store.observations]


def _paused_flow() -> dict:
    """input -> gather -> a pause -> gather -> output, without flow_config.checkpoint."""
    spec = _flow(GATHER, ("hitl_breakpoint", None), GATHER)
    spec["nodes"][2].update(prompt="Go on?", output_key="answer")
    return spec


def _thread(name: str) -> dict:
    return {"configurable": {"thread_id": name}}


def test_each_run_starts_with_a_clean_harness_state() -> None:
    ns = _compiled(_flow(GATHER))
    first = ns["compiled"].invoke({"message": "one"})
    second = ns["compiled"].invoke({"message": "two"})
    assert (_seen(ns, first), _seen(ns, second)) == (["one"], ["two"])


def test_a_new_run_on_the_same_thread_starts_clean_too() -> None:
    ns = _compiled(_flow(GATHER, flow_config={"checkpoint": {"enabled": True}}))
    first = ns["compiled"].invoke({"message": "one"}, config=_thread("t"))
    second = ns["compiled"].invoke({"message": "two"}, config=_thread("t"))
    assert (_seen(ns, first), _seen(ns, second)) == (["one"], ["two"])


def test_a_resume_sees_the_harness_state_of_its_own_run() -> None:
    from langgraph.types import Command

    ns = _compiled(_paused_flow())
    graph = ns["compiled"]
    for run in ("a", "b"):  # both paused before either goes on
        assert graph.invoke({"message": run}, config=_thread(run))["__interrupt__"]
    for run in ("a", "b"):
        done = graph.invoke(Command(resume={"ok": run}), config=_thread(run))
        assert _seen(ns, done) == [run, run]


def test_runs_at_the_same_time_do_not_share_harness_state() -> None:
    ns = _compiled(_flow(GATHER, GATHER, GATHER))
    messages = [f"m{i}" for i in range(20)]
    with ThreadPoolExecutor(max_workers=8) as pool:
        states = list(pool.map(lambda m: ns["compiled"].invoke({"message": m}), messages))
    assert [_seen(ns, s) for s in states] == [[m] * 3 for m in messages]


@pytest.mark.local_only(
    "D1: the in-process run table (_harness_runs) and its limit; the service keeps its own (node-service tests)"
)
def test_runs_that_nothing_can_resume_are_not_kept_for_ever() -> None:
    ns = _compiled(_flow(GATHER))
    ns["_HARNESS_RUNS_KEPT"] = 2
    for message in ("one", "two", "three"):
        ns["compiled"].invoke({"message": message})
    assert len(ns["_harness_runs"]) == 2
    assert _compiled(_paused_flow())["_HARNESS_RUNS_KEPT"] is None  # a paused run must stay


def test_a_subflow_does_not_take_over_its_parents_harness_run() -> None:
    child = _compiled(_flow(GATHER))
    parent_spec = _flow(GATHER, ("subgraph", None), GATHER)
    parent_spec["nodes"][2].update(flow_ref="child", input_map={"message": "$.state.message"})
    parent = _compiled(parent_spec)
    parent["child_compiled"] = child["compiled"]
    state = parent["compiled"].invoke({"message": "m"})
    assert _seen(parent, state) == ["m", "m"]


def test_a_join_does_not_collect_the_harness_run_id() -> None:
    spec = _flow(GATHER, ("parallel_join", None))
    spec["nodes"][2].update(join_reducer="append", output_key="joined")
    spec["state_schema"]["properties"]["joined"] = {"type": "array"}
    state = _compiled(spec)["compiled"].invoke({"message": "m"})
    assert state["joined"] == ["m"]


# ── Microsoft: one harness state per run ──────────────────────────────────────


def _maf(spec: dict) -> tuple[dict[str, Any], list[Any]]:
    """The exec'd Microsoft export as a user gets it, and the harness states it builds, in the order they are built."""
    pytest.importorskip("semantic_kernel")
    ns: dict[str, Any] = {}
    exec(compile(compile_maf(spec)[0], "<generated>", "exec", dont_inherit=True), ns)
    built: list[Any] = []
    if SERVICE_MODE:  # a run is an id in the node service; its state is read when a test asks
        start = ns["_harness_new_run"]

        def new_run() -> str:
            run_id = start()
            built.append(LazyRun(run_id))
            return run_id

        ns["_harness_new_run"] = new_run
        return ns, built
    build = ns["_build_harness_run_state"]

    def record(run_id: str) -> Any:
        built.append(build(run_id))
        return built[-1]

    ns["_build_harness_run_state"] = record
    return ns, built


def _state_now(ns: dict) -> Any:
    """The harness state of the run the calling context is in (`harness_state()` of the generated code, locally)."""
    return state_of(current_run_id()) if SERVICE_MODE else ns["harness_state"]()


def _evidence_of(run: Any) -> list[str]:
    return [e.obs for e in run.evidence_store.observations]


def test_maf_each_run_starts_with_a_clean_harness_state() -> None:
    ns, built = _maf(_flow(GATHER))
    for message in ("one", "two"):
        asyncio.run(ns["_run_flow_async"]({"message": message}))
    assert [_evidence_of(run) for run in built] == [["one"], ["two"]]


def test_maf_a_resume_sees_the_harness_state_of_its_own_run() -> None:
    ns, _ = _maf(_paused_flow())

    async def go(message: str, **resume: Any) -> list[str]:
        try:
            await ns["_run_flow_async"]({"message": message}, **resume)
        except ns["_HitlPause"]:
            pass
        return _evidence_of(_state_now(ns))

    async def both() -> list[list[str]]:
        for message in ("a", "b"):  # both paused before either goes on
            assert await go(message) == [message]
        return [await go(m, _hitl_resume={"h1": [{"ok": m}]}) for m in ("a", "b")]

    # a resume runs the flow again from the start, so what came before the pause is there once, not twice
    assert asyncio.run(both()) == [["a", "a"], ["b", "b"]]


def test_maf_runs_at_the_same_time_do_not_share_harness_state() -> None:
    ns, _ = _maf(_flow(GATHER, GATHER, GATHER))

    async def one(message: str) -> list[str]:
        async def let_others_run(_node_id: str) -> None:
            await asyncio.sleep(0)

        await ns["_run_flow_async"]({"message": message}, on_node_start=let_others_run)
        return _evidence_of(_state_now(ns))

    async def many() -> list[list[str]]:
        return await asyncio.gather(*(one(f"m{i}") for i in range(10)))

    assert asyncio.run(many()) == [[f"m{i}"] * 3 for i in range(10)]


# ── a BLOCKED control state stops the flow's actions ──────────────────────────

ACTIONS: dict[str, dict] = {
    "llm_call": {"prompt_template": "hi", "output_key": "out"},
    "tool_invoke": {"tool_id": "echo", "output_map": {"result": "out"}},
    "memory_read": {"store_id": "s", "key_expr": "$.state.message", "output_key": "out"},
    "memory_write": {"store_id": "s", "key_expr": "$.state.message", "value_expr": "$.state.message"},
    "agent_role": {"config": {"agent_ref": "w", "output_field": "out"}},
    "agent_debate": {"config": {"agents": ["w"], "output_field": "out"}},
    "subgraph": {"flow_ref": "child"},
    "transform": {"mode": "fn_ref", "fn_ref": "no_such_module:fn"},
    "parallel_join": {"join_reducer": "fn_ref", "join_fn_ref": "no_such_module:fn"},
}


def _guarded(kind: str, **fields: Any) -> dict:
    """input -> control_state -> one node that does something -> output."""
    spec = _flow(
        ("control_state", None),
        (kind, None),
        tools={"echo": {"tool_ref": "echo"}},
        agents=[{"id": "w", "role": "Writer"}],
    )
    spec["nodes"][2].update({**ACTIONS[kind], **fields})
    return spec


def _blocked(export: Export) -> None:
    export.harness.world_model.add_contradiction(_contradiction("SYSTEM_BREAKING"))


@pytest.mark.parametrize("runtime", RUNTIMES)
@pytest.mark.parametrize("kind", ACTIONS)
def test_a_blocked_control_state_stops_the_flow_before_it_acts(runtime: str, kind: str) -> None:
    export = Export(runtime, _guarded(kind))
    _blocked(export)
    # a node that ran would fail on one of these instead
    for name in ("_make_llm", "_make_kernel", "_store_get", "_store_set", "echo", "_TOOL_STUBS"):
        export.ns[name] = None
    with pytest.raises(_halts()) as halt:
        export.run()
    assert halt.value.blocker.reason == "blocked_state"
    assert "'h1'" in halt.value.blocker.current_task_summary


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_a_blocked_flow_is_not_retried_or_sent_to_the_fail_branch(runtime: str) -> None:
    spec = _guarded("tool_invoke", fail_branch={"target": "h2"})
    spec["nodes"].insert(3, {"id": "h2", "type": "world_model"})
    spec["edges"].append({"type": "direct", "from": "h2", "to": "done"})
    export = Export(runtime, spec)
    _blocked(export)
    with pytest.raises(_halts()):
        export.run()


@pytest.mark.parametrize("runtime", RUNTIMES)
def test_a_model_call_on_a_branch_routed_on_blocked_does_not_run(runtime: str) -> None:
    spec = _flow(("control_state", None), ("condition", None), ("llm_call", None))
    spec["nodes"][2].update(
        branches=[{"condition": {"expr": "$.state.control_state == 'BLOCKED'"}, "target": "h2"}],
        default_target="done",
    )
    spec["nodes"][3].update(ACTIONS["llm_call"])
    spec["edges"] = [e for e in spec["edges"] if e["from"] != "h1"]
    spec["state_schema"]["properties"].update(control_state={"type": "string"}, out={"type": "string"})
    export = Export(runtime, spec)
    _blocked(export)
    export.ns["_make_llm"] = export.ns["_make_kernel"] = None
    with pytest.raises(_halts()) as halt:
        export.run()
    assert "'h2'" in halt.value.blocker.current_task_summary


@pytest.mark.parametrize("runtime", RUNTIMES)
@pytest.mark.parametrize("severity", [None, "HIGH"])
def test_a_control_state_that_is_not_blocked_lets_the_flow_act(runtime: str, severity: str | None) -> None:
    export = Export(runtime, _guarded("memory_write"))
    if severity:
        export.harness.world_model.add_contradiction(_contradiction(severity))
    export.run()
    assert export.ns["_store_get"]("s", "hello") == "hello"


def test_a_blocked_flow_may_still_route_to_a_person() -> None:
    spec = _flow(("control_state", None), ("hitl_breakpoint", None))
    spec["nodes"][2].update(prompt="Blocked. What now?", output_key="answer")
    export = Export("langgraph", spec)
    _blocked(export)
    with export.syncing():
        state = export.ns["compiled"].invoke({"message": "m"}, config=_thread("t"))
    assert state["control_state"] == "BLOCKED"
    assert state["__interrupt__"][0].value["prompt"] == "Blocked. What now?"


def test_a_block_that_the_world_model_no_longer_supports_is_resolved_again_before_acting() -> None:
    """As the action gate does with a control state older than the world model."""
    spec = _flow(
        ("control_state", None), ("hitl_breakpoint", None), ("update_world_model", None), ("memory_write", None)
    )
    spec["nodes"][2].update(prompt="Repair?", output_key="answer")
    spec["nodes"][4].update(ACTIONS["memory_write"])
    export = Export("langgraph", spec)
    _blocked(export)
    graph = export.ns["compiled"]
    with export.syncing():
        assert graph.invoke({"message": "hello"}, config=_thread("t"))["control_state"] == "BLOCKED"
    export.harness.world_model.contradictions.clear()  # the person repaired it
    from langgraph.types import Command

    with export.syncing():
        graph.invoke(Command(resume="done"), config=_thread("t"))
    assert export.ns["_store_get"]("s", "hello") == "hello"


# ── CrewAI: one harness state per run ─────────────────────────────────────────


def _crew(spec: dict, monkeypatch: pytest.MonkeyPatch) -> dict[str, Any]:
    """The exec'd CrewAI export of a flow whose steps are all Python: no model is called."""
    pytest.importorskip("crewai")
    for name, value in {
        "OPENAI_BASE_URL": "http://127.0.0.1:9/v1",
        "OPENAI_API_KEY": "unused",
        "CREWAI_DISABLE_TELEMETRY": "true",
        "CREWAI_TRACING_ENABLED": "false",
        "OTEL_SDK_DISABLED": "true",
    }.items():
        monkeypatch.setenv(name, value)
    ns: dict[str, Any] = {}
    exec(compile(compile_crewai(spec)[0], "<generated>", "exec", dont_inherit=True), ns)
    return ns


BROKEN = {"observations": [], "contradictions": [{**vars(_contradiction("SYSTEM_BREAKING"))}]}


def test_crewai_each_kickoff_starts_with_a_clean_harness_state(monkeypatch: pytest.MonkeyPatch) -> None:
    ns = _crew(_flow(("control_state", None)), monkeypatch)
    runs: list[Any] = []
    for inputs in ({"world_model_state": BROKEN}, {"message": "two"}):
        ns["crew"].kickoff(inputs=inputs)
        if SERVICE_MODE:  # the run of the kickoff, read from the service
            run_id = current_run_id()
            runs.append(((run_id, state_of(run_id)), ns["_flow_state"]["control_state"]))
        else:
            runs.append((ns["harness_state"](), ns["_flow_state"]["control_state"]))
    assert [reading for _, reading in runs] == ["BLOCKED", "NORMAL"]
    if SERVICE_MODE:
        assert runs[0][0][0] != runs[1][0][0]  # two runs in the service
        assert runs[1][0][1].world_model.contradictions == []
    else:
        assert runs[0][0] is not runs[1][0]
        assert runs[1][0].world_model.contradictions == []


def test_crewai_runs_at_the_same_time_do_not_share_harness_state(monkeypatch: pytest.MonkeyPatch) -> None:
    ns = _crew(_flow(("control_state", None)), monkeypatch)
    both_started = threading.Barrier(2)

    def run(concept: str) -> list[str]:
        for callback in ns["crew"].before_kickoff_callbacks[:1]:  # what a kickoff does first
            callback({})
        both_started.wait(timeout=10)
        if SERVICE_MODE:  # the state is in the service: each context keeps to the run it started
            first = current_run_id()
            both_started.wait(timeout=10)
            return [first, current_run_id()]
        ns["harness_state"]().task_graph.tasks.append(concept)
        both_started.wait(timeout=10)
        return list(ns["harness_state"]().task_graph.tasks)

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(run, ["a", "b"]))
    if SERVICE_MODE:
        assert all(first == again for first, again in results) and results[0][0] != results[1][0]
    else:
        assert results == [["a"], ["b"]]


# ── CrewAI: a BLOCKED control state stops the flow's actions ──────────────────

_CREW_STEPS = """
def mark(state):
    import pathlib
    pathlib.Path(state['mark']).write_text('ran')
    return {}
"""


def _assert_halted(result: dict, node_id: str) -> None:
    assert result["status"] == "error", result
    assert "blocked_state" in result["error"], result
    assert result["asked"] == [], f"{node_id}: a model was called"


CREW_ACTIONS = ["llm_call", "tool_invoke", "memory_read", "memory_write", "agent_role", "agent_debate", "subgraph"]


@pytest.mark.parametrize("kind", [*CREW_ACTIONS, "transform", "hitl_breakpoint", "world_model"])
def test_crewai_a_blocked_control_state_stops_the_flow_before_it_acts(kind: str, model, tmp_path: Path) -> None:
    actions_and_standins = {**ACTIONS, "hitl_breakpoint": {"prompt": "?"}, "world_model": {}}
    spec = _flow(("control_state", None), (kind, None), tools={"echo": {"tool_ref": "echo"}})
    spec["agents"] = [{"id": "w", "role": "Writer", "goal": "g", "backstory": "b"}]
    spec["nodes"][2].update(actions_and_standins[kind])
    if kind == "transform":
        spec["nodes"][2]["fn_ref"] = "steps:mark"
    mark = tmp_path / "mark"
    inputs = {"message": "m", "mark": str(mark), "world_model_state": BROKEN}
    _assert_halted(_execute(spec, model, tmp_path, inputs, steps=_CREW_STEPS), kind)
    assert not mark.exists()


def test_crewai_a_model_call_on_a_branch_routed_on_blocked_does_not_run(model, tmp_path: Path) -> None:
    spec = _flow(("control_state", None), ("condition", None), ("llm_call", None))
    spec["nodes"][2].update(
        branches=[{"condition": {"expr": "$.state.control_state == 'BLOCKED'"}, "target": "h2"}],
        default_target="done",
    )
    spec["nodes"][3].update(ACTIONS["llm_call"])
    spec["edges"] = [e for e in spec["edges"] if e["from"] != "h1"]
    result = _execute(spec, model, tmp_path, {"message": "m", "world_model_state": BROKEN})
    _assert_halted(result, "h2")


@pytest.mark.parametrize("kind", ["llm_call", "transform"])
def test_crewai_hybrid_a_blocked_control_state_stops_the_flow(kind: str, model, tmp_path: Path) -> None:
    """With harness_meta and a fn_ref the Python steps run when the module is loaded, and the rest are plain tasks."""
    spec = _flow(("control_state", None), (kind, None), ("transform", None))
    spec["nodes"][2].update(ACTIONS[kind])
    spec["nodes"][3].update(mode="fn_ref", fn_ref="steps:mark")
    if kind == "transform":
        spec["nodes"][2]["fn_ref"] = "steps:mark"
    mark = tmp_path / "mark"
    inputs = {"message": "m", "mark": str(mark), "world_model_state": BROKEN}
    _assert_halted(_execute(spec, model, tmp_path, inputs, steps=_CREW_STEPS), kind)
    assert not mark.exists()


@pytest.mark.parametrize("hybrid", [False, True], ids=["steps", "hybrid"])
def test_crewai_a_control_state_that_is_not_blocked_lets_the_flow_act(hybrid: bool, model, tmp_path: Path) -> None:
    spec = _flow(("control_state", None), ("llm_call", None), meta={"enabled": True} if hybrid else {})
    spec["nodes"][2].update(ACTIONS["llm_call"])
    if hybrid:
        spec["nodes"].insert(3, {"id": "after", "type": "transform", "mode": "fn_ref", "fn_ref": "steps:mark"})
        spec["edges"] = [e for e in spec["edges"] if e["from"] != "h1"]
        spec["edges"] += [{"from": "h1", "to": "after"}, {"from": "after", "to": "done"}]
    mark = tmp_path / "mark"
    result = _execute(spec, model, tmp_path, {"message": "m", "mark": str(mark)}, steps=_CREW_STEPS)
    assert result["status"] == "done", result.get("error")
    assert len(result["asked"]) == 1
    assert mark.exists() is hybrid


# ── Mastra: a BLOCKED control state in the flow's state stops its actions ─────


def _mastra(spec: dict, inputs: dict, model: tuple, tmp_path: Path) -> dict:
    """Run the export through the real runner; "asked" holds the model requests it made."""
    if not RUNNER_BUILT:
        pytest.skip("mastra-runner is not built")
    code, warnings = compile_mastra(spec)
    file = tmp_path / "workflow.js"
    file.write_text(code)
    base_url, requests = model
    before = len(requests)
    done = subprocess.run(
        ["node", "--experimental-vm-modules", str(TESTS / "exports" / "run_mastra.mjs"), str(file), json.dumps(inputs)],
        capture_output=True,
        text=True,
        timeout=90,
        env={"PATH": os.environ["PATH"], "OPENAI_BASE_URL": base_url, "OPENAI_API_KEY": "scripted"},
        check=False,
    )
    lines = [line for line in done.stdout.splitlines() if line.startswith("RESULT ")]
    assert lines, done.stderr[-2000:]
    return {**json.loads(lines[-1][7:]), "asked": requests[before:], "warnings": warnings}


def _mastra_flow(*nodes: tuple[str, dict], **extra: Any) -> dict:
    """input -> a step that sets control_state from `verdict` -> control_state -> the nodes -> output."""
    mapping = {"mapping": [{"from": "$.state.verdict", "to": "$.state.control_state"}]}
    spec = _flow(("transform", None), ("control_state", None), *((kind, None) for kind, _ in nodes), **extra)
    spec["nodes"][1].update(mapping)
    for node, (_, fields) in zip(spec["nodes"][3:], nodes, strict=False):
        node.update(fields)
    return spec


MASTRA_ACTIONS = {k: v for k, v in ACTIONS.items() if k != "parallel_join"}


@pytest.mark.parametrize("kind", MASTRA_ACTIONS)
def test_mastra_a_blocked_control_state_stops_the_flow_before_it_acts(kind: str, model, tmp_path: Path) -> None:
    spec = _mastra_flow(
        (kind, MASTRA_ACTIONS[kind]), tools={"echo": {"tool_ref": "echo"}}, agents=[{"id": "w", "role": "Writer"}]
    )
    result = _mastra(spec, {"message": "m", "verdict": "BLOCKED"}, model, tmp_path)
    assert result["status"] == "error", result
    assert "Escalation halt: blocked_state (node 'h2'" in result["error"], result
    assert result["asked"] == []


def test_mastra_a_blocked_flow_is_not_retried_or_sent_to_the_fail_branch(model, tmp_path: Path) -> None:
    node = {**ACTIONS["llm_call"], "fail_branch": {"target": "done"}}
    result = _mastra(_mastra_flow(("llm_call", node)), {"verdict": "BLOCKED"}, model, tmp_path)
    assert result["status"] == "error" and "blocked_state" in result["error"], result
    assert result["asked"] == []


def test_mastra_a_model_call_on_a_branch_routed_on_blocked_does_not_run(model, tmp_path: Path) -> None:
    route = {
        "branches": [{"condition": {"expr": "$.state.control_state == 'BLOCKED'"}, "target": "h3"}],
        "default_target": "done",
    }
    spec = _mastra_flow(("condition", route), ("llm_call", ACTIONS["llm_call"]))
    spec["edges"] = [e for e in spec["edges"] if e["from"] != "h2"]
    result = _mastra(spec, {"verdict": "BLOCKED"}, model, tmp_path)
    assert result["status"] == "error" and "node 'h3'" in result["error"], result
    assert result["asked"] == []


def test_mastra_a_control_state_that_is_not_blocked_lets_the_flow_act(model, tmp_path: Path) -> None:
    result = _mastra(_mastra_flow(("llm_call", ACTIONS["llm_call"])), {"verdict": "CAUTIOUS"}, model, tmp_path)
    assert result["status"] == "done", result
    assert len(result["asked"]) == 1
    assert any("resolves no control state" in warning for warning in result["warnings"])


def test_mastra_a_join_keeps_a_branchs_blocked_state(model, tmp_path: Path) -> None:
    ids = ["start", "fork", "block", "other", "join", "gate", "ask", "done"]
    nodes: dict[str, dict[str, Any]] = {
        "fork": {"type": "parallel_fork", "targets": ["block", "other"]},
        "block": {"type": "transform", "mapping": [{"from": "$.state.verdict", "to": "control_state"}]},
        "other": {"type": "transform", "mapping": [{"from": "$.state.message", "to": "copy"}]},
        "join": {"type": "parallel_join"},
        "gate": {"type": "control_state"},
        "ask": {"type": "llm_call", **ACTIONS["llm_call"]},
    }
    pairs = ["start fork", "fork block", "fork other", "block join", "other join", "join gate", "gate ask", "ask done"]
    spec = {
        **_flow(),
        "nodes": [{"id": i, "type": {"start": "input", "done": "output"}.get(i, ""), **nodes.get(i, {})} for i in ids],
        "edges": [dict(zip(("from", "to"), pair.split(), strict=True)) for pair in pairs],
    }
    inputs = {"message": "m", "verdict": "BLOCKED", "control_state": "NORMAL"}
    result = _mastra(spec, inputs, model, tmp_path)
    assert result["status"] == "error" and "node 'ask'" in result["error"], result
    assert result["asked"] == []


# ── state_schema types ────────────────────────────────────────────────────────


@pytest.mark.parametrize("reducer", ["replace", "last_wins", "append", "merge"])
@pytest.mark.parametrize(
    ("types", "annotation"),
    [
        (["string", "null"], "str | None"),
        (["integer", "number"], "int | float"),
        (["object"], "dict"),
        (["null"], "Any"),
        (["string", "no-such-type"], "Any"),
    ],
)
def test_langgraph_takes_a_state_property_with_a_list_of_types(types: list, annotation: str, reducer: str) -> None:
    spec = _flow(("world_model", None))
    spec["state_schema"] = {"type": "object", "properties": {"value": {"type": types, "reducer": reducer}}}
    export = Export("langgraph", spec)
    if reducer == "replace":
        assert f"    value: {annotation}\n" in export.code
    if reducer == "last_wins":
        assert f"    value: Annotated[{annotation}, lambda a, b: b]\n" in export.code
    value = {"append": [1], "merge": {"a": 1}}.get(reducer, "x")
    assert export.ns["compiled"].invoke({"value": value})["value"] == value


# ── Microsoft: condition branches ─────────────────────────────────────────────


def _graph(types: dict[str, str], edges: list[str], conditions: dict[str, tuple[dict[str, str], str]]) -> dict:
    """edges as "a>b". A condition takes the branch whose key equals state.<its id>, else its default."""
    nodes: list[dict] = [{"id": "start", "type": "input"}, {"id": "done", "type": "output"}]
    nodes += [{"id": i, "type": kind} for i, kind in types.items()]
    for cond, (branches, default) in conditions.items():
        chosen = [
            {"condition": {"type": "expr", "expr": f"$.state.{cond} == '{value}'"}, "target": target}
            for value, target in branches.items()
        ]
        nodes.append({"id": cond, "type": "condition", "branches": chosen, "default_target": default})
    return {
        "spec_version": "0.2.0",
        "id": "branches",
        "name": "branches",
        "nodes": nodes,
        "edges": [{"type": "direct", "from": a, "to": b} for a, b in (e.split(">") for e in edges)],
    }


def _steps_run(spec: dict, state: dict, writes: dict[str, Any] | None = None) -> list[str]:
    """The steps the Microsoft runner calls, in order. `writes` gives a step's update from how often it has run."""
    export = Export("microsoft_agent_framework", spec)
    ran: list[str] = []

    def recorder(name: str) -> Any:
        async def step(_state: dict) -> dict:
            ran.append(name)
            update = (writes or {}).get(name)
            return update(ran.count(name)) if update else {}

        return step

    for node in spec["nodes"]:
        if node["type"] == "transform":
            export.ns[f"node_{node['id']}"] = recorder(node["id"])
    asyncio.run(export.ns["_run_flow_async"](dict(state)))
    return ran


def _transforms(*ids: str) -> dict[str, str]:
    return dict.fromkeys(ids, "transform")


@pytest.mark.parametrize(("choice", "ran"), [("a", ["a1", "a2", "a3"]), ("b", ["b1", "b2"])])
def test_every_step_of_the_chosen_branch_runs_and_no_other(choice: str, ran: list[str]) -> None:
    spec = _graph(
        _transforms("a1", "a2", "a3", "b1", "b2"),
        ["start>c", "c>a1", "c>b1", "a1>a2", "a2>a3", "a3>done", "b1>b2", "b2>done"],
        {"c": ({"a": "a1"}, "b1")},
    )
    assert _steps_run(spec, {"c": choice}) == ran


@pytest.mark.parametrize(
    ("choice", "ran"),
    [("a", ["a1", "a2", "z", "after"]), ("b", ["b1", "z", "after"]), ("z", ["z", "after"])],
)
def test_branches_that_meet_again_run_the_shared_steps_once(choice: str, ran: list[str]) -> None:
    spec = _graph(
        _transforms("a1", "a2", "b1", "z", "after"),
        ["start>c", "a1>a2", "a2>z", "b1>z", "z>after", "after>done"],
        {"c": ({"a": "a1", "b": "b1"}, "z")},
    )
    assert _steps_run(spec, {"c": choice}) == ran


@pytest.mark.parametrize(
    ("first", "second", "ran"),
    [("a", "x", ["a", "x1", "x2", "end"]), ("a", "y", ["a", "y", "end"]), ("b", "x", ["b", "end"])],
)
def test_a_condition_inside_a_branch(first: str, second: str, ran: list[str]) -> None:
    spec = _graph(
        _transforms("a", "b", "x1", "x2", "y", "end"),
        ["start>c1", "a>c2", "x1>x2", "x2>end", "y>end", "b>end", "end>done"],
        {"c1": ({"a": "a"}, "b"), "c2": ({"x": "x1"}, "y")},
    )
    assert _steps_run(spec, {"c1": first, "c2": second}) == ran


@pytest.mark.parametrize(("choice", "ran"), [("a", ["p", "q", "p2", "q2", "after"]), ("b", ["b"])])
def test_a_fork_inside_a_branch(choice: str, ran: list[str]) -> None:
    spec = _graph(
        {**_transforms("p", "q", "p2", "q2", "after", "b"), "fork": "parallel_fork", "join": "parallel_join"},
        ["start>c", "fork>p", "fork>q", "p>p2", "q>q2", "p2>join", "q2>join", "join>after", "after>done", "b>done"],
        {"c": ({"a": "fork"}, "b")},
    )
    assert _steps_run(spec, {"c": choice}) == ran


def test_a_branch_back_to_an_earlier_step_repeats_from_there() -> None:
    spec = _graph(
        _transforms("draft", "review", "publish"),
        ["start>draft", "draft>review", "review>c", "publish>done"],
        {"c": ({"yes": "publish"}, "draft")},
    )
    writes = {"review": lambda times: {"c": "yes" if times == 3 else "no"}}
    assert _steps_run(spec, {}, writes) == ["draft", "review"] * 3 + ["publish"]


def test_a_loop_that_never_leaves_is_stopped() -> None:
    spec = _graph(_transforms("draft"), ["start>draft", "draft>c"], {"c": ({"yes": "done"}, "draft")})
    with pytest.raises(RuntimeError, match="loops without end"):
        _steps_run(spec, {"c": "no"})


@pytest.mark.parametrize(("choice", "ran"), [("a", ["first", "a1", "a2"]), ("b", ["first"])])
def test_the_steps_after_a_conditional_edge(choice: str, ran: list[str]) -> None:
    spec = _graph(_transforms("first", "a1", "a2"), ["start>first", "a1>a2", "a2>done"], {})
    branch = {"condition": {"type": "expr", "expr": "$.state.pick == 'a'"}, "to": "a1"}
    spec["edges"].append({"type": "conditional", "from": "first", "branches": [branch], "default_target": "done"})
    assert _steps_run(spec, {"pick": choice}) == ran
