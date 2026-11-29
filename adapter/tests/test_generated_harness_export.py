"""
The harness node types in the LangGraph and Microsoft Agent Framework exports: the generated code is run, and what
each node did to the harness state and added to the flow state is checked. No model is called.
"""

from __future__ import annotations

import asyncio
from concurrent.futures import ThreadPoolExecutor
from itertools import pairwise
from types import SimpleNamespace
from typing import Any

import pytest

from compiler import compile_langgraph, compile_maf
from harness.escalation import EscalationHalt
from harness.evidence import Evidence
from harness.world_model import Belief, Contradiction
from tests.exports.baseline import HARNESS_TYPES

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


class Export:
    def __init__(self, runtime: str, spec: dict) -> None:
        pytest.importorskip(_MODULE[runtime])
        self.runtime = runtime
        code, self.warnings = (compile_langgraph if runtime == "langgraph" else compile_maf)(spec)
        self.code = code
        self.ns: dict[str, Any] = {}
        exec(compile(code, "<generated>", "exec", dont_inherit=True), self.ns)
        # LangGraph builds a harness state per run: give every run of this export one object, to seed and inspect
        self.pinned: Any = None
        if runtime == "langgraph" and "_build_harness_run_state" in self.ns:
            self.pinned = self.ns["_build_harness_run_state"]("pinned")
            self.ns["_build_harness_run_state"] = lambda _run_id: self.pinned

    @property
    def harness(self) -> Any:
        return self.pinned if self.runtime == "langgraph" else self.ns["_harness_state"]

    def run(self, **inputs: Any) -> dict:
        state = {"message": "hello", **inputs}
        if self.runtime == "langgraph":
            return self.ns["compiled"].invoke(state)
        return asyncio.run(self.ns["_run_flow_async"](state))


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
def test_update_world_model_infers_beliefs_with_the_default_model(runtime: str) -> None:
    node = ("update_world_model", {"integration_mode": "infer_beliefs"})
    export = Export(runtime, _flow(GATHER, node, model_defaults={"model": "my-model"}))
    asked: list[str] = []

    def answer(_node_id: str, model: str, _llm: Any, _messages: list) -> Any:
        asked.append(model)
        evidence_id = export.harness.world_model.observations[0].id
        return SimpleNamespace(
            content=f'{{"beliefs": [{{"statement": "greeted", "derived_from": ["{evidence_id}"]}}]}}'
        )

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
    task = SimpleNamespace(id="t1", status="COMPLETE", abstraction_level=0, description="t", depends_on=[])
    export.harness.task_graph.tasks.append(task)
    export.run()
    assert export.harness.pending_reviewer_verdict.severity in ("MEDIUM", "HIGH")
    assert task.status == "PENDING"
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


# ── LangGraph: a BLOCKED control state stops the flow's actions ───────────────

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


@pytest.mark.parametrize("kind", ACTIONS)
def test_a_blocked_control_state_stops_the_flow_before_it_acts(kind: str) -> None:
    export = Export("langgraph", _guarded(kind))
    _blocked(export)
    # a node that ran would fail on one of these instead
    export.ns["_make_llm"] = export.ns["_store_get"] = export.ns["_store_set"] = export.ns["echo"] = None
    with pytest.raises(EscalationHalt) as halt:
        export.run()
    assert halt.value.blocker.reason == "blocked_state"
    assert "'h1'" in halt.value.blocker.current_task_summary


def test_a_blocked_flow_is_not_retried_or_sent_to_the_fail_branch() -> None:
    spec = _guarded("tool_invoke", fail_branch={"target": "h2"})
    spec["nodes"].insert(3, {"id": "h2", "type": "world_model"})
    spec["edges"].append({"type": "direct", "from": "h2", "to": "done"})
    export = Export("langgraph", spec)
    _blocked(export)
    with pytest.raises(EscalationHalt):
        export.run()


@pytest.mark.parametrize("severity", [None, "HIGH"])
def test_a_control_state_that_is_not_blocked_lets_the_flow_act(severity: str | None) -> None:
    export = Export("langgraph", _guarded("memory_write"))
    if severity:
        export.harness.world_model.add_contradiction(_contradiction(severity))
    export.run()
    assert export.ns["_store_get"]("s", "hello") == "hello"


def test_a_blocked_flow_may_still_route_to_a_person() -> None:
    spec = _flow(("control_state", None), ("hitl_breakpoint", None))
    spec["nodes"][2].update(prompt="Blocked. What now?", output_key="answer")
    export = Export("langgraph", spec)
    _blocked(export)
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
    assert graph.invoke({"message": "hello"}, config=_thread("t"))["control_state"] == "BLOCKED"
    export.harness.world_model.contradictions.clear()  # the person repaired it
    from langgraph.types import Command

    graph.invoke(Command(resume="done"), config=_thread("t"))
    assert export.ns["_store_get"]("s", "hello") == "hello"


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
