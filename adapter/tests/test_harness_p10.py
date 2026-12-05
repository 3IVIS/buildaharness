"""
Phase 10 acceptance tests — Canvas Node Types & UI.

Tests T01–T30 as specified in plan/phase_10_plan.html.
All tests are infrastructure-free (no Postgres required).

Run with: pytest adapter/tests/test_harness_p10.py -v
"""

from __future__ import annotations

import sys
import uuid
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

from harness.evidence import Evidence, EvidenceStore
from harness.hypothesis import Hypothesis, HypothesisSet
from harness.task_graph import Task, TaskGraph
from harness.world_model import Belief, Observation, WorldModel

# ─── Helpers / fixtures ──────────────────────────────────────────────────────


def _make_world_model() -> WorldModel:
    wm = WorldModel()
    wm.add_observation(Observation(id="obs-1", content="error in module X", source="linter"))
    wm.add_belief(Belief(id="b-1", statement="module X has error", confidence=0.8, derived_from=["obs-1"]))
    return wm


def _make_evidence_store() -> EvidenceStore:
    store = EvidenceStore()
    store.append(
        Evidence(
            id=str(uuid.uuid4()),
            obs="obs1",
            reliability="HIGH",
            source="linter",
            evidence_type="OBSERVATION",
            freshness="2026-01-01T00:00:00+00:00",
        )
    )
    return store


def _make_hypothesis_set() -> HypothesisSet:
    return HypothesisSet(
        active=[
            Hypothesis(
                id=f"h-{i}",
                explanation=f"hyp {i}",
                confidence=0.5,
                predicted_observations=[],
                discriminating_evidence=[],
                generation_sources=["symptom_inference"],
            )
            for i in range(4)
        ],
        eliminated=[],
    )


def _make_task_graph() -> TaskGraph:
    tg = TaskGraph(
        tasks=[
            Task(id="t1", description="task 1", status="PENDING", completed_evidence=[], abstraction_level=0),
            Task(id="t2", description="task 2", status="COMPLETE", completed_evidence=["ev1"], abstraction_level=0),
        ]
    )
    return tg


def _make_harness_spec(node: dict) -> dict:
    return {
        "spec_version": "1.0.0",
        "id": "test-flow",
        "name": "Test",
        "harness_meta": {"harness_version": "1.0", "enabled": True},
        "nodes": [
            {"id": "in", "type": "input", "position": {"x": 0, "y": 0}, "output_schema": {}},
            node,
            {"id": "out", "type": "output", "position": {"x": 300, "y": 0}},
        ],
        "edges": [
            {"id": "e1", "type": "direct", "from": "in", "to": node["id"]},
            {"id": "e2", "type": "direct", "from": node["id"], "to": "out"},
        ],
    }


def _validate(spec: dict) -> None:
    """Thin wrapper that calls validate_spec and converts HTTPException to plain exception."""
    import sys

    sys.path.insert(0, str(Path(__file__).parent.parent.parent / "adapter"))
    from adapter.validate import validate_spec

    validate_spec(spec)


def _validate_spec(spec: dict) -> None:
    """Call adapter.validate.validate_spec and let HTTPException propagate."""
    from validate import validate_spec

    validate_spec(spec)


# ══════════════════════════════════════════════════════════════════════════════
# P10.1 — World Model node (T01–T03)
# ══════════════════════════════════════════════════════════════════════════════


def test_t01_world_model_node_validates():
    """T01 · validate_spec accepts world_model node with display_mode=summary, max_beliefs_shown=10."""
    from validate import validate_spec

    node = {
        "id": "wm-1",
        "type": "world_model",
        "position": {"x": 150, "y": 0},
        "harness_config": {"display_mode": "summary", "max_beliefs_shown": 10},
    }
    validate_spec(_make_harness_spec(node))  # must not raise


def test_t02_world_model_invalid_display_mode_rejected():
    """T02 · validate_spec rejects world_model node with display_mode="invalid"."""
    from validate import HTTPException, validate_spec

    node = {
        "id": "wm-1",
        "type": "world_model",
        "position": {"x": 150, "y": 0},
        "harness_config": {"display_mode": "invalid"},
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(_make_harness_spec(node))
    assert exc_info.value.status_code == 400
    assert "display_mode" in exc_info.value.detail


# ══════════════════════════════════════════════════════════════════════════════
# P10.2 — Hypothesis Set node (T04–T06)
# ══════════════════════════════════════════════════════════════════════════════


def test_t04_hypothesis_set_node_validates():
    """T04 · validate_spec accepts hypothesis_set node with max_hypotheses_shown=5."""
    from validate import validate_spec

    node = {
        "id": "hs-1",
        "type": "hypothesis_set",
        "position": {"x": 150, "y": 0},
        "harness_config": {"max_hypotheses_shown": 5},
    }
    validate_spec(_make_harness_spec(node))


def test_t05_hypothesis_set_max_zero_rejected():
    """T05 · validate_spec rejects hypothesis_set with max_hypotheses_shown=0."""
    from validate import HTTPException, validate_spec

    node = {
        "id": "hs-1",
        "type": "hypothesis_set",
        "position": {"x": 150, "y": 0},
        "harness_config": {"max_hypotheses_shown": 0},
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(_make_harness_spec(node))
    assert exc_info.value.status_code == 400
    assert "max_hypotheses_shown" in exc_info.value.detail


# ══════════════════════════════════════════════════════════════════════════════
# P10.3 — Control State node (T07–T09)
# ══════════════════════════════════════════════════════════════════════════════


def test_t07_control_state_node_validates():
    """T07 · validate_spec accepts control_state node with no harness_config required."""
    from validate import validate_spec

    node = {
        "id": "cs-1",
        "type": "control_state",
        "position": {"x": 150, "y": 0},
    }
    validate_spec(_make_harness_spec(node))


def test_t08_control_state_rejected_without_harness_enabled():
    """T08 · validate_spec rejects control_state node when harness_meta.enabled is absent."""
    from validate import HTTPException, validate_spec

    spec = {
        "spec_version": "1.0.0",
        "id": "test-flow",
        "name": "Test",
        "nodes": [
            {"id": "in", "type": "input", "position": {"x": 0, "y": 0}, "output_schema": {}},
            {"id": "cs-1", "type": "control_state", "position": {"x": 150, "y": 0}},
            {"id": "out", "type": "output", "position": {"x": 300, "y": 0}},
        ],
        "edges": [
            {"id": "e1", "type": "direct", "from": "in", "to": "cs-1"},
            {"id": "e2", "type": "direct", "from": "cs-1", "to": "out"},
        ],
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(spec)
    assert exc_info.value.status_code == 400
    assert "harness_meta.enabled" in exc_info.value.detail


# ══════════════════════════════════════════════════════════════════════════════
# P10.4 — Task Graph node (T10–T12)
# ══════════════════════════════════════════════════════════════════════════════


def test_t10_task_graph_node_validates():
    """T10 · validate_spec accepts task_graph_node with max_tasks_shown=20."""
    from validate import validate_spec

    node = {
        "id": "tg-1",
        "type": "task_graph_node",
        "position": {"x": 150, "y": 0},
        "harness_config": {"max_tasks_shown": 20},
    }
    validate_spec(_make_harness_spec(node))


def test_t11_task_graph_max_zero_rejected():
    """T11 · validate_spec rejects task_graph_node with max_tasks_shown=0."""
    from validate import HTTPException, validate_spec

    node = {
        "id": "tg-1",
        "type": "task_graph_node",
        "position": {"x": 150, "y": 0},
        "harness_config": {"max_tasks_shown": 0},
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(_make_harness_spec(node))
    assert exc_info.value.status_code == 400
    assert "max_tasks_shown" in exc_info.value.detail


# ══════════════════════════════════════════════════════════════════════════════
# P10.5 — Verification Gate node (T13–T15)
# ══════════════════════════════════════════════════════════════════════════════


def test_t13_verification_gate_unknown_layer_rejected():
    """T13 · validate_spec rejects verification_gate with unknown enabled_layer."""
    from validate import HTTPException, validate_spec

    node = {
        "id": "vg-1",
        "type": "verification_gate",
        "position": {"x": 150, "y": 0},
        "harness_config": {"enabled_layers": ["syntax", "not_a_real_layer"]},
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(_make_harness_spec(node))
    assert exc_info.value.status_code == 400
    assert "not_a_real_layer" in exc_info.value.detail


def test_t14_verification_gate_valid_layers_accepted():
    """T14 · validate_spec accepts verification_gate with enabled_layers=["syntax","unit"]."""
    from validate import validate_spec

    node = {
        "id": "vg-1",
        "type": "verification_gate",
        "position": {"x": 150, "y": 0},
        "harness_config": {"enabled_layers": ["syntax", "unit"]},
    }
    validate_spec(_make_harness_spec(node))


# ══════════════════════════════════════════════════════════════════════════════
# P10.6 — Recovery node (T16–T18)
# ══════════════════════════════════════════════════════════════════════════════


def test_t16_recovery_node_validates():
    """T16 · validate_spec accepts recovery_node with strategy_order_override=["MINIMAL_FIX","ESCALATE"]."""
    from validate import validate_spec

    node = {
        "id": "rn-1",
        "type": "recovery_node",
        "position": {"x": 150, "y": 0},
        "harness_config": {"strategy_order_override": ["MINIMAL_FIX", "ESCALATE"]},
    }
    validate_spec(_make_harness_spec(node))


def test_t17_recovery_node_unknown_strategy_rejected():
    """T17 · validate_spec rejects recovery_node with unknown strategy in strategy_order_override."""
    from validate import HTTPException, validate_spec

    node = {
        "id": "rn-1",
        "type": "recovery_node",
        "position": {"x": 150, "y": 0},
        "harness_config": {"strategy_order_override": ["MINIMAL_FIX", "NOT_A_STRATEGY"]},
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(_make_harness_spec(node))
    assert exc_info.value.status_code == 400
    assert "NOT_A_STRATEGY" in exc_info.value.detail


# ══════════════════════════════════════════════════════════════════════════════
# P10.7 — Evidence Store node (T19–T21)
# ══════════════════════════════════════════════════════════════════════════════


def test_t19_evidence_store_node_validates():
    """T19 · validate_spec accepts evidence_store_node with max_evidence_shown=20."""
    from validate import validate_spec

    node = {
        "id": "es-1",
        "type": "evidence_store_node",
        "position": {"x": 150, "y": 0},
        "harness_config": {"max_evidence_shown": 20},
    }
    validate_spec(_make_harness_spec(node))


def test_t20_evidence_store_max_zero_rejected():
    """T20 · validate_spec rejects evidence_store_node with max_evidence_shown=0."""
    from validate import HTTPException, validate_spec

    node = {
        "id": "es-1",
        "type": "evidence_store_node",
        "position": {"x": 150, "y": 0},
        "harness_config": {"max_evidence_shown": 0},
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(_make_harness_spec(node))
    assert exc_info.value.status_code == 400
    assert "max_evidence_shown" in exc_info.value.detail


# ══════════════════════════════════════════════════════════════════════════════
# P10.8 — Experience Store node (T22–T24)
# ══════════════════════════════════════════════════════════════════════════════


def test_t22_experience_store_node_validates():
    """T22 · validate_spec accepts experience_store_node with no required harness_config."""
    from validate import validate_spec

    node = {
        "id": "xp-1",
        "type": "experience_store_node",
        "position": {"x": 150, "y": 0},
    }
    validate_spec(_make_harness_spec(node))


# ══════════════════════════════════════════════════════════════════════════════
# P10.9 — Reviewer Pass node (T25–T27)
# ══════════════════════════════════════════════════════════════════════════════


def test_t25_reviewer_pass_node_validates():
    """T25 · validate_spec accepts reviewer_pass node."""
    from validate import validate_spec

    node = {
        "id": "rp-1",
        "type": "reviewer_pass",
        "position": {"x": 150, "y": 0},
    }
    validate_spec(_make_harness_spec(node))


# ══════════════════════════════════════════════════════════════════════════════
# P10.10 — Integration / dispatch table (T28–T30)
# ══════════════════════════════════════════════════════════════════════════════


def test_t29_all_p10_validators_accept_valid_configs():
    """T29 · All 9 P10 validate_harness_configs branches run without error for valid configs."""
    from validate import validate_spec

    p10_nodes = [
        {
            "id": "wm-1",
            "type": "world_model",
            "position": {"x": 0, "y": 0},
            "harness_config": {"display_mode": "summary", "max_beliefs_shown": 5},
        },
        {
            "id": "hs-1",
            "type": "hypothesis_set",
            "position": {"x": 0, "y": 0},
            "harness_config": {"max_hypotheses_shown": 3},
        },
        {"id": "cs-1", "type": "control_state", "position": {"x": 0, "y": 0}},
        {
            "id": "tg-1",
            "type": "task_graph_node",
            "position": {"x": 0, "y": 0},
            "harness_config": {"max_tasks_shown": 10},
        },
        {
            "id": "vg-1",
            "type": "verification_gate",
            "position": {"x": 0, "y": 0},
            "harness_config": {"enabled_layers": ["syntax", "unit", "integration"]},
        },
        {
            "id": "rn-1",
            "type": "recovery_node",
            "position": {"x": 0, "y": 0},
            "harness_config": {"strategy_order_override": ["DIRECT_EDIT", "ESCALATE"]},
        },
        {
            "id": "es-1",
            "type": "evidence_store_node",
            "position": {"x": 0, "y": 0},
            "harness_config": {"max_evidence_shown": 15},
        },
        {"id": "xp-1", "type": "experience_store_node", "position": {"x": 0, "y": 0}},
        {"id": "rp-1", "type": "reviewer_pass", "position": {"x": 0, "y": 0}},
    ]

    for node in p10_nodes:
        validate_spec(_make_harness_spec(node))  # must not raise


def test_t30_harness_nodes_without_enabled_rejected():
    """T30 · validate_spec rejects a spec with harness nodes when harness_meta.enabled is false (regression)."""
    from validate import HTTPException, validate_spec

    spec = {
        "spec_version": "1.0.0",
        "id": "test-flow",
        "name": "Test",
        "harness_meta": {"harness_version": "1.0", "enabled": False},
        "nodes": [
            {"id": "in", "type": "input", "position": {"x": 0, "y": 0}, "output_schema": {}},
            {"id": "wm-1", "type": "world_model", "position": {"x": 150, "y": 0}},
            {"id": "out", "type": "output", "position": {"x": 300, "y": 0}},
        ],
        "edges": [
            {"id": "e1", "type": "direct", "from": "in", "to": "wm-1"},
            {"id": "e2", "type": "direct", "from": "wm-1", "to": "out"},
        ],
    }
    with pytest.raises(HTTPException) as exc_info:
        validate_spec(spec)
    assert exc_info.value.status_code == 400
    assert "harness_meta.enabled" in exc_info.value.detail
