"""Against the real server: `npm run build -w packages/memory` first."""

import pytest

from buildaharness_memory import MemoryServerError


def test_round_trip(server):
    host, _ = server
    added = host.add("I live in Gdansk", userId="alice", runId="c1", facts=[{"claim": "lives in Gdansk"}])
    memory_id = added["results"][0]["id"]
    assert "lives in Gdansk" in host.build_context("Gdansk", {"userId": "alice", "runId": "c2"})
    assert host.get(memory_id, "alice")["strength"] == "established"
    assert host.why(memory_id, "alice")["entries"][0]["text"] == "I live in Gdansk"
    assert [c["reason"] for c in host.history(memory_id, "alice")] == ["added"]
    assert host.update(memory_id, "alice", "lives in Oslo")["memory"] == "lives in Oslo"
    host.record_action("alice", {"tool": "send", "summary": "sent it", "outcome": "succeeded", "observedBy": "runtime"}, runId="c1")
    assert [e["kind"] for e in host.timeline("alice", runId="c1")["results"]] == ["message", "action"]
    assert host.export("alice")["memories"][0]["id"] == memory_id
    host.delete(memory_id, "alice", erase=True)
    assert host.get_all("alice")["results"] == []


def test_agent_waits_and_the_person_decides(server):
    host, agent = server
    proposed = agent.propose("likes tea", userId="alice")["results"][0]
    assert proposed["status"] == "waiting"
    with pytest.raises(MemoryServerError) as refused:
        agent.confirm(proposed["id"], "alice")
    assert refused.value.status == 403
    assert [m["id"] for m in host.pending("alice")["results"]] == [proposed["id"]]
    assert host.confirm(proposed["id"], "alice")["status"] == "active"


def test_another_user_is_refused(server):
    host, _ = server
    with pytest.raises(MemoryServerError) as refused:
        host.get_all("bob")
    assert refused.value.status == 403
