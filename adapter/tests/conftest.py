"""
Shared pytest fixtures for the buildaharness adapter test suite.

Uses an in-memory SQLite database so no Postgres is required in CI.
JWT_SECRET and DATABASE_URL are set before any adapter module is imported
so the startup guards in main.py and db.py don't exit(1).
"""

import os

import pytest
import pytest_asyncio
from httpx import ASGITransport, AsyncClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

# ── Set required env vars BEFORE importing any adapter module ─────────────────
os.environ.setdefault("JWT_SECRET", "test-secret-for-ci-only-not-production")
os.environ.setdefault("DATABASE_URL", "sqlite+aiosqlite:///:memory:")
os.environ.setdefault("WEB_CONCURRENCY", "1")
# Disable shared rate-limit buckets so the 5/min register cap never fires in CI.
os.environ.setdefault("TESTING", "true")
# Speed up Mastra polling in tests so background tasks resolve immediately.
os.environ.setdefault("MASTRA_POLL_INTERVAL_S", "0")

# memory-ts-only CI job (tests/memory_twin_blocker.py): the Python memory twin cannot be imported in this run.
if os.environ.get("MEMORY_TWIN_BLOCKED") == "1":
    from tests import memory_twin_blocker

    memory_twin_blocker.install()
    collect_ignore_glob = ["test_agent_memory_*.py"]  # the twin's own tests cannot even be imported

# Now safe to import
import run_api as _run_api
from db import Base, get_session
from main import app
from tests.service_mode import ServiceSession, apply_local_only, service, service_mode_session  # noqa: F401  (fixtures)


def pytest_configure(config):
    config.addinivalue_line(
        "markers",
        "local_only(reason): cannot be asserted with HARNESS_NODES_MODE=service; the reason starts with a row id of "
        "docs/service-mode-differences.md",
    )
    config.addinivalue_line(
        "markers",
        "memory_twin_own: a test of the Python memory twin (harness.agent_memory) or of the Python /memory router "
        "path; deleted with the twin; skipped while MEMORY_TWIN_BLOCKED=1",
    )


def pytest_collection_modifyitems(config, items):
    apply_local_only(items)
    if os.environ.get("MEMORY_TWIN_BLOCKED") == "1":
        skip = pytest.mark.skip(reason="the Python memory twin is un-importable in this run (MEMORY_TWIN_BLOCKED=1)")
        for item in items:
            if item.get_closest_marker("memory_twin_own"):
                item.add_marker(skip)


@pytest.fixture(autouse=True)
def _reset_memory_backend_state():
    """The /memory backend choice caches a reachability probe and remembers which warnings it gave: start clean."""
    import memory_api

    memory_api.reset_backend_state()
    yield
    memory_api.reset_backend_state()


@pytest_asyncio.fixture(scope="function")
async def db_engine():
    """Fresh in-memory SQLite engine + tables per test."""
    engine = create_async_engine("sqlite+aiosqlite:///:memory:", echo=False)
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    yield engine
    await engine.dispose()


@pytest_asyncio.fixture(scope="function")
async def client(db_engine):
    """
    AsyncClient wired to the FastAPI app, with the DB overridden to use the
    per-test in-memory engine so tests are fully isolated.
    """
    SessionLocal = async_sessionmaker(db_engine, expire_on_commit=False)

    async def _override_session():
        async with SessionLocal() as session:
            yield session

    app.dependency_overrides[get_session] = _override_session

    # Wire the background-task session factory to the same per-test engine so
    # that background runners (run_api._job_session) write to the same DB that
    # the test client reads from.
    _run_api.configure_bg_session(SessionLocal)

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as ac:
        yield ac

    app.dependency_overrides.clear()


@pytest_asyncio.fixture(scope="function")
async def auth_headers(client):
    """Register a user and return Bearer headers for authenticated requests."""
    resp = await client.post(
        "/auth/register",
        json={
            "email": "ci@example.com",
            "password": "Password1",
        },
    )
    assert resp.status_code == 201, resp.text
    token = resp.json()["token"]
    return {"Authorization": f"Bearer {token}"}


# ── Minimal valid flow spec ────────────────────────────────────────────────────

MINIMAL_SPEC = {
    "spec_version": "0.2.0",
    "id": "test-flow",
    "name": "Test Flow",
    "nodes": [
        {"id": "input-1", "type": "input", "position": {"x": 0, "y": 0}},
        {"id": "output-1", "type": "output", "position": {"x": 300, "y": 0}},
    ],
    "edges": [
        {"id": "e1", "type": "direct", "from": "input-1", "to": "output-1"},
    ],
}
