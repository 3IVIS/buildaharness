"""
Phase 4 acceptance tests — Planning & Task Graph.

Tests T01–T13 as specified in plan/phase_4_plan.html.
All tests run without Postgres or Docker infrastructure.

Run: pytest adapter/tests/test_harness_p4.py -v
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))


from harness.belief_graph import BeliefDepGraph
from harness.control_state import ControlState
from harness.diagnostics import Diagnostics, update_diagnostics
from harness.failure_modes import FailureDiagnostics
from harness.hypothesis import HypothesisSet
from harness.task_graph import (
    GraphCycleError,
    Task,
    TaskGraph,
    check_abstraction_alignment,
    make_conflict_key,
    select_task,
    select_unblocked_leaf,
    update_task_graph,
    validate_task_graph,
)
from harness.world_model import Belief, WorldModel


@pytest.fixture(autouse=True)
def _lexical_checks_on(monkeypatch):
    """These tests exercise the harness's lexical checks, which are off by default (harness/lexical_off.py)."""
    monkeypatch.setenv("HARNESS_LEXICAL_MODE", "enabled")


# ── Helpers ───────────────────────────────────────────────────────────────────


def _task(
    tid: str,
    *,
    status: str = "PENDING",
    depends_on: list[str] | None = None,
    risk_level: str = "LOW",
    write_domains: list[str] | None = None,
    abstraction_level: int = 0,
) -> Task:
    return Task(
        id=tid,
        description=f"task {tid}",
        status=status,  # type: ignore[arg-type]
        depends_on=depends_on or [],
        risk_level=risk_level,  # type: ignore[arg-type]
        parallel_write_domains=write_domains or [],
        abstraction_level=abstraction_level,
    )


def _belief(bid: str, statement: str, confidence: float = 0.9) -> Belief:
    return Belief(
        id=bid,
        statement=statement,
        confidence=confidence,
        derived_from=["obs-1"],
    )


def _world_model(*beliefs: Belief, gen: int = 1) -> WorldModel:
    wm = WorldModel(generation_id=gen)
    for b in beliefs:
        wm.beliefs.append(b)
    return wm


def _healthy_diagnostics() -> Diagnostics:
    return Diagnostics()


# ── P4.1 — Task graph with 6-state status ────────────────────────────────────


def test_T01_complete_is_terminal_and_failed_needs_execution_layer() -> None:
    """COMPLETE is terminal; FAILED can only be set by the execution layer (TS TaskGraph.setStatus)."""
    graph = TaskGraph(tasks=[_task("A", status="COMPLETE"), _task("B")])
    with pytest.raises(ValueError, match="terminal"):
        graph.set_status("A", "RUNNING")
    with pytest.raises(ValueError, match="execution layer"):
        graph.set_status("B", "FAILED")
    graph.set_status("B", "FAILED", from_execution_layer=True)
    task_b = graph.get_task("B")
    assert task_b is not None and task_b.status == "FAILED"
    assert graph.changed is True
    with pytest.raises(ValueError, match="not found"):
        graph.set_status("nope", "RUNNING")


def test_T02_cycle_detection_and_orphan_validation() -> None:
    """update_task_graph() raises GraphCycleError for A→B→A; validate_task_graph() reports orphaned dependencies."""
    graph = TaskGraph(tasks=[_task("A", depends_on=["B"]), _task("B", depends_on=["A"])])
    with pytest.raises(GraphCycleError):
        update_task_graph(None, None, None, graph)

    orphan = TaskGraph(tasks=[_task("A", depends_on=["ghost"])])
    assert validate_task_graph(orphan) == ['Task "A" depends on unknown task "ghost"']
    assert validate_task_graph(TaskGraph(tasks=[_task("A")])) == []


def test_T03_select_unblocked_leaf() -> None:
    """select_unblocked_leaf() returns None when no PENDING task has all deps COMPLETE;
    returns the correct task when exactly one qualifies."""
    # No task qualifies: B is PENDING but depends on A which is RUNNING (not COMPLETE)
    a = _task("A", status="RUNNING")
    b = _task("B", depends_on=["A"])
    graph = TaskGraph(tasks=[a, b])
    assert select_unblocked_leaf(graph) is None

    # Make A COMPLETE: now B (which is PENDING with all deps COMPLETE) qualifies
    a.status = "COMPLETE"
    result = select_unblocked_leaf(graph)
    assert result is not None
    assert result.id == "B"


# ── P4.2 — conflict_probability_cache ────────────────────────────────────────


def test_T04_shared_write_domain_gets_same_domain_probability() -> None:
    """update_task_graph seeds conflict_probability_cache: two tasks writing the same domain get
    min(1, count / #tasks) = 1.0 for that domain against itself."""
    graph = TaskGraph(tasks=[_task("A", write_domains=["state"]), _task("B", write_domains=["state"])])
    update_task_graph(None, None, None, graph)
    assert graph.conflict_probability_cache[make_conflict_key("state", "state")] == 1.0
    assert graph.get_conflict_probability("state", "state") == 1.0


def test_T05_disjoint_write_domains_are_seeded_by_prevalence() -> None:
    """Different domains get min(1, (countA + countB) / (2 * #tasks)); same-domain needs >= 2 writers."""
    graph = TaskGraph(tasks=[_task("A", write_domains=["domain_a"]), _task("B", write_domains=["domain_b"])])
    update_task_graph(None, None, None, graph)
    assert graph.get_conflict_probability("domain_a", "domain_b") == pytest.approx(0.5)
    assert graph.get_conflict_probability("domain_a", "domain_a") == 0  # only one writer -> not seeded
    assert make_conflict_key("domain_b", "domain_a") == "domain_a::domain_b"


def test_T06_select_task_runs_second_task_concurrently_unless_pessimistic() -> None:
    """select_task picks the highest-risk ready task, plus the next one when their write domains do not overlap or the
    recorded conflict probability is <= 0.5 (PESSIMISTIC_THRESHOLD); > 0.5 serialises them; HUMAN_REQUIRED escalates."""
    high = _task("H", risk_level="HIGH", write_domains=["x"])
    low = _task("L", risk_level="LOW", write_domains=["y"])
    graph = TaskGraph(tasks=[low, high])
    result = select_task(graph, ControlState())
    assert result.task is not None and result.concurrent_task is not None
    assert (result.task.id, result.concurrent_task.id, result.escalate) == ("H", "L", False)

    overlap = TaskGraph(tasks=[_task("A", risk_level="HIGH", write_domains=["s"]), _task("B", write_domains=["s"])])
    overlap.set_conflict_probability("s", "s", 0.8)
    result = select_task(overlap, ControlState())
    assert result.task is not None and (result.task.id, result.concurrent_task) == ("A", None)
    overlap.set_conflict_probability("s", "s", 0.4)
    concurrent = select_task(overlap, ControlState()).concurrent_task
    assert concurrent is not None and concurrent.id == "B"

    assert select_task(graph, ControlState(escalation_reason="HUMAN_REQUIRED")).escalate is True
    assert select_task(TaskGraph(), ControlState()).task is None


# ── P4.3 — Parallel branch merge ─────────────────────────────────────────────


# ── P4.4 — Abstraction fit checking ──────────────────────────────────────────


def test_T11_fine_grained_tasks_against_coarse_world_model_reduce_score() -> None:
    """Tasks with abstraction_level=2 against a module-level (0) world model score < 1.0."""
    # World model with module-level beliefs (no function/line keywords)
    wm = _world_model(
        _belief("b1", "The auth module handles login", confidence=0.9),
        _belief("b2", "The storage module persists data", confidence=0.9),
    )
    # abstraction_level=2 = statement-level, wm_granularity=0 = module-level
    # 2 > 0+1=1, so task is mismatched
    graph = TaskGraph(
        tasks=[_task("T1", abstraction_level=2)],
        changed=True,
    )
    score = check_abstraction_alignment(graph, wm)
    assert score < 1.0, f"expected score < 1.0 for misaligned abstraction, got {score}"

    # Feasibility should be reduced when wired into diagnostics
    diagnostics = Diagnostics()
    original_feasibility = diagnostics.verification_health.feasibility
    update_diagnostics(wm, HypothesisSet(), graph, FailureDiagnostics(), BeliefDepGraph(), diagnostics)
    # composite [0.6 tool, 0.4 evidence, alignment 0.0] / (1 + 1 + 0.3) with no completeness flags / observations
    assert diagnostics.verification_health.feasibility < original_feasibility, (
        "feasibility should decrease when alignment score < 1.0"
    )


def test_T12_matching_abstraction_levels_produce_score_1_0() -> None:
    """All tasks matching world model granularity produce alignment score = 1.0."""
    # Module-level world model beliefs (no function/line keywords)
    wm = _world_model(
        _belief("b1", "The cache module is active", confidence=0.9),
    )
    # Tasks at module level (abstraction_level=0) — wm_granularity=0, 0 <= 0+1, no mismatch
    graph = TaskGraph(
        tasks=[
            _task("T1", abstraction_level=0),
            _task("T2", abstraction_level=0),
        ],
        changed=True,
    )
    score = check_abstraction_alignment(graph, wm)
    assert score == 1.0, f"expected 1.0 for perfectly aligned tasks, got {score}"


def test_T13_force_true_computes_regardless_of_changed_flag() -> None:
    """check_abstraction_alignment(force=True) computes the score even when
    task_graph.changed = False."""
    wm = _world_model(
        _belief("b1", "The deployment module is healthy", confidence=0.9),
    )
    # abstraction_level=2 would produce a score below 1.0, but changed=False
    graph = TaskGraph(
        tasks=[_task("T1", abstraction_level=2)],
        changed=False,  # no recompute without force
    )

    # Without force: should return 1.0 (no recomputation)
    score_no_force = check_abstraction_alignment(graph, wm, force=False)
    assert score_no_force == 1.0, "expected 1.0 when changed=False and force=False"

    # With force: should compute the real alignment score (which should be < 1.0)
    score_forced = check_abstraction_alignment(graph, wm, force=True)
    assert score_forced < 1.0, f"expected score < 1.0 when force=True with misaligned tasks, got {score_forced}"
