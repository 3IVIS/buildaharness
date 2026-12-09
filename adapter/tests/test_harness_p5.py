"""
Phase 5 acceptance tests — Execution, VOI & Verification.

Tests T01–T24 as specified in plan/phase_5_plan.
All tests run without Postgres or Docker infrastructure.

Run: pytest adapter/tests/test_harness_p5.py -v -k "not harness_state_api"
"""

from __future__ import annotations

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent))

from harness.evidence import Evidence, EvidenceStore
from harness.hypothesis import Hypothesis, HypothesisSet
from harness.output_contract import OutputContract, contract_shadow_check
from harness.task_graph import Task, TaskGraph
from harness.tool_manifest import ToolAvailabilityManifest, ToolEntry
from harness.verification import (
    verify,
    verify_evidence_sufficiency,
)
from harness.world_model import Belief, Observation, WorldModel


@pytest.fixture(autouse=True)
def _lexical_checks_on(monkeypatch):
    """These tests exercise the harness's lexical checks, which are off by default (harness/lexical_off.py)."""
    monkeypatch.setenv("HARNESS_LEXICAL_MODE", "enabled")


# ── Helpers ───────────────────────────────────────────────────────────────────


def _task(
    tid: str,
    *,
    description: str = "task",
    file_path: str = "",
    risk_level: str = "LOW",
    status: str = "PENDING",
) -> Task:
    t = Task(
        id=tid,
        description=description,
        risk_level=risk_level,  # type: ignore[arg-type]
        status=status,  # type: ignore[arg-type]
    )
    if file_path:
        # Attach file_path as extra attribute
        object.__setattr__(t, "file_path", file_path) if hasattr(t, "__slots__") else setattr(t, "file_path", file_path)
    return t


def _world_model_with_refs(file_path: str, n_refs: int) -> WorldModel:
    """Create a world model with n_refs observations referencing file_path."""
    wm = WorldModel(generation_id=1)
    for i in range(n_refs):
        wm.observations.append(
            Observation(
                id=f"obs-{i}",
                content=f"reference to {file_path} in line {i}",
                source="test",
            )
        )
    return wm


def _belief(bid: str, statement: str, reliability: str = "", confidence: float = 0.9) -> Belief:
    # The review gate keys on confidence >= 0.8 (TS), so a LOW-reliability belief is one with low confidence.
    b = Belief(
        id=bid,
        statement=statement,
        confidence=0.3 if reliability == "LOW" else confidence,
        derived_from=["obs-1"],
    )
    b.reliability = reliability
    return b


def _make_manifest(available: list[str], unavailable: list[str] | None = None) -> ToolAvailabilityManifest:
    """Build a manifest with explicit availability settings."""
    manifest = ToolAvailabilityManifest()
    for tool in available:
        manifest._entries[tool] = ToolEntry(tool_name=tool, available=True, fallback_tool=None)
    for tool in unavailable or []:
        manifest._entries[tool] = ToolEntry(tool_name=tool, available=False, fallback_tool=None)
    manifest._freeze()
    return manifest


def _make_all_unavailable_manifest() -> ToolAvailabilityManifest:
    """Build a manifest with all verification tools unavailable."""
    all_tools = [
        "linter",
        "pytest",
        "integration_runner",
        "consistency_checker",
        "requirements_checker",
        "assumption_checker",
        "goal_checker",
        "evidence_checker",
        "contract_checker",
    ]
    return _make_manifest(available=[], unavailable=all_tools)


def _make_evidence_store(n_high: int = 0, n_medium: int = 0, n_low: int = 0) -> EvidenceStore:
    store = EvidenceStore()
    for i in range(n_high):
        store.append(
            Evidence(
                id=f"h-{i}",
                obs=f"high obs {i}",
                reliability="HIGH",
                source="test",
                evidence_type="OBSERVATION",
                freshness="2026-01-01T00:00:00+00:00",
            )
        )
    for i in range(n_medium):
        store.append(
            Evidence(
                id=f"m-{i}",
                obs=f"medium obs {i}",
                reliability="MEDIUM",
                source="test",
                evidence_type="OBSERVATION",
                freshness="2026-01-01T00:00:00+00:00",
            )
        )
    for i in range(n_low):
        store.append(
            Evidence(
                id=f"l-{i}",
                obs=f"low obs {i}",
                reliability="LOW",
                source="test",
                evidence_type="OBSERVATION",
                freshness="2026-01-01T00:00:00+00:00",
            )
        )
    return store


# ══════════════════════════════════════════════════════════════════════════════
# T01  Risk estimation (TS estimateRisk)
# ══════════════════════════════════════════════════════════════════════════════


def _graph_with_domains(*domains: str) -> TaskGraph:
    return TaskGraph(
        tasks=[Task(id=f"t{i}", description="t", parallel_write_domains=[d]) for i, d in enumerate(domains)]
    )


# ══════════════════════════════════════════════════════════════════════════════
# T03-T06  VOI (TS estimateVOI)
# ══════════════════════════════════════════════════════════════════════════════


def _hyp_set(n: int) -> HypothesisSet:
    return HypothesisSet(active=[Hypothesis(id=f"h{i}", explanation="e", confidence=0.5) for i in range(n)])


# ══════════════════════════════════════════════════════════════════════════════
# T07  Change contradicting HIGH-reliability belief fails dimension 2
# ══════════════════════════════════════════════════════════════════════════════


# Regression: _is_negation used to require change_desc to literally contain "removes <full
# belief statement>" — a paraphrase describing the same subject in different words never
# matched. The fallback fires on a negation trigger word plus significant shared vocabulary.


# Chinese-language fixtures — first-pass phrasing, not verified by a fluent Chinese speaker; see
# the internal plan's Fixture-writing caveat.


# Regression: _is_negation's *fallback* path (a trigger word + significant shared vocabulary)
# used to be structurally unable to fire for a belief statement made purely of CJK characters —
# tokenize() emits one token per CJK character, and the fallback filtered stmt_words to
# len(w) > 3 before computing overlap, which discarded every single-character CJK token. Fixed by
# exempting CJK tokens from that length cutoff (see _is_negation's own docstring) — this now
# behaves the same as the English "paraphrased negation" case above.


# ══════════════════════════════════════════════════════════════════════════════
# T08  Change removing required_interface_field fails dimension 3
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T09  Two consecutive failures → escalation_triggered=True
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# Phase 2 (lexical hardening plan) — apply_review_outcome, extracted from
# review_proposed_change() so an external semantic check (an outer async driver
# layering one on top of review_proposed_change's own lexical dimensions) shares
# identical consecutive-failure/escalation bookkeeping instead of a second mechanism.
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T10  Tool error → SYSTEM_ERROR Evidence, reliability=HIGH, in observations
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T11  Successful execution records in environment_change_log
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T12  Read-only change → "ephemeral" strategy, no rollback_ref
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T13  File mutation + HIGH risk + git repo → "git-revert"
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T14  Task status transitions during execution
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T15  All 9 layers available; unavailable → SKIPPED not FAILED
# ══════════════════════════════════════════════════════════════════════════════


def test_T15_all_9_layers_present_when_all_tools_available():
    """T15 — all 9 verification layers run when all tools available."""
    # Build manifest with all tools available
    all_tools = [
        "linter",
        "pytest",
        "integration_runner",
        "consistency_checker",
        "requirements_checker",
        "assumption_checker",
        "goal_checker",
        "evidence_checker",
        "contract_checker",
    ]
    manifest = _make_manifest(available=all_tools)

    # Use enough evidence so evidence_sufficiency passes (local: >= 2)
    evidence_store = _make_evidence_store(n_high=2)

    vr = verify(
        result={"key": "value"},
        success_criteria=["done"],
        assumptions=["stable"],
        tool_manifest=manifest,
        task_risk="LOW",
        evidence_store=evidence_store,
        world_model=WorldModel(),
        output_contract=OutputContract(),
    )

    layer_names = [lr.layer for lr in vr.layer_results]
    assert len(vr.layer_results) == 9
    for expected_layer in [
        "syntax",
        "unit",
        "integration",
        "consistency",
        "requirements",
        "assumptions",
        "goal_correctness",
        "evidence_sufficiency",
        "output_contract_partial",
    ]:
        assert expected_layer in layer_names


def test_T15_unavailable_tool_gives_skipped_not_failed():
    """T15b — unavailable tool → layer status is SKIPPED, not FAILED."""
    # Make only linter unavailable
    manifest = _make_manifest(
        available=[
            "pytest",
            "integration_runner",
            "consistency_checker",
            "requirements_checker",
            "assumption_checker",
            "goal_checker",
            "evidence_checker",
            "contract_checker",
        ],
        unavailable=["linter"],
    )
    evidence_store = _make_evidence_store(n_high=2)

    vr = verify(
        result={"key": "value"},
        success_criteria=[],
        assumptions=[],
        tool_manifest=manifest,
        task_risk="LOW",
        evidence_store=evidence_store,
    )

    syntax_results = [lr for lr in vr.layer_results if lr.layer == "syntax"]
    assert len(syntax_results) == 1
    assert syntax_results[0].status == "SKIPPED"
    # No critical failure just from a skip
    assert vr.has_critical_failure is False


# ══════════════════════════════════════════════════════════════════════════════
# T16  Evidence sufficiency — global >= 5, local >= 2
# ══════════════════════════════════════════════════════════════════════════════


def test_T16_global_scope_needs_5_evidence():
    """T16a — global scope with only 4 HIGH/MEDIUM items → FAIL."""
    manifest = _make_manifest(available=["evidence_checker"])
    store = _make_evidence_store(n_high=3, n_medium=1)  # 4 qualifying, need 5

    lr = verify_evidence_sufficiency(
        result={},
        evidence_store=store,
        tool_manifest=manifest,
        scope="global",
    )

    assert lr.status == "FAIL"
    assert "5" in lr.detail or "Global" in lr.detail


def test_T16_global_scope_with_5_evidence_passes():
    """T16b — global scope with 5 HIGH/MEDIUM items → PASS."""
    manifest = _make_manifest(available=["evidence_checker"])
    store = _make_evidence_store(n_high=3, n_medium=2)  # 5 qualifying

    lr = verify_evidence_sufficiency(
        result={},
        evidence_store=store,
        tool_manifest=manifest,
        scope="global",
    )

    assert lr.status == "PASS"


def test_T16_local_scope_needs_2_evidence():
    """T16c — local scope with only 1 item → FAIL."""
    manifest = _make_manifest(available=["evidence_checker"])
    store = _make_evidence_store(n_high=1)

    lr = verify_evidence_sufficiency(
        result={},
        evidence_store=store,
        tool_manifest=manifest,
        scope="local",
    )

    assert lr.status == "FAIL"


def test_T16_local_scope_with_2_evidence_passes():
    """T16d — local scope with 2 items → PASS."""
    manifest = _make_manifest(available=["evidence_checker"])
    store = _make_evidence_store(n_high=2)

    lr = verify_evidence_sufficiency(
        result={},
        evidence_store=store,
        tool_manifest=manifest,
        scope="local",
    )

    assert lr.status == "PASS"


# ══════════════════════════════════════════════════════════════════════════════
# T17  HIGH risk → adversarial_passed field non-None
# ══════════════════════════════════════════════════════════════════════════════


def test_T17_high_risk_sets_adversarial_passed():
    """T17 — HIGH risk task → adversarial_passed is not None in VerificationResult."""
    manifest = _make_manifest(
        available=["linter", "pytest", "integration_runner", "evidence_checker"],
        unavailable=[
            "consistency_checker",
            "requirements_checker",
            "assumption_checker",
            "goal_checker",
            "contract_checker",
        ],
    )
    evidence_store = _make_evidence_store(n_high=2)

    vr = verify(
        result={"output": "ok"},
        success_criteria=[],
        assumptions=[],
        tool_manifest=manifest,
        task_risk="HIGH",
        evidence_store=evidence_store,
    )

    assert vr.adversarial_passed is not None


def test_T17_low_risk_adversarial_passed_is_none():
    """T17b — LOW risk task → adversarial_passed is None."""
    manifest = _make_all_unavailable_manifest()
    evidence_store = EvidenceStore()

    vr = verify(
        result={"output": "ok"},
        success_criteria=[],
        assumptions=[],
        tool_manifest=manifest,
        task_risk="LOW",
        evidence_store=evidence_store,
    )

    assert vr.adversarial_passed is None


# ══════════════════════════════════════════════════════════════════════════════
# T18  SKIPPED layers don't reduce strength beyond adequacy critic
# ══════════════════════════════════════════════════════════════════════════════


def test_T18_skipped_layers_do_not_cause_critical_failure():
    """T18 — SKIPPED layers don't set has_critical_failure=True."""
    # All tools unavailable → all layers skipped
    manifest = _make_all_unavailable_manifest()

    vr = verify(
        result={"output": "ok"},
        success_criteria=[],
        assumptions=[],
        tool_manifest=manifest,
        task_risk="LOW",
        evidence_store=EvidenceStore(),
    )

    # All layers skipped
    assert all(lr.status == "SKIPPED" for lr in vr.layer_results)
    assert vr.has_critical_failure is False


# ══════════════════════════════════════════════════════════════════════════════
# T19  Missing required_interface_field caught by shadow check, is_stub=False
# ══════════════════════════════════════════════════════════════════════════════


def test_T19_missing_required_section_caught_by_shadow_check():
    """T19 — contract_shadow_check catches a missing required_sections key of a dict result (TS contractShadowCheck)."""
    contract = OutputContract(required_sections=["status", "data"])
    result_dict = {"status": "ok"}  # missing "data"

    check = contract_shadow_check(result_dict, contract)

    assert check.passed is False
    assert check.is_stub is False
    assert check.violations == ["Missing required field: data"]
    assert contract_shadow_check("plain text", contract).passed is True  # non-dict results are not checked
    assert contract_shadow_check({}, None).passed is True


def test_T19_shadow_check_is_not_stub():
    """T19b — contract_shadow_check returns is_stub=False."""
    check = contract_shadow_check({}, OutputContract())
    assert check.is_stub is False


# ══════════════════════════════════════════════════════════════════════════════
# T20  Type regression caught by shadow check
# ══════════════════════════════════════════════════════════════════════════════


def test_T20_interface_constraint_mismatch_caught_by_output_validation():
    """T20 — a value that differs from interface_constraints[key] is a violation of the authoritative check."""
    from harness.output_contract import OutputContractError, output_validation

    contract = OutputContract(interface_constraints={"count": 3})
    with pytest.raises(OutputContractError) as exc:
        output_validation({"count": 4}, contract, None)
    assert exc.value.violated_dimension == "interface_constraints"
    assert exc.value.violations == ['interface_constraints: field "count" expected 3, got 4']
    assert output_validation({"count": 3}, contract, None).passed is True


# ══════════════════════════════════════════════════════════════════════════════
# T21  No interface changes → passed=True, is_stub=False
# ══════════════════════════════════════════════════════════════════════════════


def test_T21_no_interface_changes_passes():
    """T21 — result with all required fields passes shadow check."""
    contract = OutputContract(
        required_interface_fields=["user_id", "token"],
        interface_constraints={"user_id": "str", "token": "str"},
    )
    result_dict = {"user_id": "abc123", "token": "tok456", "extra": "ignored"}

    check = contract_shadow_check(result_dict, contract)

    assert check.passed is True
    assert check.is_stub is False
    assert check.violations == []


# ══════════════════════════════════════════════════════════════════════════════
# T22  Overlap + HIGH risk → escalation
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T23  Overlap + LOW risk → warning only, no escalation
# ══════════════════════════════════════════════════════════════════════════════


# ══════════════════════════════════════════════════════════════════════════════
# T24  No overlap → proceeds
# ══════════════════════════════════════════════════════════════════════════════
