"""Canvas node compilers (generated code) must keep working on the TS-shaped state the runtime builds."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from harness.runtime import HarnessRunOptions, HarnessRuntime, initialize_harness_state

# Tests the text of the in-process ('local') node code on Python state; service mode writes other code, whose
# counterpart is test_harness_service_mode.py (116 captured cases against a real service).
pytestmark = pytest.mark.local_only("D3: runs the local node code text in-process on Python state")

# The code strings come from the TypeScript compiler's golden file (packages/compiler/src/harness-nodes.ts is the
# only generator now); this test checks they still run on the state the runtime builds.
GOLDEN = Path(__file__).resolve().parents[2] / "packages" / "compiler" / "fixtures" / "golden" / "harness-nodes.json"
_CASES: list[dict[str, Any]] = json.loads(GOLDEN.read_text(encoding="utf-8"))


def _code(node_type: str, config: dict[str, Any], args: list[str]) -> str:
    for case in _CASES:
        if case["type"] == node_type and case["config"] == config and case["args"] == args and not case["model"]:
            return str(case["code"])
    raise AssertionError(f"no golden case for {node_type} {config} {args}")


def _run(code: str, ns: dict[str, Any]) -> None:
    exec(compile(code, "<generated>", "exec"), ns)


def _namespace() -> dict[str, Any]:
    init = initialize_harness_state("obj", success_criteria=["a", "b"])
    return {
        # the short names are the variable names the golden cases were generated with
        "wm": init.world_model,
        "es": init.evidence_store,
        "diag": init.diagnostics,
        "tg": init.task_graph,
        "ss": init.strategy_state,
        "res": None,
        "man": None,
        "world_model": init.world_model,
        "evidence_store": init.evidence_store,
        "diagnostics": init.diagnostics,
        "hypothesis_set": init.hypothesis_set,
        "task_graph": init.task_graph,
        "strategy_state": init.strategy_state,
        "tool_manifest": None,
        "success_criteria": ["a"],
        "assumptions": [],
        "task_risk": "LOW",
        "tool_output": "hello",
        "state": {},
    }


def test_evidence_pipeline_nodes_exec_on_ts_state() -> None:
    ns = _namespace()
    ns["evidence_store"].tool_availability_manifest.clear()
    _run(_code("gather_evidence", {}, ["es"]), ns)
    ev = ns["evidence_store"].observations[0]
    assert isinstance(ev.freshness, str) and "T" in ev.freshness  # ISO, as in TS
    _run(_code("apply_tool_reliability", {}, ["es", "diag"]), ns)
    _run(_code("update_world_model", {}, ["wm", "es"]), ns)
    assert [o.content for o in ns["world_model"].observations] == ["hello"]


def test_state_nodes_exec_on_ts_state() -> None:
    ns = _namespace()
    for node_type, config, args in [
        ("hypothesis_set", {"max_hypotheses_shown": 2}, ["wm", "es"]),
        ("control_state", {}, ["diag", "wm"]),
        ("task_graph_node", {}, ["tg"]),
        ("recovery_node", {}, []),
        ("world_model", {}, ["wm"]),
        ("reviewer_pass", {}, []),
    ]:
        _run(_code(node_type, config, args), ns)
    assert ns["control_state"].permission in {"ALLOW", "DENY"}
    assert ns["reviewer_result"].reopened_task_ids == []


def test_verification_gate_output_feeds_the_runtime_gate() -> None:
    ns = _namespace()
    ns["res"] = {"completed": True}
    _run(_code("verification_gate", {}, ["res", "man"]), ns)
    assert ns["verify_result"].has_critical_failure is False


def test_runtime_state_round_trips_through_node_output_shapes() -> None:
    result = HarnessRuntime().run("obj", ["a"], HarnessRunOptions(skip_reviewer_pass=True))
    ns = _namespace()
    ns["wm"] = result.context.world_model
    _run(_code("world_model", {}, ["wm"]), ns)
    assert ns["wm_snapshot"]["generation_id"] == result.context.world_model.generation_id
