"""CrewAI export: a subgraph runs the export of the flow it names, in the generated code and in the API's runner."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.pool import StaticPool

import run_api
from compiler import compile_crewai
from db import Base, Flow, Job, User
from tests.test_generated_crewai import _ask, _execute, _graph, _prompted, model

__all__ = ["model"]  # the fixture


def _child(flow_id: str, nodes: list[dict], edges: str, **extra: object) -> dict:
    return {**_graph(nodes, edges, **extra), "id": flow_id}


def _call(flow_ref: str, node: str = "child", **more: Any) -> dict:
    return {"id": node, "type": "subgraph", "flow_ref": flow_ref, **more}


def _parent(**more: Any) -> dict:
    node = {"input_map": {"question": "$.state.message"}, "output_map": {"reply": "child_reply"}, **more}
    return _graph([_call("kid", **node), _ask("after", "GOT={{$.state.child_reply}}")], "in>child child>after")


@pytest.mark.parametrize("stepped", [False, True], ids=["tasks only", "with a code step"])
def test_a_subgraph_runs_the_other_flow_and_maps_its_state(model, tmp_path: Path, stepped: bool) -> None:
    nodes = [_ask("answer", "CHILD-ASK {{$.state.question}}", output_key="reply")]
    edges = "in>answer"
    if stepped:
        mapping = [{"from": "$.state.question", "to": "$.state.copied"}]
        nodes.insert(0, {"id": "copy", "type": "transform", "mode": "mapping", "mapping": mapping})
        edges = "in>copy copy>answer"
    result = _execute(_parent(), model, tmp_path, {"message": "hello"}, (_child("kid", nodes, edges),))
    assert result["status"] == "done", result.get("error")
    assert _prompted(result, "CHILD-ASK hello")
    assert result["state"]["child_reply"] == "SCRIPTED-REPLY"
    assert _prompted(result, "GOT=SCRIPTED-REPLY")
    assert len(result["asked"]) == 2


def test_a_subgraph_inside_a_subgraph_and_without_maps(model, tmp_path: Path) -> None:
    leaf = _child("leaf", [{"id": "n", "type": "transform", "mode": "fn_ref", "fn_ref": "steps:leaf"}], "in>n")
    kid = _child("kid", [_call("leaf", input_map={"seed": "$.state.question"})], "in>child")
    spec = _parent(output_map={})
    steps = "def leaf(state):\n    return {'child_reply': state['seed'] + '!'}\n"
    result = _execute(spec, model, tmp_path, {"message": "hello"}, (kid, leaf), steps=steps)
    assert result["status"] == "done", result.get("error")
    assert _prompted(result, "GOT=hello!")


def test_a_subgraph_that_was_not_provided_stops_the_run(model, tmp_path: Path) -> None:
    result = _execute(_parent(), model, tmp_path, {"message": "hello"})
    assert result["status"] == "error"
    assert "not in _subflows" in result["error"]
    assert result["asked"] == []


def test_a_flow_that_runs_itself_stops(model, tmp_path: Path) -> None:
    kid = _child("kid", [_call("kid", "again")], "in>again")
    result = _execute(_parent(), model, tmp_path, {"message": "hello"}, (kid,))
    assert result["status"] == "error"
    assert "inside one another" in result["error"]


def test_a_subgraph_is_reported() -> None:
    _, warnings = compile_crewai(_parent())
    assert any("flow 'kid'" in w and "_subflows" in w for w in warnings)


def test_the_flow_reference_is_written_as_text() -> None:
    spec = _graph([_call("a')]\nimport os #")], "in>child")
    with pytest.raises(Exception, match="not allowed"):
        compile_crewai(spec)


# ─── The API's runner ────────────────────────────────────────────────────────

_MODULE = "crewai_subflow_probe"


@pytest_asyncio.fixture()
async def server(monkeypatch, tmp_path):
    """A user with a job, a second user, and a module that leaves a file behind when it is imported."""
    pytest.importorskip("crewai")
    marker = tmp_path / "imported"
    probe = f"open({str(marker)!r}, 'w').close()\n\ndef run(state):\n    return {{'child_reply': 'from the child'}}\n"
    (tmp_path / f"{_MODULE}.py").write_text(probe)
    monkeypatch.syspath_prepend(str(tmp_path))
    monkeypatch.delenv("EXTRA_CALLABLE_MODULES", raising=False)

    engine = create_async_engine(
        "sqlite+aiosqlite:///:memory:", poolclass=StaticPool, connect_args={"check_same_thread": False}
    )
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
    sessions = async_sessionmaker(engine, class_=AsyncSession, expire_on_commit=False)
    run_api.configure_bg_session(sessions)
    job_id = str(uuid.uuid4())
    async with sessions() as db:
        owner = User(email="owner@example.com", password_hash="x")
        other = User(email="other@example.com", password_hash="x")
        db.add_all([owner, other])
        await db.flush()
        db.add(Job(id=job_id, user_id=owner.id, status="pending", runtime="crewai"))
        await db.commit()

    async def save(spec: dict, user: User = owner) -> None:
        async with sessions() as db:
            db.add(Flow(id=spec["id"], user_id=user.id, name=spec["id"], current_spec=spec))
            await db.commit()

    async def run(spec: dict) -> Job:
        await run_api._run_crewai(job_id, spec, None, {"message": "hello"})
        async with sessions() as db:
            return await db.get(Job, job_id)

    return save, run, other, marker


def _saved(flow_id: str = "kid") -> dict:
    """A flow as the API stores it, whose one step calls the probe module; no model is asked."""
    nodes = [
        {"id": "n", "type": "transform", "mode": "fn_ref", "fn_ref": f"{_MODULE}:run"},
        {"id": "o", "type": "output"},
    ]
    return _child(flow_id, nodes, "in>n n>o")


def _calling() -> dict:
    nodes = [_call("kid", output_map={"child_reply": "child_reply"}), {"id": "o", "type": "output"}]
    return {**_graph(nodes, "in>child child>o"), "id": "parent"}


async def test_the_runner_runs_the_saved_flow(server, monkeypatch) -> None:
    save, run, _, marker = server
    monkeypatch.setenv("EXTRA_CALLABLE_MODULES", _MODULE)
    await save(_saved())
    job = await run(_calling())
    assert job.status == "done", job.error
    assert "from the child" in job.result
    assert marker.exists()


async def test_the_runner_does_not_import_a_module_a_saved_flow_may_not_call(server) -> None:
    save, run, _, marker = server
    await save(_saved())
    job = await run(_calling())
    assert job.status == "error"
    assert _MODULE in job.error
    assert not marker.exists()


async def test_the_runner_checks_the_flows_a_saved_flow_names_too(server) -> None:
    save, run, _, marker = server
    nodes = [_call("leaf"), {"id": "o", "type": "output"}]
    await save(_child("kid", nodes, "in>child child>o"))
    await save(_saved("leaf"))
    job = await run(_calling())
    assert job.status == "error"
    assert _MODULE in job.error
    assert not marker.exists()


async def test_the_runner_does_not_run_another_users_flow(server, monkeypatch) -> None:
    save, run, other, marker = server
    monkeypatch.setenv("EXTRA_CALLABLE_MODULES", _MODULE)
    await save(_saved(), other)
    job = await run(_calling())
    assert job.status == "error"
    assert "not in _subflows" in job.error
    assert not marker.exists()


async def test_the_runner_reports_the_steps_of_a_loop(server, monkeypatch, tmp_path) -> None:
    _, run, _, _ = server
    monkeypatch.setenv("EXTRA_CALLABLE_MODULES", "crewai_loop_probe")
    (tmp_path / "crewai_loop_probe.py").write_text(
        "def tick(state):\n    n = state.get('n', 0) + 1\n    return {'n': n, 'response_draft': f'rounds={n}'}\n"
    )
    nodes: list[dict[str, Any]] = [
        {"id": "count", "type": "transform", "mode": "fn_ref", "fn_ref": "crewai_loop_probe:tick"},
        {
            "id": "check",
            "type": "condition",
            "branches": [{"condition": {"type": "expr", "expr": "$.state.n < 3"}, "target": "count"}],
            "default_target": "end",
        },
        {"id": "end", "type": "output"},
    ]
    job = await run({**_graph(nodes, "in>count count>check check>count check>end"), "id": "looping"})
    assert job.status == "done", job.error
    assert "rounds=3" in job.result
    latest = {event["node_id"]: event["status"] for event in job.node_events}
    assert latest == {"count": "done", "check": "done"}
