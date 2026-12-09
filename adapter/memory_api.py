"""
Agent memory REST surface (``/memory/*``): the authenticating proxy to the TypeScript memory service.

The twelve routes (``GET /memory/facts``, ``/render``, ``POST /facts``, ``DELETE /facts/{index}``, ``GET /pending``,
``POST /pending/{index}/confirm|reject``, ``GET /history``, ``POST /history/{seq}/undo``, ``GET /export``,
``GET /status``, ``POST /off|/on``) are documented in ``docs/api.md`` ("Agent memory") and implemented by
``packages/memory-service``. This module does only what that service does not: authentication. Every known route
requires a bearer token and resolves the active org exactly as the sibling routers do (``OrgDep``); the memory owner id
is ``"<org_id>:<user_id>"``, so one user's facts never leak across users or across orgs (a user in two orgs has two
memories). The request (method, path, query string, body) is then forwarded to the service with the shared secret
``MEMORY_SERVICE_KEY`` in ``x-memory-service-key`` and the owner in ``x-memory-owner``; the caller's token is never
forwarded. Validation, storage and the response come from the service.

There is no Python implementation behind this: the Python memory twin (``harness.agent_memory``) was deleted on
2026-12-09 (deletion batch D-B of ``plans/buildaharness_app_design_plan.md``) in the same change that made this
proxy the only path. ``MEMORY_BACKEND`` is no longer read (``python`` or ``ts`` only produces a startup warning).

Configuration (see ``docs/deployment.md``, ``docs/env-vars.md``):

* ``MEMORY_SERVICE_KEY``: required. Without it every ``/memory/*`` request that reaches the forwarding step answers
  ``503`` ("memory service is not configured (MEMORY_SERVICE_KEY)"), and a startup log line at ERROR level says so.
  The rest of the API is unaffected: a deployment that does not use memory still starts.
* ``MEMORY_SERVICE_URL``: where the service listens; default ``http://127.0.0.1:8010``. ``docker compose`` sets it to
  ``http://memory-service:8010``.
* A service that is not running answers ``502`` ("memory service unavailable").

A request for a known route authenticates first; anything else (an unknown path or a wrong method) is forwarded without
an owner and the service answers 404/405 before authentication, as FastAPI does.
"""

from __future__ import annotations

import logging
import os
import re
from typing import Annotated, Any

import httpx
from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse

from auth import current_user
from db import User
from org_context import OrgDep

logger = logging.getLogger(__name__)

_DEFAULT_SERVICE_URL = "http://127.0.0.1:8010"
_PROXY_TIMEOUT_S = 30.0

router = APIRouter(prefix="/memory", tags=["memory"])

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


def owner_id_for(org: Any, user: User) -> str:
    return f"{org.id}:{user.id}"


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
    router.add_api_route(_path, _proxy_known, methods=_methods, include_in_schema=False)
router.add_api_route("", _proxy_other, methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False)
router.add_api_route(
    "/{rest:path}", _proxy_other, methods=["GET", "POST", "PUT", "PATCH", "DELETE"], include_in_schema=False
)


def check_memory_config() -> None:
    """Say at startup what a deployment is missing (called once, when the module loads)."""
    if not os.getenv("MEMORY_SERVICE_KEY", "").strip():
        logger.error(
            "MEMORY_SERVICE_KEY is not set: every /memory/* request will answer 503 until it is. "
            "Run ./scripts/setup-env.sh (it writes the key) and start the memory-service (docs/deployment.md)."
        )
    legacy = os.getenv("MEMORY_BACKEND", "").strip().lower()
    if legacy in ("python", "ts"):
        logger.warning(
            "MEMORY_BACKEND=%s is ignored: the Python memory implementation was deleted, /memory/* always goes to "
            "the TypeScript memory service (docs/deployment.md). Remove MEMORY_BACKEND from .env.",
            legacy,
        )


check_memory_config()
