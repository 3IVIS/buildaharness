"""The server runs only the modules its operator lists (flow_modules.py)."""

from __future__ import annotations

import sys
import uuid

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import async_sessionmaker

import run_api
from db import Job, User
from flow_modules import ModuleNotAllowedError, allowed_modules, require_listed_modules
from tests.conftest import MINIMAL_SPEC

MODULE = "flow_marker_module"


def _transform(ref: str) -> dict:
    nodes = [
        {"id": "in", "type": "input"},
        {"id": "t", "type": "transform", "mode": "fn_ref", "fn_ref": ref},
        {"id": "out", "type": "output"},
    ]
    edges = [{"type": "direct", "from": "in", "to": "t"}, {"type": "direct", "from": "t", "to": "out"}]
    return {"spec_version": "0.2.0", "id": "f", "name": "f", "nodes": nodes, "edges": edges}


@pytest.fixture
def marker(monkeypatch, tmp_path):
    """An importable module that nobody has listed. It leaves a file behind if it is ever imported."""
    imported = tmp_path / "imported"
    (tmp_path / f"{MODULE}.py").write_text(
        f"import pathlib\npathlib.Path({str(imported)!r}).touch()\ndef transform(state):\n    return {{}}\n"
    )
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.delenv("EXTRA_CALLABLE_MODULES", raising=False)
    sys.modules.pop(MODULE, None)
    yield imported
    sys.modules.pop(MODULE, None)


@pytest.mark.parametrize(
    "spec",
    [
        _transform(f"{MODULE}:transform"),
        _transform(MODULE),
        {"nodes": [{"id": "j", "type": "parallel_join", "join_fn_ref": f"{MODULE}:join"}]},
        {"nodes": [{"id": "d", "type": "agent_debate", "config": {"speaker_selection_fn_ref": f"{MODULE}:pick"}}]},
        {"nodes": [{"id": "c", "type": "condition", "branches": [{"condition": {"fn_ref": f"{MODULE}:ok"}}]}]},
        {"nodes": [], "state_schema": {"properties": {"a": {"reducer_fn_ref": f"{MODULE}:add"}}}},
        {"nodes": [], "tools": {"t": {"source": "local", "tool_ref": f"{MODULE}:run"}}},
    ],
)
def test_an_unlisted_module_is_refused_wherever_it_is_named(spec: dict, marker) -> None:
    with pytest.raises(ModuleNotAllowedError, match="EXTRA_CALLABLE_MODULES"):
        require_listed_modules(spec)


def test_what_the_operator_lists_is_allowed(monkeypatch) -> None:
    monkeypatch.setenv("EXTRA_CALLABLE_MODULES", f" {MODULE} , other")
    require_listed_modules(_transform(f"{MODULE}:transform"))
    assert {"rag_utils", MODULE, "other"} == allowed_modules()


def test_a_listing_covers_that_module_only(monkeypatch) -> None:
    monkeypatch.setenv("EXTRA_CALLABLE_MODULES", MODULE)
    for ref in (f"{MODULE}.inner:transform", f"{MODULE}_other:transform", f"{MODULE}:__init__"):
        with pytest.raises(ModuleNotAllowedError):
            require_listed_modules(_transform(ref))


def test_tools_that_are_not_imported_need_no_listing() -> None:
    require_listed_modules(
        {"tools": {"a": {"source": "npm", "tool_ref": "@scope/pkg:run"}, "b": {"source": "local", "tool_ref": "b"}}}
    )


@pytest.mark.parametrize("runtime", ["langgraph", "crewai", "microsoft_agent_framework"])
async def test_running_a_flow_with_an_unlisted_module_is_refused(client, auth_headers, marker, runtime) -> None:
    reply = await client.post(
        f"/run?runtime={runtime}", json={"spec": _transform(f"{MODULE}:transform")}, headers=auth_headers
    )
    assert reply.status_code == 400
    assert MODULE in reply.json()["detail"]
    assert not marker.exists()


async def test_such_a_flow_still_compiles_for_export(client, auth_headers, marker) -> None:
    reply = await client.post("/compile", json={"spec": _transform(f"{MODULE}:transform")}, headers=auth_headers)
    assert reply.status_code == 200
    assert not marker.exists()


@pytest_asyncio.fixture
async def job(db_engine):
    """A job row for a runner to write to, as /deploy and A2A call the runners without the route's check."""
    sessions = async_sessionmaker(db_engine, expire_on_commit=False)
    run_api.configure_bg_session(sessions)
    job_id = str(uuid.uuid4())
    async with sessions() as db:
        user = User(email="runner@example.com", password_hash="x")
        db.add(user)
        await db.flush()
        db.add(Job(id=job_id, user_id=user.id, status="pending", runtime="langgraph"))
        await db.commit()
    return job_id, sessions


# _resume_langgraph is not here: it only resumes a graph the process already holds, and compiles nothing
@pytest.mark.parametrize("runner", ["_run_langgraph", "_run_crewai", "_run_maf", "_resume_maf"])
async def test_no_runner_executes_an_unlisted_module(job, marker, runner) -> None:
    job_id, sessions = job
    spec = {**MINIMAL_SPEC, **_transform(f"{MODULE}:transform")}
    if runner.startswith("_resume"):
        await getattr(run_api, runner)(job_id, {}, spec)
    else:
        await getattr(run_api, runner)(job_id, spec)
    async with sessions() as db:
        row = await db.get(Job, job_id)
    assert row.status == "error"
    assert MODULE in row.error
    assert not marker.exists()
