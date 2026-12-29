"""The routes the Mastra runner calls back on need the key the two share."""

from __future__ import annotations

import pytest

from compiler import compile_mastra

ROUTES = [
    ("/run/fn_ref", {"module": "rag_utils", "function": "missing", "state": {}}),
    ("/run/memory_write", {"store_id": "s", "key": "k", "value": 1}),
    ("/run/memory_read", {"store_id": "s", "key": "k"}),
]


@pytest.mark.parametrize(("route", "body"), ROUTES)
@pytest.mark.parametrize(
    ("configured", "sent", "status"),
    [(None, None, 503), (None, "", 503), ("right", None, 401), ("right", "wrong", 401), ("right", "rïght", 401)],
)
async def test_a_call_without_the_key_is_refused(
    client,
    monkeypatch: pytest.MonkeyPatch,
    route: str,
    body: dict,
    configured: str | None,
    sent: str | None,
    status: int,
) -> None:
    if configured is None:
        monkeypatch.delenv("BRIDGE_API_KEY", raising=False)
    else:
        monkeypatch.setenv("BRIDGE_API_KEY", configured)
    headers = {} if sent is None else {"X-Bridge-Key": sent.encode("latin-1")}
    response = await client.post(route, json=body, headers=headers)
    assert response.status_code == status, response.text


async def test_a_call_with_the_key_is_served(client, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BRIDGE_API_KEY", "right")
    headers = {"X-Bridge-Key": "right", "X-Memory-Scope": "org-1"}
    written = await client.post("/run/memory_write", json={"store_id": "s", "key": "k", "value": 7}, headers=headers)
    read = await client.post("/run/memory_read", json={"store_id": "s", "key": "k"}, headers=headers)
    assert written.status_code == 200 and read.json() == {"value": 7}


def test_the_generated_code_sends_the_key() -> None:
    nodes = [
        {"id": "f", "type": "transform", "mode": "fn_ref", "fn_ref": "rag_utils:join"},
        {"id": "r", "type": "memory_read", "store_id": "s", "key_expr": "k", "output_key": "o"},
        {"id": "w", "type": "memory_write", "store_id": "s", "key_expr": "k", "value_expr": "v"},
    ]
    stores = {"s": {"type": "key_value", "backend": "redis"}}
    edges = [{"from": "f", "to": "r"}, {"from": "r", "to": "w"}]
    code, _ = compile_mastra({"id": "x", "nodes": nodes, "edges": edges, "memory_stores": stores})
    assert code.count("}/run/") >= 3
    assert code.count("'X-Bridge-Key': process.env.BRIDGE_API_KEY") == code.count("}/run/")
    assert code.count("'X-Memory-Scope': globalThis.__bahMemoryScope") == 2  # the two memory calls
