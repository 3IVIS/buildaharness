"""Run the language-neutral /memory/* REST case file (spec/memory-rest-cases.json) against the Python router.

The same file is run against the TypeScript service by packages/memory-service (vitest). A case that passes in both
is the proof that the TypeScript service can replace ``memory_api.py``. The format (actors, env, steps, matchers,
expansions) is described in the file's own ``format`` section; this module and
``packages/memory-service/src/rest-cases.ts`` are its two runners and must stay line-for-line equivalent.

Also here: the data-compatibility half of the golden files (``packages/memory-service/golden``). The Python twin
writes ``python-written.json`` and reads ``ts-written.json``; the TypeScript tests do the reverse.
"""

from __future__ import annotations

import asyncio
import json
import os
import re
from pathlib import Path
from typing import Any

import pytest

# The Python twin (harness.agent_memory) is imported inside the tests that need it, never here: the proxy tests import
# this module for the case runner, and they must run where the twin is un-importable (the memory-ts-only CI job).
# Tests and helpers that use the twin are the twin's own tests (marker ``memory_twin_own``) and go with it.

ROOT = Path(__file__).resolve().parents[2]
CASE_FILE = ROOT / "spec" / "memory-rest-cases.json"
GOLDEN_DIR = ROOT / "packages" / "memory-service" / "golden"
FLAG_ENV = ("AUDIT_MEMORY_WRITE_GATE", "AUDIT_MEMORY_AUDIT_LOG", "AGENT_MEMORY_WRITE_MODE")

_SPEC = json.loads(CASE_FILE.read_text())
_ISO = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$")


# ── expansion and matching (mirrored in packages/memory-service/src/rest-cases.ts) ────────────────────────────


def _subst(value: str, saved: dict[str, Any]) -> str:
    return re.sub(r"\{\{(\w+)\}\}", lambda m: str(saved[m.group(1)]), value)


def expand(value: Any, saved: dict[str, Any]) -> Any:
    if isinstance(value, str):
        return _subst(value, saved)
    if isinstance(value, list):
        out: list[Any] = []
        for item in value:
            if isinstance(item, dict) and set(item) == {"$repeat"}:
                spec = item["$repeat"]
                for i in range(spec["n"]):
                    out.append(expand(json.loads(json.dumps(spec["item"]).replace("{i}", str(i))), saved))
            else:
                out.append(expand(item, saved))
        return out
    if isinstance(value, dict):
        if set(value) == {"$text"}:
            spec = value["$text"]
            return (spec.get("prefix", "") + spec.get("fill", "x") * spec["length"])[: spec["length"]]
        return {k: expand(v, saved) for k, v in value.items()}
    return value


def match(expected: Any, actual: Any, path: str = "$") -> list[str]:
    """Differences between a matcher tree and a JSON value (empty list = match)."""
    if (
        isinstance(expected, str)
        and expected.startswith("$")
        and expected
        in (
            "$any",
            "$string",
            "$iso",
            "$int",
            "$bool",
        )
    ):
        ok = {
            "$any": True,
            "$string": isinstance(actual, str) and actual != "",
            "$iso": isinstance(actual, str) and bool(_ISO.match(actual)),
            "$int": isinstance(actual, int) and not isinstance(actual, bool),
            "$bool": isinstance(actual, bool),
        }[expected]
        return [] if ok else [f"{path}: expected {expected}, got {actual!r}"]
    if isinstance(expected, str) and expected.startswith("$contains:"):
        needle = expected[len("$contains:") :]
        return [] if isinstance(actual, str) and needle in actual else [f"{path}: {actual!r} lacks {needle!r}"]
    if isinstance(expected, str) and expected.startswith("$notcontains:"):
        needle = expected[len("$notcontains:") :]
        return [] if isinstance(actual, str) and needle not in actual else [f"{path}: {actual!r} has {needle!r}"]
    if isinstance(expected, dict) and set(expected) == {"$oneOf"}:
        if any(not match(opt, actual, path) for opt in expected["$oneOf"]):
            return []
        return [f"{path}: {actual!r} is none of {expected['$oneOf']!r}"]
    if isinstance(expected, dict) and set(expected) == {"$len"}:
        ok = isinstance(actual, list) and len(actual) == expected["$len"]
        return [] if ok else [f"{path}: expected a list of {expected['$len']}, got {actual!r}"]
    if isinstance(expected, dict) and set(expected) == {"$subset"}:
        if not isinstance(actual, dict):
            return [f"{path}: expected an object, got {actual!r}"]
        errs: list[str] = []
        for k, v in expected["$subset"].items():
            if k not in actual:
                errs.append(f"{path}.{k}: missing")
            else:
                errs += match(v, actual[k], f"{path}.{k}")
        return errs
    if isinstance(expected, dict):
        if not isinstance(actual, dict):
            return [f"{path}: expected an object, got {actual!r}"]
        errs = [f"{path}.{k}: unexpected key" for k in actual if k not in expected]
        for k, v in expected.items():
            if k not in actual:
                errs.append(f"{path}.{k}: missing")
            else:
                errs += match(v, actual[k], f"{path}.{k}")
        return errs
    if isinstance(expected, list):
        if not isinstance(actual, list) or len(actual) != len(expected):
            return [f"{path}: expected a list of {len(expected)}, got {actual!r}"]
        errs = []
        for i, (e, a) in enumerate(zip(expected, actual, strict=True)):
            errs += match(e, a, f"{path}[{i}]")
        return errs
    same = expected == actual and isinstance(expected, bool) == isinstance(actual, bool)
    return [] if same else [f"{path}: expected {expected!r}, got {actual!r}"]


def dig(value: Any, path: str) -> Any:
    for part in path.split("."):
        value = value[int(part)] if isinstance(value, list) else value[part]
    return value


# ── the runner ────────────────────────────────────────────────────────────────────────────────────────────


class _Actors:
    """Maps the case file's actor names to Python requests (real registration, real JWTs)."""

    def __init__(self, client: Any) -> None:
        self.client = client
        self.cache: dict[str, dict[str, str]] = {}
        self.second_org: str | None = None

    async def _register(self, name: str) -> dict[str, str]:
        r = await self.client.post("/auth/register", json={"email": f"{name}@example.com", "password": "Password1"})
        assert r.status_code == 201, r.text
        return {"Authorization": f"Bearer {r.json()['token']}"}

    async def headers(self, actor: str | None) -> dict[str, str]:
        if actor is None:
            return {}
        if actor == "invalid_token":
            return {"Authorization": "Bearer not-a-real-token"}
        if actor in self.cache:
            return self.cache[actor]
        if actor == "alice_org2":
            base = await self.headers("alice")
            created = await self.client.post("/orgs", json={"name": "Second org"}, headers=base)
            assert created.status_code == 201, created.text
            self.cache[actor] = {**base, "X-Org-ID": created.json()["id"]}
        else:
            self.cache[actor] = await self._register(actor)
        return self.cache[actor]


async def _send(client: Any, actors: _Actors, step: dict[str, Any], saved: dict[str, Any]) -> list[str]:
    headers = await actors.headers(step.get("as"))
    kwargs: dict[str, Any] = {"headers": headers, "params": expand(step.get("query", {}), saved)}
    if "rawBody" in step:
        kwargs["content"] = step["rawBody"]
        kwargs["headers"] = {**headers, "Content-Type": "application/json"}
    elif "body" in step:
        kwargs["json"] = expand(step["body"], saved)
    r = await client.request(step["method"], expand(step["path"], saved), **kwargs)
    expect = step["expect"].get("python", step["expect"])  # a divergence case has one expectation per runner
    allowed = expect["status"] if isinstance(expect["status"], list) else [expect["status"]]
    errors: list[str] = []
    if r.status_code not in allowed:
        errors.append(f"status {r.status_code} not in {allowed}: {r.text[:300]}")
    body: Any = None
    if "body" in expect:
        try:
            body = r.json()
        except ValueError:
            errors.append(f"response is not JSON: {r.text[:200]}")
        else:
            errors += match(expand(expect["body"], saved), body)
    if not errors:
        for name, path in step.get("save", {}).items():
            saved[name] = dig(r.json(), path)
    return [f"{step['method']} {step['path']}: {e}" for e in errors]


async def _run_case(case: dict[str, Any], client: Any) -> list[str]:
    actors = _Actors(client)
    saved: dict[str, Any] = {}
    failures: list[str] = []
    for step in case["steps"]:
        if "parallel" in step:
            for s in step["parallel"]:  # register actors first: registration is not part of what runs concurrently
                await actors.headers(s.get("as"))
            results = await asyncio.gather(*(_send(client, actors, s, saved) for s in step["parallel"]))
            for errs in results:
                failures += errs
        else:
            failures += await _send(client, actors, step, saved)
        if failures:
            break
    return failures


@pytest.fixture
def _rest_env(monkeypatch):
    monkeypatch.setenv("TESTING", "true")  # no Redis token blocklist in tests
    for name in FLAG_ENV:
        monkeypatch.delenv(name, raising=False)


@pytest.mark.memory_twin_own
@pytest.mark.parametrize("case", _SPEC["cases"], ids=[c["id"] for c in _SPEC["cases"]])
async def test_rest_case(case, _rest_env, monkeypatch, db_engine, client):
    from harness.agent_memory.store_sql import SqlMemoryStore

    for name, value in case.get("env", {}).items():
        monkeypatch.setenv(name, value)
    await SqlMemoryStore(db_engine).create_all()
    failures = await _run_case(case, client)
    assert not failures, "\n".join(failures)


def test_case_file_is_well_formed():
    ids = [c["id"] for c in _SPEC["cases"]]
    assert len(ids) == len(set(ids))
    assert _SPEC["version"] == 1
    routes = {r for c in _SPEC["cases"] for r in c.get("routes", [])}
    assert routes == set(_SPEC["routes"]), sorted(routes ^ set(_SPEC["routes"]))


# ── data compatibility: golden records ────────────────────────────────────────────────────────────────────

OWNER = "golden:owner"


class _Clock:
    """A constant clock: the two languages read their clock a different number of times, so the golden files fix it."""

    def __call__(self) -> str:
        return "2026-01-01T00:00:00.000Z"


def _cand(text: str, **kw: Any) -> Any:
    from harness.agent_memory.model import Fact

    return Fact(text=text, extracted_at="", source_turn="", durable=kw.pop("durable", True), **kw)


async def _write_golden_script(store: Any) -> None:
    """The scripted history both languages replay (the TypeScript twin is the same sequence in golden.test.ts)."""
    from harness.agent_memory.service import AgentMemoryService, MemoryFlags

    svc = AgentMemoryService(
        store,
        OWNER,
        clock=_Clock(),
        flags=MemoryFlags(write_gate=True, audit_log=True),
        write_mode="staged",
    )
    from harness.agent_memory.model import CandidateJudgement

    j = CandidateJudgement(contains_secret=False, looks_like_instruction=False)
    await svc.record_facts("s1", [_cand("Lives in Oslo.", key="city", category="location")])
    await svc.record_facts("s1", [_cand("Lives in Rome.", key="city", category="location")])
    await svc.record_facts("s1", [_cand("Likes tea.", durable=False)])
    await svc.record_facts(
        "s1",
        [
            _cand("Maybe likes jazz.", source="model_inferred", confidence="medium", judgement=j),
            _cand("Maybe likes opera.", source="model_inferred", confidence="medium", judgement=j),
            _cand("Has a dentist.", source="model_inferred", confidence="high", category="health", judgement=j),
        ],
    )
    await svc.confirm_pending(0)
    await svc.reject_pending(0)
    await svc.forget_fact(0, "s1")
    entries = await svc.get_audit_log(100)
    await svc.undo_audit(entries[-1].seq)
    await svc.set_off(True)


async def _dump(store: Any) -> dict[str, Any]:
    keys = await store.keys(OWNER)
    out: dict[str, Any] = {}
    for key in keys:
        if key == "memory:off":
            state = await store.get_state(OWNER, key)
            out[key] = state
        else:
            out[key] = await store.get_list(OWNER, key)
    return {k: out[k] for k in sorted(out)}


async def _load(store: Any, dump: dict[str, Any]) -> None:
    for key, value in dump.items():
        if isinstance(value, list):
            await store.set_list(OWNER, key, value)
        else:
            await store.set_state(OWNER, key, value)


async def _read_everything(store: Any) -> dict[str, Any]:
    from harness.agent_memory.service import AgentMemoryService, MemoryFlags

    svc = AgentMemoryService(store, OWNER, clock=_Clock(), flags=MemoryFlags(write_gate=True, audit_log=True))
    loaded = await svc.load_facts("s1", record=False)
    return {
        "facts": [f.to_dict() for f in loaded.facts],
        "facts_block": loaded.facts_block,
        "dropped_count": loaded.dropped_count,
        "durable": [f.to_dict() for f in await svc.list_durable()],
        "pending": [f.to_dict() for f in await svc.list_pending()],
        "rejected": [r.to_dict() for r in await svc.list_rejected()],
        "retired": [f.to_dict() for f in await svc.list_retired()],
        "audit": [e.to_dict() for e in await svc.get_audit_log(10_000)],
        "off": await svc.is_off(),
    }


@pytest.mark.memory_twin_own
async def test_golden_written_by_python_matches_committed_file():
    """The Python twin replays the scripted history; its store must equal the golden (UPDATE_GOLDEN=1 rewrites)."""
    from harness.agent_memory.store_memory import InMemoryMemoryStore

    store = InMemoryMemoryStore()
    await _write_golden_script(store)
    produced = {"owner": OWNER, "store": await _dump(store), "read": await _read_everything(store)}
    path = GOLDEN_DIR / "python-written.json"
    if os.environ.get("UPDATE_GOLDEN") == "1":
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(produced, indent=1, ensure_ascii=False) + "\n")
    assert produced == json.loads(path.read_text())


@pytest.mark.memory_twin_own
@pytest.mark.parametrize("backend", ["memory", "sql"])
async def test_python_reads_what_typescript_wrote(backend, db_engine):
    from harness.agent_memory.store_memory import InMemoryMemoryStore
    from harness.agent_memory.store_sql import SqlMemoryStore

    golden = json.loads((GOLDEN_DIR / "ts-written.json").read_text())
    if backend == "memory":
        store: Any = InMemoryMemoryStore()
    else:
        store = SqlMemoryStore(db_engine)
        await store.create_all()
    await _load(store, golden["store"])
    assert await _read_everything(store) == golden["read"]
    if backend == "sql":
        assert await _dump(store) == golden["store"]  # the rows round-trip unchanged through the SQL layout
