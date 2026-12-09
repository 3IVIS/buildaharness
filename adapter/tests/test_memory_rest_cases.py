"""The runner of the language-neutral /memory/* REST case file (spec/memory-rest-cases.json) for the Python app.

``packages/memory-service`` runs the file against the TypeScript handler directly (vitest); ``test_memory_proxy.py``
runs it here through the FastAPI app, the authenticating proxy and the built service, so authentication, owner scoping
and forwarding are covered end to end. The format (actors, env, steps, matchers, expansions) is described in the
file's own ``format`` section; this module and ``packages/memory-service/src/rest-cases.ts`` are its two runners and
must stay line-for-line equivalent. (The third runner, for the Python router, went with the Python memory twin on
2026-12-09; the frozen records of its data layout are ``packages/memory-service/golden/python-written.json``.)
"""

from __future__ import annotations

import asyncio
import json
import re
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
CASE_FILE = ROOT / "spec" / "memory-rest-cases.json"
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
    expect = step["expect"]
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


def test_case_file_is_well_formed():
    ids = [c["id"] for c in _SPEC["cases"]]
    assert len(ids) == len(set(ids))
    assert _SPEC["version"] == 1
    routes = {r for c in _SPEC["cases"] for r in c.get("routes", [])}
    assert routes == set(_SPEC["routes"]), sorted(routes ^ set(_SPEC["routes"]))
