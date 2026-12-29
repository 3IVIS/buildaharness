"""Strings from a flow must never become code in what a compiler generates (see codegen_guard.py)."""

from __future__ import annotations

import ast
import copy
import json
import warnings
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from codegen_guard import UnsafeSpecError, check_expression, prepare_for_codegen
from compiler import (
    CompilerError,
    compile_crewai,
    compile_langgraph,
    compile_maf,
    compile_many,
    compile_mastra,
)

FLOWS = sorted((Path(__file__).resolve().parents[2] / "flows").glob("*.json"))
# The runtimes that generate Python, so their output can be parsed here.
PYTHON_RUNTIMES = ["langgraph", "crewai", "microsoft_agent_framework"]
MARKER = "ZZMARKER"
PAYLOADS = [
    f"{MARKER}()",
    f"\n{MARKER}()\n#",
    f'"""\n{MARKER}()\n"""',
    f"'\n{MARKER}()\n#",
    f'"+{MARKER}()+"',
    f"$.state.a && {MARKER}()",
    "\\",
    # without parentheses: enough to read a value into a hand-quoted string
    f"' or {MARKER}.environ or '",
    f"it's {MARKER}",
]


@pytest.mark.parametrize(
    "expression",
    [
        "$.state.answer",
        "$.state.answer == 'ok'",
        "$.state.items[0].score >= 0.5 && !$.state.done",
        "$.last_message contains 'VERDICT'",
        "($.state.a == true || $.state.b != null) and not $.state.c",
        "True",
        "",
    ],
)
def test_ordinary_expressions_are_accepted(expression: str) -> None:
    check_expression(expression)


@pytest.mark.parametrize(
    "expression",
    [
        "len('x') > 0",
        "len('x') > 0 && True",
        "__import__('os')",
        "$.state.a && open('f')",
        "$.state.a.__class__()",
        "$.state['a']",
        "state.get('message') == 'yes'",
        "$.state.a == '{x}'",
        "$.state.a == 'a\\' b'",
        "1; 2",
        "(1)(2)",
        "$.state.a ==",
    ],
)
def test_anything_else_is_refused(expression: str) -> None:
    with pytest.raises(UnsafeSpecError):
        check_expression(expression)


@pytest.mark.parametrize("flow", FLOWS, ids=lambda p: p.stem)
def test_the_example_flows_are_unchanged_by_the_guard(flow: Path) -> None:
    spec = json.loads(flow.read_text())
    assert prepare_for_codegen(spec) == spec


def _sites(value: object, path: tuple = ()) -> Iterator[tuple]:
    if isinstance(value, dict):
        for key, item in value.items():
            yield (*path, ("key", key))
            yield from _sites(item, (*path, key))
    elif isinstance(value, list):
        for index, item in enumerate(value):
            yield from _sites(item, (*path, index))
    else:
        yield (*path, ("value", None))


def _mutate(spec: dict, site: tuple, payload: str, append: bool) -> dict:
    result = copy.deepcopy(spec)
    *path, (kind, key) = site
    parent: Any = None
    node: Any = result
    for step in path:
        parent, node = node, node[step]
    if kind == "key":
        node[key + payload if append else payload] = node.pop(key)
    else:
        parent[path[-1]] = node + payload if append and isinstance(node, str) else payload
    return result


def _cases() -> Iterator[tuple[str, dict]]:
    """Every distinct place in the example flows, with each payload put there."""
    seen: set[str] = set()
    for flow in FLOWS:
        spec = json.loads(flow.read_text())
        for site in _sites(spec):
            *path, (kind, _) = site
            node: object = spec
            parts = []
            for step in path:
                node = node[step]  # type: ignore[index]
                is_typed = isinstance(step, int) and isinstance(node, dict) and "type" in node
                parts.append(f"[{node['type']}]" if is_typed else "[]" if isinstance(step, int) else str(step))  # type: ignore[index]
            signature = ".".join(parts) + kind
            if signature in seen:
                continue
            seen.add(signature)
            for payload in PAYLOADS:
                for append in (False, True):
                    yield f"{flow.stem}:{signature}:{payload!r}", _mutate(spec, site, payload, append)


def _marker_is_code(code: str) -> bool:
    return any(
        (isinstance(node, ast.Name) and MARKER in node.id) or (isinstance(node, ast.Attribute) and MARKER in node.attr)
        for node in ast.walk(ast.parse(code))
    )


@pytest.mark.parametrize("runtime", PYTHON_RUNTIMES)
def test_no_string_in_a_flow_becomes_code(runtime: str) -> None:
    compiled = 0
    failures: list[str] = []
    cases = list(_cases())
    results = compile_many([spec for _, spec in cases], runtime)
    with warnings.catch_warnings():
        warnings.simplefilter("ignore")
        for (name, _), result in zip(cases, results, strict=True):
            if isinstance(result, CompilerError):  # refusing, or failing to compile, leaves no code to run
                continue
            compiled += 1
            try:
                if _marker_is_code(result[0]):
                    failures.append(f"code: {name}")
            except (SyntaxError, ValueError):
                failures.append(f"does not parse: {name}")
    assert compiled > 1000
    assert failures == []


@pytest.mark.parametrize("compiler", [compile_langgraph, compile_crewai, compile_maf, compile_mastra])
def test_every_compiler_refuses_an_unsafe_spec(compiler) -> None:
    spec = json.loads(FLOWS[1].read_text())
    spec["nodes"][0]["id"] = "a')\nraise SystemExit\n#"
    with pytest.raises(CompilerError, match=r"cannot be compiled safely|not allowed|must"):
        compiler(spec)


@pytest.mark.parametrize(
    "node",
    [
        {"id": "a", "type": "agent_debate", "config": {"max_rounds": "2: pass"}},
        {"id": "a", "type": "world_model", "harness_config": {"max_beliefs_shown": "1]; x()"}},
        {"id": "a", "type": "world_model", "harness_config": {"anything": "1]; x()"}},
        {"id": "a", "type": "world_model", "harness_config": {"show_observations": "x()"}},
    ],
)
def test_settings_written_into_code_must_have_their_type(node: dict) -> None:
    with pytest.raises(UnsafeSpecError):
        prepare_for_codegen({"nodes": [node]})


def test_mastra_template_strings_cannot_be_closed_with_a_backslash() -> None:
    flow = {
        "id": "x",
        "nodes": [
            {"id": "in", "type": "input"},
            {"id": "ask", "type": "llm_call", "prompt_template": "a\\`+process.exit()+`"},
        ],
        "edges": [{"from": "in", "to": "ask"}],
    }
    code, _ = compile_mastra(flow)
    assert "a\\\\\\`+process.exit()+\\`" in code


def test_the_validator_refuses_what_the_compilers_would() -> None:
    from validate import HTTPException, validate_spec

    spec = json.loads(FLOWS[1].read_text())
    condition = next(n for n in spec["nodes"] if n["type"] == "condition")
    condition["branches"][0]["condition"]["expr"] = "len('x') > 0 && True"
    with pytest.raises(HTTPException) as refused:
        validate_spec(spec)
    assert refused.value.status_code == 400


@pytest.mark.parametrize("agent_id", ["it's complex", "a' or secrets or 'b"])
def test_an_agent_id_cannot_hold_quotes(agent_id: str) -> None:
    with pytest.raises(UnsafeSpecError):
        prepare_for_codegen({"nodes": [{"id": "a", "type": "agent_role", "config": {"agent_ref": agent_id}}]})


def test_an_mcp_address_may_name_environment_variables() -> None:
    spec = {"nodes": [], "tools": {"t": {"tool_ref": "x", "source": "mcp", "mcp_server_url": "${MCP_URL}/sse?k=1"}}}
    assert prepare_for_codegen(spec) == spec


def _mapped(mapping: list[dict[str, str]]) -> str:
    nodes = [{"id": "in", "type": "input"}, {"id": "t", "type": "transform", "mapping": mapping}]
    code, _ = compile_mastra({"id": "f", "nodes": nodes, "edges": [{"from": "in", "to": "t"}]})
    return code


@pytest.mark.parametrize("source", ["process.env.OPENAI_API_KEY", "globalThis.process"])
def test_a_mapping_source_that_is_not_a_state_path_is_text(source: str) -> None:
    assert f'out["x"] = {json.dumps(source)}' in _mapped([{"from": source, "to": "x"}])


def test_a_mapping_path_only_reads_quoted_properties_of_the_state() -> None:
    code = _mapped([{"from": "$.state.a[process.env.KEY]", "to": "x"}])
    assert 'out["x"] = (state?.["a"]?.["process"]?.["env"]?.["KEY"] ?? null)' in code


def test_a_mapping_source_that_is_a_state_path_is_read() -> None:
    code = _mapped([{"from": "$.state.a.b", "to": "x"}, {"from": "$.output.x", "to": "$.output.y"}])
    assert 'out["x"] = (state?.["a"]?.["b"] ?? null)' in code
    assert 'out["y"] = (out?.["x"] ?? null)' in code


@pytest.mark.parametrize("value", [[["a"]], ["a"], {"a": "b"}])
@pytest.mark.parametrize("field", ["output_key", "store_id", "flow_ref", "fn_ref", "tool_ref", "expr"])
def test_a_setting_that_names_one_thing_takes_no_list_or_object(field: str, value: object) -> None:
    with pytest.raises(UnsafeSpecError, match="must be a single value"):
        prepare_for_codegen({"nodes": [{"id": "n", "type": "llm_call", field: value}]})


def test_a_nested_list_of_names_is_checked_item_by_item() -> None:
    with pytest.raises(UnsafeSpecError, match="must be text"):
        prepare_for_codegen({"nodes": [{"id": "n", "type": "parallel_join", "wait_for": [["a\nb"]]}]})
    with pytest.raises(UnsafeSpecError, match="not allowed"):
        prepare_for_codegen({"nodes": [{"id": "n", "type": "parallel_join", "wait_for": ["a\nb"]}]})


def test_a_schema_may_have_a_property_with_a_setting_name() -> None:
    spec = {"state_schema": {"properties": {"output_key": {"type": "string"}}}}
    assert prepare_for_codegen(spec) == spec
