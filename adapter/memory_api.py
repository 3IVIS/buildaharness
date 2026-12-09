"""
Agent memory REST surface (M8 / WP-D) over ``harness.agent_memory.AgentMemoryService``.

GET    /memory/facts                    → durable + session facts (merged, durable first) + dropped count
GET    /memory/render                   → the budgeted facts block exactly as a prompt would receive it
POST   /memory/facts                    → record candidate facts (gated; see below)
DELETE /memory/facts/{index}            → forget the nth fact of the merged list (0-based)
GET    /memory/pending                  → candidates waiting for the user
POST   /memory/pending/{index}/confirm  → promote a pending fact to durable
POST   /memory/pending/{index}/reject   → move a pending fact to the rejected store
GET    /memory/history                  → audit log (newest last)
POST   /memory/history/{seq}/undo       → exact-restore undo of one audit entry
GET    /memory/export                   → every store for the caller, for review/backup
GET    /memory/status                   → off switch state + effective flags
POST   /memory/off | /memory/on         → the memory off switch

Auth + scoping: every route requires a bearer token and resolves the active org exactly as the
sibling routers do (OrgDep). The memory owner id is ``"<org_id>:<user_id>"`` so one user's facts
never leak across users or across orgs; a user in two orgs has two memories.

Safety (structural, not textual): the record endpoint accepts only candidates whose
``source == "user_asserted"`` and whose ``origin`` is absent or ``user``, UNLESS the write gate
(``AUDIT_MEMORY_WRITE_GATE``) is on. Model-inferred or agent/tool/web text can therefore never be
stored unredacted and unflagged through this router. The extractor (``harness.agent_memory.
extractor``) is deliberately NOT wired to any route here.

Backend switch (``MEMORY_BACKEND``, read on every request): ``auto`` (the default since 2026-12-09) uses the TypeScript
service when ``MEMORY_SERVICE_URL`` and ``MEMORY_SERVICE_KEY`` are both set and the service answers on its port, and
otherwise this module (with a one-time warning naming what is missing); ``ts`` always forwards, strictly (503 without
the key, 502 when the service is down); ``python`` always answers from this module. Forwarding sends each request to the
TypeScript service (``packages/memory-service``) after authenticating it here, with the shared secret
``MEMORY_SERVICE_KEY`` in ``x-memory-service-key`` and the owner in ``x-memory-owner`` (``<org_id>:<user_id>``). See
``_TsOnlyRoute`` below.

The Python twin (``harness.agent_memory``) is imported lazily, inside the handlers that need it, so a deployment (or a
CI job) where ``MEMORY_BACKEND=ts`` never imports it. Everything that touches the twin is marked ``# twin:``; that is
what the deletion PR removes.

Not ported from the TS MemoryService (behaviour differs; do not assume parity beyond the shared
contract ``spec/memory-core.json``): corroboration and the entry/promotion-time contradiction
checks, the lexical fact pass, episodic digests, the post-turn reviewer and consolidation. The
audit log is empty unless ``AUDIT_MEMORY_AUDIT_LOG`` is on. Write mode comes from
``AGENT_MEMORY_WRITE_MODE`` (auto|staged|user_only, default staged).
"""

from __future__ import annotations

import logging
import os
import re
import socket
import time
import weakref
from datetime import UTC, datetime
from typing import Annotated, Any
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from fastapi.responses import RedirectResponse
from fastapi.routing import APIRoute
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.routing import Match

from auth import current_user
from db import User, get_session
from org_context import OrgDep

logger = logging.getLogger(__name__)

_DEFAULT_SERVICE_URL = "http://127.0.0.1:8010"
IN_TURN = "in_turn"  # twin: the value of harness.agent_memory.routing.IN_TURN (a test keeps them equal)

# ── Backend choice ────────────────────────────────────────────────────────────────────────────────────────────
_PROBE_TIMEOUT_S = 0.25
_PROBE_TTL_UP_S = 5.0
_PROBE_TTL_DOWN_S = 10.0
_probe_cache: dict[str, tuple[float, bool]] = {}
_warned: set[str] = set()


def _warn_once(key: str, message: str) -> None:
    if key not in _warned:
        _warned.add(key)
        logger.warning(message)


def reset_backend_state() -> None:
    """Forget the reachability cache and the warnings already given (tests)."""
    _probe_cache.clear()
    _warned.clear()


def _service_reachable(url: str) -> bool:
    """Does something listen where the service should be? A TCP connect, cached for a few seconds."""
    now = time.monotonic()
    hit = _probe_cache.get(url)
    if hit is not None and now < hit[0]:
        return hit[1]
    parts = urlsplit(url)
    host = parts.hostname or "127.0.0.1"
    port = parts.port or (443 if parts.scheme == "https" else 80)
    try:
        with socket.create_connection((host, port), timeout=_PROBE_TIMEOUT_S):
            up = True
    except OSError:
        up = False
    _probe_cache[url] = (now + (_PROBE_TTL_UP_S if up else _PROBE_TTL_DOWN_S), up)
    return up


def memory_backend_mode() -> str:
    """The configured mode: ``auto`` (default, also empty), ``ts`` or ``python``. Anything else is ``python``."""
    raw = os.getenv("MEMORY_BACKEND", "").strip().lower()
    if raw in ("", "auto"):
        return "auto"
    if raw == "ts":
        return "ts"
    if raw != "python":
        _warn_once(
            f"mode:{raw}", f"MEMORY_BACKEND={raw!r} is not auto|ts|python; using the Python memory implementation"
        )
    return "python"


def memory_backend() -> str:
    """The implementation that answers this request: ``ts`` or ``python``. Read per request, so a deployment can
    switch without a code change. ``auto`` picks ``ts`` only when URL and key are set and the service listens."""
    mode = memory_backend_mode()
    if mode != "auto":
        return mode
    url = os.getenv("MEMORY_SERVICE_URL", "").strip()
    key = os.getenv("MEMORY_SERVICE_KEY", "").strip()
    missing = [n for n, v in (("MEMORY_SERVICE_URL", url), ("MEMORY_SERVICE_KEY", key)) if not v]
    if missing:
        _warn_once(
            "auto-missing:" + ",".join(missing),
            f"MEMORY_BACKEND=auto: {' and '.join(missing)} not set; using the Python memory implementation. "
            "Set both to use the TypeScript memory service (docs/deployment.md).",
        )
        return "python"
    if not _service_reachable(url):
        _warn_once(
            f"auto-down:{url}",
            f"MEMORY_BACKEND=auto: the memory service at {url} is not reachable; using the Python memory "
            "implementation until it is (memories are stored per implementation: see docs/deployment.md).",
        )
        return "python"
    return "ts"


class _TsOnlyRoute(APIRoute):
    """A route that exists only while the TypeScript service answers; otherwise the Python routes do."""

    def matches(self, scope: Any) -> tuple[Match, Any]:
        if memory_backend() != "ts":
            return Match.NONE, {}
        return super().matches(scope)


router = APIRouter(prefix="/memory", tags=["memory"])

# ── Proxy to the TypeScript service (MEMORY_BACKEND=ts, or auto with the service configured) ──────────────────
# Registered before the Python routes. Python keeps authentication (bearer token, active org); the TypeScript service
# does validation, storage and the response. A request for a known route authenticates first (as the Python routes
# do); anything else (unknown path, wrong method) is forwarded without an owner and the service answers 404/405
# before authentication, as FastAPI does.

_PROXY_ROUTES: list[tuple[str, list[str]]] = [
    ("/facts", ["GET", "POST"]),
    ("/render", ["GET"]),
    ("/facts/{index}", ["DELETE"]),
    ("/pending", ["GET"]),
    ("/pending/{index}/confirm", ["POST"]),
    ("/pending/{index}/reject", ["POST"]),
    ("/history", ["GET"]),
    ("/history/{seq}/undo", ["POST"]),
    ("/export", ["GET"]),
    ("/status", ["GET"]),
    ("/off", ["POST"]),
    ("/on", ["POST"]),
]
_KNOWN_PATHS = re.compile(
    r"^/memory/(facts(/[^/]+)?|render|pending(/[^/]+/(confirm|reject))?|history(/[^/]+/undo)?|export|status|off|on)$"
)
_PROXY_TIMEOUT_S = 30.0


async def _forward(request: Request, owner: str | None) -> Response:
    key = os.getenv("MEMORY_SERVICE_KEY", "")
    if not key:
        raise HTTPException(status_code=503, detail="memory service is not configured (MEMORY_SERVICE_KEY)")
    base = (os.getenv("MEMORY_SERVICE_URL", "").strip() or _DEFAULT_SERVICE_URL).rstrip("/")
    url = base + request.url.path.rstrip("/") if request.url.path != "/memory/" else base + "/memory/"
    if request.url.query:
        url += "?" + request.url.query
    headers = {"x-memory-service-key": key}
    if owner is not None:
        headers["x-memory-owner"] = owner
    if ctype := request.headers.get("content-type"):
        headers["content-type"] = ctype
    try:
        async with httpx.AsyncClient(timeout=_PROXY_TIMEOUT_S) as http:
            upstream = await http.request(request.method, url, headers=headers, content=await request.body())
    except httpx.HTTPError as exc:
        raise HTTPException(status_code=502, detail="memory service unavailable") from exc
    return Response(
        content=upstream.content,
        status_code=upstream.status_code,
        media_type=upstream.headers.get("content-type"),
    )


async def _proxy_known(
    request: Request,
    org: OrgDep,
    user: Annotated[User, Depends(current_user)],
) -> Response:
    return await _forward(request, owner_id_for(org, user))


async def _proxy_other(request: Request) -> Response:
    path = request.url.path
    if path.endswith("/") and _KNOWN_PATHS.match(path.rstrip("/")):
        # What FastAPI does for a known route with a trailing slash: redirect to the canonical path (307, query kept).
        target = path.rstrip("/") + (f"?{request.url.query}" if request.url.query else "")
        return RedirectResponse(target, status_code=307)
    return await _forward(request, None)


for _path, _methods in _PROXY_ROUTES:
    router.add_api_route(
        _path, _proxy_known, methods=_methods, route_class_override=_TsOnlyRoute, include_in_schema=False
    )
router.add_api_route(
    "",
    _proxy_other,
    methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    route_class_override=_TsOnlyRoute,
    include_in_schema=False,
)
router.add_api_route(
    "/{rest:path}",
    _proxy_other,
    methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    route_class_override=_TsOnlyRoute,
    include_in_schema=False,
)


_MAX_CANDIDATES = 50
_MAX_TEXT = 2000

# ── Dependencies ──────────────────────────────────────────────────────────────

_STORES: weakref.WeakKeyDictionary[Any, Any] = weakref.WeakKeyDictionary()


async def get_memory_store(db: Annotated[AsyncSession, Depends(get_session)]) -> Any:
    """One SqlMemoryStore per engine (its writer lock must be shared across requests)."""
    from harness.agent_memory.store_sql import SqlMemoryStore  # twin: lazy, see the module docstring

    engine = db.bind
    store = _STORES.get(engine)
    if store is None:
        store = SqlMemoryStore(engine)  # type: ignore[arg-type]
        _STORES[engine] = store
    return store


def _clock() -> str:
    return datetime.now(UTC).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def owner_id_for(org: Any, user: User) -> str:
    return f"{org.id}:{user.id}"


async def get_memory_service(
    org: OrgDep,
    user: Annotated[User, Depends(current_user)],
    store: Annotated[Any, Depends(get_memory_store)],
    project: Annotated[str | None, Query(max_length=200)] = None,
) -> Any:
    from harness.agent_memory.service import AgentMemoryService, MemoryFlags  # twin: lazy

    return AgentMemoryService(
        store,
        owner_id_for(org, user),
        clock=_clock,
        flags=MemoryFlags.from_env(),
        write_mode=os.getenv("AGENT_MEMORY_WRITE_MODE", ""),
        project=project,
    )


Svc = Annotated[Any, Depends(get_memory_service)]  # an AgentMemoryService (twin)

# ── Schemas ───────────────────────────────────────────────────────────────────


class JudgementIn(BaseModel):
    model_config = ConfigDict(extra="forbid")
    containsSecret: bool | None = None
    redactedText: str | None = Field(default=None, max_length=_MAX_TEXT)
    looksLikeInstruction: bool | None = None


class CandidateIn(BaseModel):
    """Client-settable candidate fields only. Timestamps, usage, supersession and flags are server-owned."""

    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=_MAX_TEXT)
    durable: bool = False
    source: str = "user_asserted"
    confidence: str | None = None
    category: str | None = None
    key: str | None = Field(default=None, max_length=100)
    project: str | None = Field(default=None, max_length=200)
    origin: str | None = None
    evidence: str | None = Field(default=None, max_length=_MAX_TEXT)
    judgement: JudgementIn | None = None


class RecordRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    session_id: str = Field(default="default", min_length=1, max_length=200)
    candidates: list[CandidateIn] = Field(min_length=1, max_length=_MAX_CANDIDATES)
    writer: str = IN_TURN
    turn: str | None = Field(default=None, max_length=200)


def _validate_enum(value: str | None, allowed: list[str], name: str) -> None:  # twin
    if value is not None and value not in allowed:
        raise HTTPException(status_code=422, detail=f"invalid {name}: {value!r}")


def _to_candidate(c: CandidateIn) -> Any:  # twin: builds a harness.agent_memory Fact
    from harness.agent_memory._core_generated import FACT_CATEGORIES, FACT_CONFIDENCES, FACT_ORIGINS, FACT_SOURCES
    from harness.agent_memory.model import CandidateJudgement, Fact

    _validate_enum(c.source, FACT_SOURCES, "source")
    _validate_enum(c.confidence, FACT_CONFIDENCES, "confidence")
    _validate_enum(c.category, FACT_CATEGORIES, "category")
    _validate_enum(c.origin, FACT_ORIGINS, "origin")
    j = c.judgement
    return Fact(
        text=c.text,
        extracted_at="",
        source_turn="",
        durable=c.durable,
        source=c.source,
        confidence=c.confidence,
        category=c.category,
        key=c.key,
        project=c.project,
        origin=c.origin,
        evidence=c.evidence,
        judgement=None
        if j is None
        else CandidateJudgement(
            contains_secret=j.containsSecret,
            redacted_text=j.redactedText,
            looks_like_instruction=j.looksLikeInstruction,
        ),
    )


def _is_plain_user_assertion(c: CandidateIn) -> bool:
    return c.source == "user_asserted" and c.origin in (None, "user")


def _facts(items: list[Any]) -> list[dict[str, Any]]:
    return [f.to_dict() for f in items]


# ── Routes ────────────────────────────────────────────────────────────────────

SessionQ = Annotated[str, Query(min_length=1, max_length=200)]


@router.get("/facts")
async def list_facts(svc: Svc, session_id: SessionQ = "default") -> dict[str, Any]:
    loaded = await svc.load_facts(session_id, record=False)
    return {"facts": _facts(loaded.facts), "dropped_count": loaded.dropped_count}


@router.get("/render")
async def render_facts(svc: Svc, session_id: SessionQ = "default") -> dict[str, Any]:
    loaded = await svc.load_facts(session_id, record=False)
    return {
        "facts_block": loaded.facts_block,
        "dropped_count": loaded.dropped_count,
        "budget_chars": svc.budget_chars,
    }


@router.post("/facts")
async def record_facts(req: RecordRequest, svc: Svc) -> dict[str, Any]:
    from harness.agent_memory._core_generated import WRITERS  # twin: lazy

    if req.writer not in WRITERS:
        raise HTTPException(status_code=422, detail=f"invalid writer: {req.writer!r}")
    candidates = [_to_candidate(c) for c in req.candidates]  # validates enums first (422)
    if not svc.flags.write_gate:
        bad = [i for i, c in enumerate(req.candidates) if not _is_plain_user_assertion(c)]
        if bad:
            raise HTTPException(
                status_code=403,
                detail=(
                    "only user_asserted candidates with a user origin are accepted while the memory write gate "
                    f"(AUDIT_MEMORY_WRITE_GATE) is off; rejected candidate indexes: {bad}"
                ),
            )
    result = await svc.record_facts(req.session_id, candidates, writer=req.writer, turn=req.turn)
    return {
        "blocked": result.blocked,
        "outcomes": [{"route": o.route, "fact": o.fact.to_dict() if o.fact else None} for o in result.outcomes],
    }


@router.delete("/facts/{index}")
async def forget_fact(index: int, svc: Svc, session_id: SessionQ = "default") -> dict[str, Any]:
    fact = await svc.forget_fact(index, session_id)
    if fact is None:
        raise HTTPException(status_code=404, detail="No fact at that index")
    return {"forgotten": fact.to_dict()}


@router.get("/pending")
async def list_pending(svc: Svc) -> dict[str, Any]:
    return {"pending": _facts(await svc.list_pending())}


@router.post("/pending/{index}/confirm")
async def confirm_pending(index: int, svc: Svc) -> dict[str, Any]:
    fact = await svc.confirm_pending(index)
    if fact is None:
        raise HTTPException(status_code=404, detail="No pending fact at that index")
    return {"confirmed": fact.to_dict()}


@router.post("/pending/{index}/reject")
async def reject_pending(index: int, svc: Svc) -> dict[str, Any]:
    fact = await svc.reject_pending(index)
    if fact is None:
        raise HTTPException(status_code=404, detail="No pending fact at that index")
    return {"rejected": fact.to_dict()}


@router.get("/history")
async def audit_history(svc: Svc, limit: Annotated[int, Query(ge=1, le=500)] = 20) -> dict[str, Any]:
    entries = await svc.get_audit_log(limit)
    return {"audit_log_enabled": svc.flags.audit_log, "entries": [e.to_dict() for e in entries]}


@router.post("/history/{seq}/undo")
async def undo_audit(seq: int, svc: Svc) -> dict[str, Any]:
    result = await svc.undo_audit(seq)
    return {"ok": result.ok, "message": result.message}


@router.get("/export")
async def export_memory(svc: Svc) -> dict[str, Any]:
    return {
        "durable": _facts(await svc.list_durable()),
        "pending": _facts(await svc.list_pending()),
        "rejected": [r.to_dict() for r in await svc.list_rejected()],
        "retired": _facts(await svc.list_retired()),
        "audit": [e.to_dict() for e in await svc.get_audit_log(10_000)],
    }


@router.get("/status")
async def memory_status(svc: Svc) -> dict[str, Any]:
    return {
        "off": await svc.is_off(),
        "write_gate": svc.flags.write_gate,
        "audit_log": svc.flags.audit_log,
        "write_mode": svc.write_mode,
        "budget_chars": svc.budget_chars,
    }


@router.post("/off")
async def memory_off(svc: Svc) -> dict[str, Any]:
    await svc.set_off(True)
    return {"off": True}


@router.post("/on")
async def memory_on(svc: Svc) -> dict[str, Any]:
    await svc.set_off(False)
    return {"off": False}


# Say at startup which implementation will answer (and why, when it is the fallback).
memory_backend()
