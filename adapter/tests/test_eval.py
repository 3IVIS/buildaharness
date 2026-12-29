"""
Tests for the /eval/* endpoints.

All tests use TESTING=true (set by conftest.py) which:
  - skips real Langfuse SDK calls (no live Langfuse needed in CI)
  - disables Redis checks
  - uses per-call unique rate-limit keys

Covered:
  POST /eval/score       — 204 with valid payload; 401 without auth
  POST /eval/feedback    — 204 with valid job; 404 unknown job; 404 wrong owner;
                           204 when job has no trace_id; 422 for bad value
  GET  /eval/templates   — 200, returns empty list in TESTING mode
  GET  /eval/scores      — 200, returns {"data": []} in TESTING mode
  seed_eval_templates()  — no-op in TESTING mode (called twice → still no-op)
"""

import uuid
from datetime import UTC, datetime

import pytest
from sqlalchemy import select
from sqlalchemy.ext.asyncio import async_sessionmaker

from db import Job, User

# ── helpers ───────────────────────────────────────────────────────────────────


async def _register(client, email: str, password: str = "Password1") -> dict:
    r = await client.post("/auth/register", json={"email": email, "password": password})
    assert r.status_code == 201, r.text
    return r.json()


def _auth(token: str) -> dict:
    return {"Authorization": f"Bearer {token}"}


async def _seed_job(
    db_engine,
    user_id: str,
    job_id: str = "eval-test-job",
    trace_id: str | None = "trace-abc-123",
) -> None:
    """Insert a synthetic completed job row directly into the test DB."""
    import uuid

    from db import Job

    SessionLocal = async_sessionmaker(db_engine, expire_on_commit=False)
    now = datetime.now(UTC)
    async with SessionLocal() as db:
        row = Job(
            id=job_id,
            user_id=uuid.UUID(user_id),
            status="done",
            runtime="langgraph",
            started_at=now,
            ended_at=now,
            result="ok",
            node_events=[],
            trace_id=trace_id,
        )
        db.add(row)
        await db.commit()


async def _cleanup_job(db_engine, job_id: str = "eval-test-job") -> None:
    """Delete a job row from the test DB (idempotent)."""
    from sqlalchemy import delete

    from db import Job

    SessionLocal = async_sessionmaker(db_engine, expire_on_commit=False)
    async with SessionLocal() as db:
        await db.execute(delete(Job).where(Job.id == job_id))
        await db.commit()


async def _own_job_with_trace(db_engine, email: str, trace_id: str) -> None:
    async with async_sessionmaker(db_engine, expire_on_commit=False)() as db:
        user = (await db.execute(select(User).where(User.email == email))).scalar_one()
        db.add(Job(id=str(uuid.uuid4()), user_id=user.id, runtime="langgraph", status="done", trace_id=trace_id))
        await db.commit()


async def test_another_users_trace_is_not_found(client, auth_headers, db_engine):
    await _own_job_with_trace(db_engine, "ci@example.com", "trace-mine")
    r = await client.post("/auth/register", json={"email": "other@example.com", "password": "Password1"})
    other = {"Authorization": f"Bearer {r.json()['token']}"}
    assert (await client.get("/eval/scores?trace_id=trace-mine", headers=other)).status_code == 404
    score = {"trace_id": "trace-mine", "name": "faithfulness", "value": 0}
    assert (await client.post("/eval/score", json=score, headers=other)).status_code == 404


# ── POST /eval/score ──────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_score_returns_204(client, auth_headers, db_engine):
    await _own_job_with_trace(db_engine, "ci@example.com", "trace-xyz")
    r = await client.post(
        "/eval/score",
        json={
            "trace_id": "trace-xyz",
            "name": "faithfulness",
            "value": 0.85,
        },
        headers=auth_headers,
    )
    assert r.status_code == 204, r.text


@pytest.mark.asyncio
async def test_score_with_observation_id(client, auth_headers, db_engine):
    await _own_job_with_trace(db_engine, "ci@example.com", "trace-xyz")
    r = await client.post(
        "/eval/score",
        json={
            "trace_id": "trace-xyz",
            "observation_id": "obs-123",
            "name": "task_completion",
            "value": 1.0,
            "comment": "Fully completed",
        },
        headers=auth_headers,
    )
    assert r.status_code == 204, r.text


@pytest.mark.asyncio
async def test_score_requires_auth(client):
    r = await client.post(
        "/eval/score",
        json={
            "trace_id": "trace-xyz",
            "name": "faithfulness",
            "value": 0.5,
        },
    )
    assert r.status_code == 401, r.text


@pytest.mark.asyncio
async def test_score_missing_required_fields(client, auth_headers):
    # Missing 'name' and 'value'
    r = await client.post("/eval/score", json={"trace_id": "trace-xyz"}, headers=auth_headers)
    assert r.status_code == 422, r.text


# ── POST /eval/feedback ───────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_feedback_thumbs_up(client, auth_headers, db_engine):
    data = await _register(client, "fb-up@example.com")
    await _seed_job(db_engine, user_id=data["user_id"], job_id="fb-job-up")
    try:
        r = await client.post(
            "/eval/feedback",
            json={
                "job_id": "fb-job-up",
                "value": 1,
            },
            headers=_auth(data["token"]),
        )
        assert r.status_code == 204, r.text
    finally:
        await _cleanup_job(db_engine, "fb-job-up")


@pytest.mark.asyncio
async def test_feedback_thumbs_down(client, auth_headers, db_engine):
    data = await _register(client, "fb-down@example.com")
    await _seed_job(db_engine, user_id=data["user_id"], job_id="fb-job-down")
    try:
        r = await client.post(
            "/eval/feedback",
            json={
                "job_id": "fb-job-down",
                "value": -1,
                "comment": "Wrong answer",
            },
            headers=_auth(data["token"]),
        )
        assert r.status_code == 204, r.text
    finally:
        await _cleanup_job(db_engine, "fb-job-down")


@pytest.mark.asyncio
async def test_feedback_neutral(client, auth_headers, db_engine):
    data = await _register(client, "fb-neutral@example.com")
    await _seed_job(db_engine, user_id=data["user_id"], job_id="fb-job-neutral")
    try:
        r = await client.post(
            "/eval/feedback",
            json={
                "job_id": "fb-job-neutral",
                "value": 0,
            },
            headers=_auth(data["token"]),
        )
        assert r.status_code == 204, r.text
    finally:
        await _cleanup_job(db_engine, "fb-job-neutral")


@pytest.mark.asyncio
async def test_feedback_invalid_value(client, auth_headers, db_engine):
    data = await _register(client, "fb-invalid@example.com")
    await _seed_job(db_engine, user_id=data["user_id"], job_id="fb-job-invalid")
    try:
        r = await client.post(
            "/eval/feedback",
            json={
                "job_id": "fb-job-invalid",
                "value": 99,  # not in {1, -1, 0}
            },
            headers=_auth(data["token"]),
        )
        assert r.status_code == 422, r.text
    finally:
        await _cleanup_job(db_engine, "fb-job-invalid")


@pytest.mark.asyncio
async def test_feedback_unknown_job_returns_404(client, auth_headers):
    r = await client.post(
        "/eval/feedback",
        json={
            "job_id": "nonexistent-job-id",
            "value": 1,
        },
        headers=auth_headers,
    )
    assert r.status_code == 404, r.text


@pytest.mark.asyncio
async def test_feedback_wrong_owner_returns_404(client, db_engine):
    """A user cannot submit feedback for a job owned by someone else."""
    owner = await _register(client, "fb-owner@example.com")
    other = await _register(client, "fb-other@example.com")
    await _seed_job(db_engine, user_id=owner["user_id"], job_id="fb-job-owned")
    try:
        r = await client.post(
            "/eval/feedback",
            json={
                "job_id": "fb-job-owned",
                "value": 1,
            },
            headers=_auth(other["token"]),
        )
        # Same 404 as "not found" — no info leak about the job existing
        assert r.status_code == 404, r.text
    finally:
        await _cleanup_job(db_engine, "fb-job-owned")


@pytest.mark.asyncio
async def test_feedback_no_trace_id_still_succeeds(client, db_engine):
    """Job exists and is owned correctly but has no Langfuse trace_id.
    The endpoint should return 204 (no-op) rather than erroring.
    """
    data = await _register(client, "fb-notrace@example.com")
    await _seed_job(db_engine, user_id=data["user_id"], job_id="fb-job-notrace", trace_id=None)
    try:
        r = await client.post(
            "/eval/feedback",
            json={
                "job_id": "fb-job-notrace",
                "value": 1,
            },
            headers=_auth(data["token"]),
        )
        assert r.status_code == 204, r.text
    finally:
        await _cleanup_job(db_engine, "fb-job-notrace")


@pytest.mark.asyncio
async def test_feedback_requires_auth(client):
    r = await client.post("/eval/feedback", json={"job_id": "x", "value": 1})
    assert r.status_code == 401, r.text


# ── GET /eval/templates ───────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_list_templates_returns_empty_in_test_mode(client, auth_headers):
    r = await client.get("/eval/templates", headers=auth_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    # TESTING=true — no live Langfuse, returns the stub empty response
    assert "data" in body
    assert isinstance(body["data"], list)


@pytest.mark.asyncio
async def test_list_templates_requires_auth(client):
    r = await client.get("/eval/templates")
    assert r.status_code == 401, r.text


# ── GET /eval/scores ──────────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_get_scores_returns_empty_in_test_mode(client, auth_headers, db_engine):
    await _own_job_with_trace(db_engine, "ci@example.com", "trace-abc")
    r = await client.get("/eval/scores?trace_id=trace-abc", headers=auth_headers)
    assert r.status_code == 200, r.text
    body = r.json()
    assert "data" in body
    assert isinstance(body["data"], list)


@pytest.mark.asyncio
async def test_get_scores_requires_trace_id(client, auth_headers):
    r = await client.get("/eval/scores", headers=auth_headers)
    assert r.status_code == 422, r.text  # trace_id is required Query param


@pytest.mark.asyncio
async def test_get_scores_requires_auth(client):
    r = await client.get("/eval/scores?trace_id=trace-abc")
    assert r.status_code == 401, r.text


# ── seed_eval_templates() ─────────────────────────────────────────────────────


@pytest.mark.asyncio
async def test_seed_eval_templates_is_noop_in_testing():
    """seed_eval_templates() must exit immediately when TESTING=true.
    Calling it twice must not raise or fail — idempotency check.
    """
    from eval_api import seed_eval_templates

    # Both calls should complete without error
    await seed_eval_templates()
    await seed_eval_templates()
