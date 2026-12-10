"""
Phase 0 acceptance tests: FlowSpec schema and the harness-state endpoints.

T01-T03 need Node.js (spec migration script) and the adapter's validation.
T20-T21 use the database fixtures from conftest.py.

(T04-T19, the Python world model, staleness, caller state and output contract, went with the Python harness on
2026-12-10; the TypeScript harness tests them: packages/harness/src/state/foundation.test.ts and state.test.ts. T07b-d,
the derived `contradicts` stamp of the Python WorldModel, had no TypeScript twin and are retired; the ledger says so.)

Run all:   pytest adapter/tests/test_harness_p0.py -v
Run no-DB: pytest adapter/tests/test_harness_p0.py -v -k "not harness_state_api"
"""

import json
import subprocess
from pathlib import Path

import pytest

FLOWS_DIR = Path(__file__).parent.parent.parent / "flows"
SPEC_DIR = Path(__file__).parent.parent.parent / "spec"
MIGRATE_SCRIPT = SPEC_DIR / "scripts" / "migrate-v0.2-to-v1.0.mjs"


# ══════════════════════════════════════════════════════════════════════════════
# T01–T03  FlowSpec schema (P0.1)
# ══════════════════════════════════════════════════════════════════════════════


def _has_node() -> bool:
    try:
        subprocess.run(["node", "--version"], capture_output=True, check=True, timeout=5)
        return True
    except (subprocess.CalledProcessError, FileNotFoundError, subprocess.TimeoutExpired):
        return False


_node_available = _has_node()
_flows = list(FLOWS_DIR.glob("*.json")) if FLOWS_DIR.exists() else []

skip_no_node = pytest.mark.skipif(not _node_available, reason="Node.js not available")
skip_no_flows = pytest.mark.skipif(not _flows, reason="No flow JSON files found")


@skip_no_node
@skip_no_flows
@pytest.mark.parametrize("flow_path", _flows, ids=[f.name for f in _flows])
def test_T01_migration_round_trips_reference_flow(tmp_path, flow_path):
    """T01 — Each v0.2.0 reference flow migrates to v1.0.0 without data loss."""
    out_path = tmp_path / f"migrated_{flow_path.name}"
    result = subprocess.run(
        ["node", str(MIGRATE_SCRIPT), str(flow_path), str(out_path)],
        capture_output=True,
        text=True,
        timeout=15,
    )
    assert result.returncode == 0, f"Migration failed: {result.stderr}"
    assert out_path.exists(), "Output file not created"

    original = json.loads(flow_path.read_text())
    migrated = json.loads(out_path.read_text())

    # Version bumped
    assert migrated["spec_version"] == "1.0.0"
    # harness_meta added
    assert "harness_meta" in migrated
    assert migrated["harness_meta"]["enabled"] is False

    # All original fields preserved (except spec_version)
    for key in original:
        if key == "spec_version":
            continue
        assert key in migrated, f"Field '{key}' missing in migrated output"
        if key != "harness_meta":
            assert original[key] == migrated[key], f"Field '{key}' changed unexpectedly"


@skip_no_node
@skip_no_flows
def test_T02_migrated_flow_is_valid_json(tmp_path):
    """T02 — Migration produces valid JSON for each reference flow."""
    for flow_path in _flows:
        out_path = tmp_path / f"migrated_{flow_path.name}"
        result = subprocess.run(
            ["node", str(MIGRATE_SCRIPT), str(flow_path), str(out_path)],
            capture_output=True,
            text=True,
            timeout=15,
        )
        assert result.returncode == 0, f"{flow_path.name}: {result.stderr}"
        # Parse — raises if invalid JSON
        json.loads(out_path.read_text())


def test_T03_adapter_rejects_harness_node_without_enabled_flag():
    """T03 — Adapter raises HTTP 400 when a harness node type is present but enabled=false."""
    import os

    os.environ.setdefault("JWT_SECRET", "test-secret-for-ci-only-not-production")
    os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
    os.environ.setdefault("TESTING", "true")

    from fastapi import HTTPException

    from validate import validate_spec

    spec_with_harness_node = {
        "spec_version": "1.0.0",
        "id": "test-harness-flow",
        "nodes": [
            {"id": "start", "type": "input", "output_schema": {}},
            {"id": "wm", "type": "world_model"},
            {"id": "done", "type": "output"},
        ],
        "edges": [
            {"type": "direct", "from": "start", "to": "wm"},
            {"type": "direct", "from": "wm", "to": "done"},
        ],
        # harness_meta absent → enabled defaults to false
    }

    with pytest.raises(HTTPException) as exc_info:
        validate_spec(spec_with_harness_node)

    assert exc_info.value.status_code == 400
    assert "world_model" in exc_info.value.detail
    assert "harness_meta.enabled" in exc_info.value.detail


@pytest.mark.asyncio
@pytest.mark.harness_state_api
async def test_T20_harness_state_round_trips_generation_id(client, auth_headers):
    """T20 — PUT then GET restores world_model.generation_id correctly via the API."""
    # Create a minimal harness flow run so there's a job row
    spec = {
        "spec_version": "1.0.0",
        "id": "harness-test-flow",
        "harness_meta": {"enabled": True, "harness_version": "0.0.0"},
        "nodes": [
            {"id": "start", "type": "input", "output_schema": {}},
            {"id": "done", "type": "output"},
        ],
        "edges": [{"type": "direct", "from": "start", "to": "done"}],
    }
    run_resp = await client.post(
        "/run?runtime=langgraph",
        json={"spec": spec, "inputs": {}},
        headers=auth_headers,
    )
    if run_resp.status_code not in (200, 201, 202):
        pytest.skip(f"Run endpoint returned {run_resp.status_code} — skipping DB state test")

    job_id = run_resp.json().get("job_id")
    if not job_id:
        pytest.skip("No job_id returned — skipping DB state test")

    # PUT harness state with generation_id=7
    wm_data = {
        "generation_id": 7,
        "observations": [],
        "beliefs": [],
        "assumptions": [],
        "contradictions": [],
        "environment_change_log": [],
        "completeness_flags": {},
    }
    put_resp = await client.put(
        f"/run/{job_id}/harness-state",
        json={"state": {"world_model": wm_data}},
        headers=auth_headers,
    )
    assert put_resp.status_code == 200, put_resp.text

    # GET and verify
    get_resp = await client.get(f"/run/{job_id}/harness-state", headers=auth_headers)
    assert get_resp.status_code == 200, get_resp.text
    data = get_resp.json()
    assert data["world_model"]["generation_id"] == 7


@pytest.mark.asyncio
@pytest.mark.harness_state_api
async def test_T21_get_harness_state_returns_404_for_non_harness_run(client, auth_headers):
    """T21 — GET /run/{id}/harness-state returns 404 for non-harness runs."""
    spec = {
        "spec_version": "0.2.0",
        "id": "regular-flow",
        "nodes": [
            {"id": "start", "type": "input", "output_schema": {}},
            {"id": "done", "type": "output"},
        ],
        "edges": [{"type": "direct", "from": "start", "to": "done"}],
    }
    run_resp = await client.post(
        "/run?runtime=langgraph",
        json={"spec": spec, "inputs": {}},
        headers=auth_headers,
    )
    if run_resp.status_code not in (200, 201, 202):
        pytest.skip(f"Run endpoint returned {run_resp.status_code}")

    job_id = run_resp.json().get("job_id")
    if not job_id:
        pytest.skip("No job_id returned")

    resp = await client.get(f"/run/{job_id}/harness-state", headers=auth_headers)
    assert resp.status_code == 404
    # No empty state leaked
    assert resp.json().get("world_model") is None
