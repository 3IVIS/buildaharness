"""The LangGraph export, compiled and run: what the generated code does, not what it looks like.

No model is called; the flows move values with tool_invoke, transform, subgraph and condition nodes.
"""

from __future__ import annotations

import json
import re
from itertools import pairwise
from pathlib import Path

import pytest

from compiler import compile_langgraph

pytest.importorskip("langgraph")


def _load(spec: dict, **tools: str) -> dict:
    """Compile and exec a flow. `tools` replaces the stub of that tool with a body, as a user would fill it in."""
    code, _ = compile_langgraph(spec)
    for name, body in tools.items():
        stub = f"raise NotImplementedError('Implement {name}')"
        assert stub in code
        code = code.replace(stub, body)
    namespace: dict = {}
    exec(compile(code, "<langgraph_generated>", "exec", dont_inherit=True), namespace)
    return namespace


def _flow(*nodes: dict, edges: list | None = None, state: tuple[str, ...] = (), **extra: object) -> dict:
    """A flow running the given nodes one after the other, unless edges are given."""
    ids = ["start", *[n["id"] for n in nodes], "done"]
    return {
        "spec_version": "0.2.0",
        "id": "generated",
        "name": "generated",
        "state_schema": {"type": "object", "properties": {k: {} for k in state}},
        "nodes": [{"id": "start", "type": "input"}, *nodes, {"id": "done", "type": "output"}],
        "edges": edges or [{"type": "direct", "from": a, "to": b} for a, b in pairwise(ids)],
        **extra,
    }


def _tool_node(**fields: object) -> dict:
    return {"id": "call", "type": "tool_invoke", "tool_id": "echo", **fields}


# ─── tool_invoke ─────────────────────────────────────────────────────────────


def test_input_map_passes_state_values_and_literals() -> None:
    spec = _flow(
        _tool_node(input_map={"text": "$.state.message", "mode": "loud"}, output_map={"result": "out"}),
        state=("message", "out"),
        tools={
            "echo": {
                "tool_ref": "echo",
                "input_schema": {"type": "object", "properties": {"text": {"type": "string"}, "mode": {}}},
            }
        },
    )
    graph = _load(spec, echo="return text + ':' + mode")["compiled"]
    assert graph.invoke({"message": "hello"})["out"] == "hello:loud"


def test_output_map_takes_fields_of_the_result_into_state_keys_not_declared_in_the_schema() -> None:
    spec = _flow(
        _tool_node(input_map={"query": "$.state.message"}, output_map={"result": "whole", "a.b": "part", "no": "gone"}),
        state=("message",),
        tools={"echo": {"tool_ref": "echo"}},
    )
    graph = _load(spec, echo='return \'{"a": {"b": 2}}\'')["compiled"]
    state = graph.invoke({"message": "hello"})
    assert (state["whole"], state["part"], state["gone"]) == ('{"a": {"b": 2}}', 2, None)


def test_output_map_values_may_be_written_as_state_paths() -> None:
    spec = _flow(
        _tool_node(input_map={"query": "x"}, output_map={"code": "$.state.status", "result": "all"}),
        tools={"echo": {"tool_ref": "echo"}},
    )
    graph = _load(spec, echo="return {'code': 200}")["compiled"]
    assert graph.invoke({}) == {"status": 200, "all": {"code": 200}}


def test_stub_takes_the_parameters_of_input_schema() -> None:
    spec = _flow(
        _tool_node(),
        tools={
            "echo": {
                "tool_ref": "echo",
                "input_schema": {
                    "type": "object",
                    "properties": {
                        "count": {"type": "integer", "default": 2},
                        "city": {"type": "string"},
                        "tags": {"type": ["array", "null"]},
                    },
                    "required": ["city"],
                },
            }
        },
        state=("city", "result"),
    )
    namespace = _load(spec, echo="return f'{city} {count} {tags}'")
    assert set(namespace["echo"].args) == {"city", "count", "tags"}
    # without an input_map the parameters are filled from the state fields of the same name
    assert namespace["compiled"].invoke({"city": "Oslo"})["result"] == "Oslo 2 None"


def test_stub_with_parameter_names_python_cannot_declare() -> None:
    spec = _flow(
        _tool_node(input_map={"max-results": "$.state.n", "class": "a"}, output_map={"result": "out"}),
        state=("n", "out"),
        tools={
            "echo": {
                "tool_ref": "echo",
                "source": "local",
                "input_schema": {"type": "object", "properties": {"max-results": {}, "class": {}}},
            }
        },
    )
    graph = _load(spec, echo="return str(sorted(kwargs.items()))")["compiled"]
    assert graph.invoke({"n": 3})["out"] == "[('class', 'a'), ('max-results', 3)]"


def test_unavailable_local_tool_reports_its_arguments() -> None:
    spec = _flow(
        _tool_node(input_map={"city": "$.state.city"}, output_map={"result": "out"}),
        state=("city", "out"),
        tools={
            "echo": {
                "tool_ref": "no_such_module_here:echo",
                "source": "local",
                "input_schema": {"type": "object", "properties": {"city": {"type": "string"}}},
            }
        },
    )
    assert '"city": "Oslo"' in _load(spec)["compiled"].invoke({"city": "Oslo"})["out"]


# ─── subgraph ────────────────────────────────────────────────────────────────

_CHILD = {"id": "shout", "type": "transform", "mode": "mapping", "mapping": [{"from": "$.state.text", "to": "reply"}]}


@pytest.mark.parametrize("output_map", [{"reply": "child_reply"}, {"$.subgraph.reply": "$.state.child_reply"}])
def test_subgraph_output_map_writes_the_childs_field_to_the_parents_key(output_map: dict) -> None:
    node = {
        "id": "sub",
        "type": "subgraph",
        "flow_ref": "child-flow",
        "input_map": {"text": "$.state.message"},
        "output_map": output_map,
    }
    parent = _load(_flow(node, state=("message",)))
    parent["child_flow_compiled"] = _load(_flow(_CHILD, state=("text", "reply")))["compiled"]
    assert parent["compiled"].invoke({"message": "hello"}) == {"message": "hello", "child_reply": "hello"}


def test_subgraph_that_is_not_wired_stops_the_run() -> None:
    node = {"id": "sub", "type": "subgraph", "flow_ref": "child-flow", "output_map": {"reply": "child_reply"}}
    graph = _load(_flow(node, state=("reply",)))["compiled"]
    # going on without the child would skip whatever it checks or asks
    with pytest.raises(RuntimeError, match="child-flow is not compiled"):
        graph.invoke({"reply": "from state"})


# ─── conditional edges ───────────────────────────────────────────────────────


def _say(node_id: str, key: str = "said") -> dict:
    """A node that writes its id to `said`, so a run shows which way it went."""
    return {
        "id": node_id,
        "type": "transform",
        "mode": "mapping",
        "mapping": [{"from": f"$.state.{node_id}", "to": key}],
    }


def _branching(source: str) -> dict:
    """start (-> first) -> a conditional edge from `source` -> a, b or the output."""
    nodes = [_say("a"), _say("b")]
    conditional = {
        "type": "conditional",
        "from": source,
        "branches": [
            {"condition": {"type": "expr", "expr": "$.state.message == 'yes'"}, "to": "a"},
            {"condition": {"type": "expr", "expr": "$.state.message == 'stop'"}, "to": "done"},
        ],
        "default_target": "b",
    }
    edges = [conditional, {"type": "direct", "from": "a", "to": "done"}, {"type": "direct", "from": "b", "to": "done"}]
    if source != "start":
        nodes.append(_say(source, "seen"))
        edges.append({"type": "direct", "from": "start", "to": source})
    return _flow(*nodes, edges=edges, state=("message", "a", "b", "said", "seen", "first"))


@pytest.mark.parametrize("source", ["start", "first"])
@pytest.mark.parametrize(("message", "said"), [("yes", "A"), ("no", "B"), ("stop", None)])
def test_conditional_edge_routes(source: str, message: str, said: str | None) -> None:
    graph = _load(_branching(source))["compiled"]
    assert graph.invoke({"message": message, "a": "A", "b": "B"}).get("said") == said


def test_two_conditional_edges_from_one_node_both_route() -> None:
    def edge(to: str) -> dict:
        branch = {"condition": {"type": "expr", "expr": "true"}, "to": to}
        return {"type": "conditional", "from": "start", "branches": [branch], "default_target": "done"}

    spec = _flow(_say("a", "x"), _say("b", "y"), edges=[edge("a"), edge("b")], state=("a", "b", "x", "y"))
    state = _load(spec)["compiled"].invoke({"a": "A", "b": "B"})
    assert (state["x"], state["y"]) == ("A", "B")


def test_conditional_edge_that_cannot_be_routed_is_left_with_a_warning() -> None:
    branch = {"condition": {"type": "fn_ref", "fn_ref": "my.module:test"}, "to": "a"}
    edges = [
        {"type": "direct", "from": "start", "to": "a"},
        {"type": "conditional", "from": "a", "branches": [branch], "default_target": "done"},
    ]
    code, warnings = compile_langgraph(_flow(_say("a"), edges=edges))
    assert "add_conditional_edges" not in code
    assert any("ConditionalEdge from 'a'" in w for w in warnings)


# ─── imports ─────────────────────────────────────────────────────────────────


PAUSE = {"id": "review", "type": "hitl_breakpoint", "prompt": "Approve?", "output_key": "answer"}
APPROVAL = {
    "id": "work",
    "type": "agent_role",
    "config": {"agent_ref": "w", "tool_approval": "human", "output_field": "work_result"},
}


@pytest.mark.parametrize(
    "node",
    [PAUSE, APPROVAL],
    ids=["hitl", "tool-approval"],
)
def test_a_flow_that_pauses_can_be_resumed_without_a_checkpoint_setting(node: dict) -> None:
    from langgraph.types import Command

    namespace = _load(_flow(node, agents=[{"id": "w", "role": "Writer"}], state=("answer",)))
    graph = namespace["compiled"]
    config = {"configurable": {"thread_id": "t"}}
    assert graph.invoke({}, config=config)["__interrupt__"]
    state = graph.invoke(Command(resume={"approved": False}), config=config)
    assert "__interrupt__" not in state
    expected = ({"approved": False}, "Tool call rejected by human reviewer.")
    assert state.get("answer", state.get("work_result")) in expected


def test_run_flow_of_a_pausing_flow_gives_each_call_its_own_thread() -> None:
    from langgraph.types import Command

    spec = _flow(PAUSE, state=("answer", "log"))
    spec["state_schema"]["properties"]["log"] = {"type": "array", "reducer": "append"}
    namespace = _load(spec)
    run_flow, graph = namespace["run_flow"], namespace["compiled"]
    run_flow({"log": ["a"]}, thread_id="mine")
    run_flow({"log": ["b"]})
    run_flow({"log": ["c"]})
    threads = {c.config["configurable"]["thread_id"] for c in graph.checkpointer.list(None)}
    assert len(threads) == 3
    state = graph.invoke(Command(resume="yes"), config={"configurable": {"thread_id": "mine"}})
    assert (state["log"], state["answer"]) == (["a"], "yes")


def test_a_flow_that_does_not_pause_gets_no_checkpointer() -> None:
    namespace = _load(_flow(_tool_node(), tools={"echo": {"tool_ref": "echo"}}))
    assert namespace["compiled"].checkpointer is None


def test_agent_with_human_tool_approval_pauses_for_a_person() -> None:
    node = {"id": "writer", "type": "agent_role", "config": {"agent_ref": "w", "tool_approval": "human"}}
    spec = _flow(node, agents=[{"id": "w", "role": "Writer"}], flow_config={"checkpoint": {"enabled": True}})
    graph = _load(spec)["compiled"]
    state = graph.invoke({}, config={"configurable": {"thread_id": "t"}})
    assert state["__interrupt__"][0].value["agent"] == "w"


_EXAMPLES = sorted((Path(__file__).resolve().parents[2] / "flows").glob("*.json"))


@pytest.mark.parametrize("flow", _EXAMPLES, ids=lambda p: p.stem)
def test_example_flows_import_what_they_use(flow: Path) -> None:
    code, _ = compile_langgraph(json.loads(flow.read_text()))
    imported = {
        name.strip() for line in re.findall(r"^from [\w.]+ import (.+)$", code, re.M) for name in line.split(",")
    }
    used = {name for name in ("interrupt", "Annotated") if re.search(rf"\b{name}[(\[]", code)}
    assert used <= imported


# ─── fail_branch ─────────────────────────────────────────────────────────────


def _failing(after: list[dict] | None = None, **fields: object) -> dict:
    """start -> call (a tool that may fail, else to `rescue`) -> next -> done, and rescue -> done."""
    node = _tool_node(
        input_map={"query": "$.state.message"},
        output_map={"result": "out"},
        fail_branch={"target": "rescue", "retry": {"max_attempts": 2}},
        **fields,
    )
    nodes = [node, _say("next", "x"), _say("rescue", "y"), *(after or [])]
    edges = [("start", "call"), ("call", "next"), ("next", "done"), ("rescue", "done")]
    return _flow(
        *nodes,
        edges=[{"type": "direct", "from": a, "to": b} for a, b in edges],
        state=("message", "next", "rescue", "x", "y"),
        tools={"echo": {"tool_ref": "echo"}},
    )


# fails every time for "bad", and the first time only for "flaky"
_ECHO = """seen = globals().setdefault('_calls', [])
    seen.append(query)
    if query == 'bad' or (query == 'flaky' and len(seen) == 1):
        raise ValueError('no ' + query)
    return query"""


@pytest.mark.parametrize(("message", "calls", "failed"), [("good", 1, False), ("flaky", 2, False), ("bad", 2, True)])
def test_fail_branch_target_runs_only_after_the_last_attempt_failed(message: str, calls: int, failed: bool) -> None:
    namespace = _load(_failing(), echo=_ECHO)
    state = namespace["compiled"].invoke({"message": message, "next": "N", "rescue": "R"})
    assert len(namespace["_calls"]) == calls
    assert (state.get("x"), state.get("y")) == ((None, "R") if failed else ("N", None))
    assert state["_fail_call"] == ("ValueError: no bad" if failed else None)


def test_fail_branch_also_holds_back_a_conditional_edge_of_the_node() -> None:
    spec = _failing()
    branch = {"condition": {"type": "expr", "expr": "true"}, "to": "next"}
    spec["edges"][1] = {"type": "conditional", "from": "call", "branches": [branch], "default_target": "done"}
    graph = _load(spec, echo=_ECHO)["compiled"]
    state = graph.invoke({"message": "bad", "next": "N", "rescue": "R"})
    assert (state.get("x"), state["y"]) == (None, "R")


def test_fail_branch_before_a_condition_node() -> None:
    route = {
        "id": "route",
        "type": "condition",
        "branches": [{"condition": {"type": "expr", "expr": "true"}, "target": "next"}],
        "default_target": "done",
    }
    spec = _failing(after=[route])
    spec["edges"][1] = {"type": "direct", "from": "call", "to": "route"}
    graph = _load(spec, echo=_ECHO)["compiled"]
    assert graph.invoke({"message": "bad", "next": "N", "rescue": "R"}).get("x") is None
    assert graph.invoke({"message": "ok", "next": "N", "rescue": "R"})["x"] == "N"


def test_fail_branch_does_not_swallow_a_pause_for_a_person() -> None:
    spec = _failing()
    spec["flow_config"] = {"checkpoint": {"enabled": True}}
    namespace = _load(spec, echo="from langgraph.types import interrupt\n    return interrupt('ok?')")
    state = namespace["compiled"].invoke({"message": "m"}, config={"configurable": {"thread_id": "t"}})
    assert state["__interrupt__"][0].value == "ok?"


def test_fail_branch_to_a_node_outside_the_graph_still_raises() -> None:
    spec = _failing()
    spec["nodes"][1]["fail_branch"] = {"target": "nowhere"}
    _, warnings = compile_langgraph(spec)
    assert any("not part of the graph" in w for w in warnings)
    graph = _load(spec, echo=_ECHO)["compiled"]
    with pytest.raises(RuntimeError, match="no bad"):
        graph.invoke({"message": "bad"})


# ─── $. paths ────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("path", "found"),
    [
        ("$.state.items[0]", "a"),
        ("$.state.items[1].name", "b"),
        ("$.items[0]", "a"),
        ("$.state.items.0", "a"),
        ("$.state.grid[1][0]", 3),
        ("$.state.items[2]", None),
        ("$.state.items[0].name", None),
        ("$.state.items.name", None),
        ("$.state.missing[0]", None),
        ("", None),
    ],
)
def test_path_lookup_reads_list_items(path: str, found: object) -> None:
    resolve = _load(_flow(_say("a")))["_resolve"]
    assert resolve({"items": ["a", {"name": "b"}], "grid": [[1, 2], [3]]}, path) == found


def test_condition_on_a_list_item() -> None:
    route = {
        "id": "route",
        "type": "condition",
        "branches": [{"condition": {"type": "expr", "expr": "$.state.items[0] == 'go'"}, "target": "a"}],
        "default_target": "b",
    }
    edges = [{"type": "direct", "from": x, "to": y} for x, y in [("start", "route"), ("a", "done"), ("b", "done")]]
    spec = _flow(route, _say("a"), _say("b"), edges=edges, state=("a", "b", "said"))
    spec["state_schema"]["properties"]["items"] = {"type": "array"}
    graph = _load(spec)["compiled"]
    assert graph.invoke({"items": ["go"], "a": "A", "b": "B"})["said"] == "A"


def test_output_map_reads_a_list_item_of_the_result() -> None:
    spec = _flow(
        _tool_node(input_map={"query": "x"}, output_map={"hits[1]": "second"}),
        tools={"echo": {"tool_ref": "echo"}},
    )
    assert _load(spec, echo="return {'hits': ['a', 'b']}")["compiled"].invoke({}) == {"second": "b"}


# ─── ordering against a missing value ────────────────────────────────────────


def _routed(condition: dict, kind: str) -> dict:
    """start -> a when the condition holds, else b; through a condition node or a conditional edge."""
    ends = [{"type": "direct", "from": "a", "to": "done"}, {"type": "direct", "from": "b", "to": "done"}]
    state = ("score", "a", "b", "said")
    if kind == "edge":
        branch = {"condition": {"type": "expr", **condition}, "to": "a"}
        edge = {"type": "conditional", "from": "start", "branches": [branch], "default_target": "b"}
        spec = _flow(_say("a"), _say("b"), edges=[edge, *ends], state=state)
    else:
        route = {
            "id": "route",
            "type": "condition",
            "branches": [{"condition": {"type": "expr", **condition}, "target": "a"}],
            "default_target": "b",
        }
        edges = [{"type": "direct", "from": "start", "to": "route"}, *ends]
        spec = _flow(route, _say("a"), _say("b"), edges=edges, state=state)
    spec["state_schema"]["properties"]["score"] = {"type": "number"}
    return spec


@pytest.mark.parametrize("kind", ["node", "edge"])
@pytest.mark.parametrize(
    ("condition", "missing", "five"),
    [
        ({"expr": "$.state.score > 3 && $.state.score < 10"}, "B", "A"),
        ({"expr": "$.state.score >= 5 || $.state.score <= -1"}, "B", "A"),
        ({"expr": "3 < $.state.score"}, "B", "A"),
        ({"expr": "!($.state.score > 3)"}, "A", "B"),
        ({"expr": "($.state.score > 3) == true"}, "B", "A"),
        ({"expr": "$.state.score > 3"}, "B", "A"),
        ({"expr": "$.state.score", "op": "gt", "value": 3}, "B", "A"),
        ({"expr": "$.state.score", "op": "lte", "value": 5}, "B", "A"),
        ({"expr": "(($.state.score)) > 3"}, "B", "A"),
        ({"expr": "$.state.score > null"}, "B", "B"),
    ],
)
def test_ordering_is_false_for_a_missing_value(kind: str, condition: dict, missing: str, five: str) -> None:
    graph = _load(_routed(condition, kind))["compiled"]
    assert graph.invoke({"a": "A", "b": "B"})["said"] == missing
    assert graph.invoke({"a": "A", "b": "B", "score": 5})["said"] == five
