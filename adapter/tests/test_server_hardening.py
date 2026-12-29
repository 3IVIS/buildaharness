"""What one signed-in user must not be able to do to the server or to another organisation."""

from __future__ import annotations

from typing import Any

import pytest

from codegen_guard import UnsafeSpecError, prepare_for_codegen
from flow_modules import ModuleNotAllowedError, require_listed_modules

NODES = [{"id": "in", "type": "input"}, {"id": "out", "type": "output"}]
EDGES = [{"id": "e", "type": "direct", "from": "in", "to": "out"}]


def _flow(**extra: Any) -> dict:
    return {"spec_version": "0.2.0", "id": "f", "name": "f", "nodes": NODES, "edges": EDGES, **extra}


async def _user(client, name: str) -> dict:
    r = await client.post("/auth/register", json={"email": f"{name}@example.com", "password": "Password1"})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['token']}"}


# ── codegen guard: the wrong kind of value is refused, not passed on ────────

BREAK = 'x""";__import__("os").system("true");"""'


@pytest.mark.parametrize("key", ["name", "label", "description", "role", "goal", "backstory", "title"])
@pytest.mark.parametrize("value", [[BREAK], {"a": BREAK}, [[BREAK]], 1, True])
def test_a_text_setting_that_is_not_text_is_refused(key: str, value: Any) -> None:
    with pytest.raises(UnsafeSpecError):
        prepare_for_codegen(_flow(**{key: value}))


@pytest.mark.parametrize("runtime", ["langgraph", "crewai", "microsoft_agent_framework"])
async def test_a_name_that_is_a_list_is_refused_by_the_api(client, runtime: str) -> None:
    headers = await _user(client, "attacker")
    for route in ("/run", "/compile"):
        r = await client.post(f"{route}?runtime={runtime}", json={"spec": _flow(name=[BREAK])}, headers=headers)
        assert r.status_code == 400, r.text


def test_the_authors_own_data_keeps_its_shape() -> None:
    spec = _flow(
        flow_config={"initial_inputs": {"name": {"first": "a"}, "goal": 1}},
        state_schema={"type": "object", "properties": {"name": {"type": "string", "default": {"label": []}}}},
        tools={"description": {"source": "npm", "input_schema": {"role": {"type": "string"}}}},
    )
    assert prepare_for_codegen(spec) == spec


@pytest.mark.parametrize("mark", ["\x0b", "\x0c", "\x1c", "\x85", "\u2028"])
def test_a_line_of_text_cannot_end_a_line(mark: str) -> None:
    assert prepare_for_codegen(_flow(label=f"a{mark}b"))["label"] == "a b"
    with pytest.raises(UnsafeSpecError):
        prepare_for_codegen(_flow(expr=f"$.state.a == 'x{mark}y'"))


# ── memory stores ───────────────────────────────────────────────────────────


def _memory_flow(kind: str) -> dict:
    node: dict = {"id": "m", "type": kind, "store_id": "profile"}
    node.update(
        {"key_expr": "$.state.who", "value_expr": "$.state.secret"}
        if kind == "memory_write"
        else {"key_expr": "$.state.who", "output_key": "got"}
    )
    return {
        "spec_version": "0.2.0",
        "id": f"f-{kind.replace('_', '-')}",
        "name": "m",
        "memory_stores": {"profile": {"type": "key_value", "backend": "redis"}},
        "state_schema": {"type": "object", "properties": {k: {"type": "string"} for k in ("who", "secret", "got")}},
        "nodes": [{"id": "in", "type": "input"}, node, {"id": "out", "type": "output"}],
        "edges": [{"from": "in", "to": "m", "type": "direct"}, {"from": "m", "to": "out", "type": "direct"}],
    }


async def test_one_organisation_does_not_read_anothers_memory(client, monkeypatch: pytest.MonkeyPatch) -> None:
    redis = pytest.importorskip("redis")
    stored: dict[str, str] = {}

    class Shared:
        def get(self, key: str) -> str | None:
            return stored.get(key)

        def setex(self, key: str, _ttl: int, value: str) -> None:
            stored[key] = value

        def exists(self, key: str) -> bool:
            return key in stored

    monkeypatch.setattr(redis, "from_url", lambda *_a, **_kw: Shared())
    monkeypatch.setenv("REDIS_URL", "redis://fake")
    a, b = await _user(client, "tenant-a"), await _user(client, "tenant-b")

    async def run(headers: dict, kind: str, inputs: dict) -> str:
        r = await client.post("/run", json={"spec": _memory_flow(kind), "inputs": inputs}, headers=headers)
        assert r.status_code == 202, r.text
        job = (await client.get(f"/run/{r.json()['job_id']}", headers=headers)).json()
        assert job["status"] == "done", job
        return job["result"]

    await run(a, "memory_write", {"who": "alice", "secret": "A-PRIVATE-VALUE"})
    assert list(stored) and all(k.startswith("buildaharness:org:") for k in stored)
    assert "A-PRIVATE-VALUE" not in await run(b, "memory_read", {"who": "alice"})
    assert "A-PRIVATE-VALUE" in await run(a, "memory_read", {"who": "alice"})


async def test_the_bridge_keeps_scopes_apart(client, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BRIDGE_API_KEY", "k")

    def headers(scope: str | None) -> dict:
        return {"X-Bridge-Key": "k"} | ({"X-Memory-Scope": scope} if scope is not None else {})

    await client.post("/run/memory_write", json={"store_id": "s", "key": "x", "value": 1}, headers=headers("a"))
    other = await client.post("/run/memory_read", json={"store_id": "s", "key": "x"}, headers=headers("b"))
    assert other.json() == {"value": None}
    for scope in (None, "", "a:b"):
        r = await client.post("/run/memory_read", json={"store_id": "s", "key": "x"}, headers=headers(scope))
        assert r.status_code == 400
    private = {"module": "rag_utils", "function": "__class__", "state": {}}
    assert (await client.post("/run/fn_ref", json=private, headers=headers("a"))).status_code == 400


# ── the server's own database and settings ──────────────────────────────────

SQL = {"tools": {"sql_query": {"source": "npm", "tool_ref": "sql"}}}


@pytest.mark.parametrize(
    ("platform", "tool"),
    [
        ("postgresql+asyncpg://app:p@db:5432/bah", None),
        ("postgresql+asyncpg://app:p@db:5432/bah", "postgresql://reader:p@db/bah"),
        ("postgresql+asyncpg://app:p@db:5432/bah", "postgresql://app:p@db:5432/other"),
        ("postgresql+asyncpg://app:p@localhost/bah", "postgresql://reader:p@127.0.0.1:5432/bah"),
        ("postgresql+asyncpg://app:p@db/bah", "postgresql://app:p@/other?host=db"),
        ("sqlite+aiosqlite:///./bah.db", "sqlite:///bah.db"),
        ("postgresql://app:p@db/bah", "not a url"),
    ],
)
def test_sql_query_does_not_reach_the_platform(monkeypatch: pytest.MonkeyPatch, platform: str, tool: str) -> None:
    monkeypatch.setattr("db.DATABASE_URL", platform)
    monkeypatch.delenv("SQL_TOOL_DATABASE_URL", raising=False)
    if tool:
        monkeypatch.setenv("SQL_TOOL_DATABASE_URL", tool)
    with pytest.raises(ModuleNotAllowedError):
        require_listed_modules(_flow(**SQL))


def test_sql_query_uses_a_database_of_its_own(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("db.DATABASE_URL", "postgresql+asyncpg://app:p@db:5432/bah")
    monkeypatch.setenv("SQL_TOOL_DATABASE_URL", "postgresql://reader:p@db:5432/analytics")
    require_listed_modules(_flow(**SQL))


def test_an_mcp_url_is_not_any_server_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("INTERNAL_SERVICE_URL", "http://internal")
    monkeypatch.setenv("TAVILY_MCP_URL", "http://tavily")
    tool = {"source": "mcp", "mcp_server_url": "${INTERNAL_SERVICE_URL}"}
    with pytest.raises(ModuleNotAllowedError):
        require_listed_modules(_flow(tools={"t": tool}))
    require_listed_modules(_flow(tools={"t": {**tool, "mcp_server_url": "${TAVILY_MCP_URL}"}}))


# ── discovery and orgs ──────────────────────────────────────────────────────


async def test_agents_are_not_listed_to_everyone(client) -> None:
    r = await client.get("/.well-known/agent.json")
    assert r.status_code == 404 and "{flow_id}" in r.json()["detail"]


async def test_inviting_the_last_admin_again_does_not_demote_them(client) -> None:
    headers = await _user(client, "boss")
    org = (await client.post("/orgs", json={"name": "o"}, headers=headers)).json()
    invite = {"email": "boss@example.com", "role": "member"}
    r = await client.post(f"/orgs/{org['id']}/members", json=invite, headers=headers)
    assert r.status_code == 409, r.text
