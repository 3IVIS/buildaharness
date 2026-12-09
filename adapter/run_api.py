"""
Flow execution endpoint.

POST /run?runtime=crewai|langgraph  → compile + execute (async job), returns {job_id}
GET  /run/{job_id}                  → job status + result + node_events stream
POST /run/{job_id}/resume           → resume a paused LangGraph flow (HITL)

Fixes applied (inherited from prior passes):
  #2  — job_status and resume_flow verify the requesting user owns the job.
  #6  — rate limiting on POST /run via slowapi.
  #15 — jobs older than JOB_TTL_HOURS are evicted (now via a DB DELETE).
  #16 — asyncio.get_event_loop() replaced with asyncio.get_running_loop().
  #22 — _build_initial_state handles null/array/union types correctly.
  #23 — _is_interrupt uses langgraph.errors.GraphInterrupt isinstance check.
  #24 — POST /run default runtime changed to "langgraph".
  #25 — POST /run calls validate_spec() before exec().
  Prompt versioning — resolve_prompts() called after validate_spec().

Phase 3 — Postgres job store (migration 0004):
  - _jobs in-memory dict removed entirely.
  - All job reads/writes go through the Job ORM model via async SQLAlchemy.
  - WEB_CONCURRENCY guard removed — multiple workers are now safe.
  - Background tasks use a dedicated _bg_SessionLocal to get DB sessions
    outside the request/response lifecycle.
  - A paused LangGraph run is held in process memory (_lg_runtime_state); resume
    is refused when this process does not hold it.
  - _evict_stale_jobs() issues a DELETE WHERE status IN ('done','error')
    AND ended_at < cutoff instead of iterating an in-memory dict.
  - a2a_api.py imports the public helpers (_jobs_get, _jobs_create,
    _evict_stale_jobs) rather than the raw dict.
"""

import asyncio
import contextlib
import contextvars
import hmac
import json as _json
import os
import uuid
import weakref
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any, Literal, cast

import httpx as _httpx
from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request
from pydantic import BaseModel
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from auth import current_user
from capability_manifest import required_capabilities
from compiler import (
    compile_crewai,
    compile_langgraph,
    compile_maf,
    compile_mastra,
    harness_nodes_mode,
    harness_nodes_mode_for,
    prepare_service_mode,
    safe_id,
)
from db import DATABASE_URL, Flow, Job, User, get_session
from flow_modules import ModuleNotAllowedError, allowed_modules, require_listed_modules
from org_context import Org
from org_context import current_org as _current_org
from prompt_resolver import resolve_prompts
from rate_limit import limiter
from validate import validate_spec as _validate_spec

# ── Process concept registry (P-PC) ──────────────────────────────────────────
# Populated at import time from repo-root concepts/. Absent directory = no-op.
try:
    from harness.process_concept import ProcessConceptNotFoundError as _ProcessConceptNotFoundError
    from harness.process_registry import DEFAULT_REGISTRY as _concept_registry
except ImportError:
    _concept_registry = None  # type: ignore[assignment]
    _ProcessConceptNotFoundError = None  # type: ignore[assignment,misc]

try:
    from langgraph.errors import GraphInterrupt as _GraphInterrupt

    _HAS_LANGGRAPH = True
except ImportError:
    _GraphInterrupt = None  # type: ignore[assignment,misc]
    _HAS_LANGGRAPH = False

# ─── Langfuse + OTel setup ───────────────────────────────────────────────────
try:
    from langfuse import get_client as _lf_get_client
    from langfuse import observe as _lf_observe
    from opentelemetry import trace as _otel_trace

    _buildaharness_tracer = _otel_trace.get_tracer("buildaharness.nodes", "0.1.0")
    _LANGFUSE_ENABLED = bool(os.getenv("LANGFUSE_PUBLIC_KEY"))
except ImportError:
    _LANGFUSE_ENABLED = False

    def _lf_observe(func=None, **_kw):  # type: ignore[misc]
        return func if func is not None else (lambda f: f)

    def _lf_get_client():  # type: ignore[misc]
        return None

    class _FakeTracer:  # type: ignore[misc]
        class _FakeSpan:
            def __enter__(self):
                return self

            def __exit__(self, *_):
                pass

            def set_attribute(self, *_):
                pass

        def start_as_current_span(self, *_, **__):
            return self._FakeSpan()

    _buildaharness_tracer = _FakeTracer()  # type: ignore[assignment]


def _lf_update_trace_output(state: dict) -> None:
    if not _LANGFUSE_ENABLED:
        return
    try:
        lf = _lf_get_client()
        # Langfuse 4.x has the deprecated set_current_trace_io; 5.x removed it, so use the current span.
        set_trace_io = getattr(lf, "set_current_trace_io", None)
        if set_trace_io is not None:
            set_trace_io(output=state)
        else:
            lf.update_current_span(output=state)
    except Exception:
        pass


def _lf_trace_info() -> tuple[str | None, str | None]:
    if not _LANGFUSE_ENABLED:
        return None, None
    try:
        lf = _lf_get_client()
        trace_id = lf.get_current_trace_id()
        trace_url = lf.get_trace_url()
        # get_trace_url() uses the internal Docker hostname (http://langfuse:3000).
        # Rewrite it to LANGFUSE_PUBLIC_URL so the link works in the browser.
        public_url = os.getenv("LANGFUSE_PUBLIC_URL", "").rstrip("/")
        if trace_url and public_url:
            internal_url = os.getenv("LANGFUSE_BASE_URL", "http://langfuse:3000").rstrip("/")
            trace_url = trace_url.replace(internal_url, public_url)
        return trace_id, trace_url
    except Exception:
        return None, None


router = APIRouter(prefix="/run", tags=["run"])

JOB_TTL_HOURS = int(os.getenv("JOB_TTL_HOURS", "4"))

JobStatus = Literal["queued", "running", "paused", "done", "error"]


# ─── Pydantic models ──────────────────────────────────────────────────────────


class RunRequest(BaseModel):
    spec: dict
    inputs: dict = {}  # user-supplied initial state values; merged over schema defaults
    # Where the harness canvas nodes of a LangGraph, CrewAI or MAF flow run: "local" (the in-process harness package),
    # "service" (the node service) or "auto". Unset: HARNESS_NODES_MODE, else "auto" (service when NODE_SERVICE_URL and
    # NODE_SERVICE_SECRET are set, else local). The resolved mode is stored with a paused job, so a resume uses it.
    harness_nodes: str | None = None


def _service_run(job_id: str, harness_nodes: str | None, attempt: int = 0, spec: dict | None = None) -> str:
    """The harness mode of a run, and in service mode what the run needs before its code is compiled and run: the
    client module importable, the node service's address and secret (NODE_SERVICE_URL, NODE_SERVICE_SECRET, read from
    the environment by the client), and the id of the harness run: the job's id, so that the run can be found from the
    job.

    A LangGraph flow carries its run id in its checkpointed state, so a resume continues the same run. A Microsoft
    Agent Framework resume runs the flow again from the start, and in-process that builds a fresh harness state; the
    same here: `attempt` (the number of answers given so far) gives each re-run its own run, ``<job>.r<attempt>``, so
    that the nodes that already ran do not add their evidence a second time to the run of the attempt before."""
    # `auto` is decided per flow (a flow the node service cannot run stays local); the resolved mode is what is stored
    mode = harness_nodes_mode_for(spec, harness_nodes) if spec is not None else harness_nodes_mode(harness_nodes)
    if mode == "service":
        if not os.getenv("NODE_SERVICE_URL") or not os.getenv("NODE_SERVICE_SECRET"):
            raise RuntimeError(
                "harness_nodes 'service' needs NODE_SERVICE_URL and NODE_SERVICE_SECRET in the adapter's environment "
                "(docker compose up node-service). "
                "HARNESS_NODES_MODE=local runs the nodes in the adapter's own process."
            )
        prepare_service_mode()
        import buildaharness_harness_client as _client

        _client.use_run_id(job_id if attempt == 0 else f"{job_id}.r{attempt}")
        # the flow's Langfuse trace (this run is inside the adapter's observed run function): the service attaches its
        # belief-inference model call to it, through LiteLLM's request metadata
        trace_id, _ = _lf_trace_info()
        _client.use_trace(trace_id)
    return mode


class ResumeRequest(BaseModel):
    payload: dict = {}
    # Optional: pass original spec so resume can recompile after a restart.
    spec: dict = {}


class FnRefRequest(BaseModel):
    module: str
    function: str
    state: dict = {}


class MemoryWriteRequest(BaseModel):
    store_id: str
    key: str
    value: Any = None


class MemoryReadRequest(BaseModel):
    store_id: str
    key: str


# ─── Shared key-value store for memory_write/memory_read bridge ───────────────
# Redis-backed when REDIS_URL is set (key: buildaharness:store:{store_id}:{key},
# TTL 24 h), in-memory dict fallback otherwise.  Shared across LangGraph and
# Mastra paths so session state written by one runtime is readable by the other.

_BRIDGE_STORES: dict[str, dict] = {}
_BRIDGE_REDIS_CLIENT: Any = None


def _bridge_redis() -> Any:
    global _BRIDGE_REDIS_CLIENT
    if _BRIDGE_REDIS_CLIENT is None:
        redis_url = os.getenv("REDIS_URL", "")
        if redis_url:
            try:
                import redis as _rm

                _BRIDGE_REDIS_CLIENT = _rm.from_url(redis_url, decode_responses=True)
            except Exception:
                pass
    return _BRIDGE_REDIS_CLIENT


def _bridge_store_get(store_id: str, key: str) -> Any:
    r = _bridge_redis()
    if r is not None:
        try:
            v = r.get(f"buildaharness:store:{store_id}:{key}")
            return _json.loads(v) if v is not None else None
        except Exception:
            pass
    return _BRIDGE_STORES.get(store_id, {}).get(str(key))


def _bridge_store_set(store_id: str, key: str, value: Any) -> None:
    r = _bridge_redis()
    if r is not None:
        try:
            r.setex(
                f"buildaharness:store:{store_id}:{key}",
                86400,
                _json.dumps(value, default=str),
            )
            return
        except Exception:
            pass
    if store_id not in _BRIDGE_STORES:
        _BRIDGE_STORES[store_id] = {}
    _BRIDGE_STORES[store_id][str(key)] = value


class HitlState(BaseModel):
    node_id: str
    prompt: str
    resume_schema_fields: list[str] = []


class NodeEvent(BaseModel):
    node_id: str
    status: Literal["pending", "running", "paused", "done", "error"]
    ts: str
    ms: int | None = None
    tokens: int | None = None
    error_message: str | None = None  # present only when status="error"


class JobStatusResponse(BaseModel):
    job_id: str
    status: JobStatus
    runtime: str
    started_at: datetime
    ended_at: datetime | None = None
    result: str | None = None
    error: str | None = None
    node_events: list[dict] = []
    hitl_state: HitlState | None = None
    trace_id: str | None = None
    trace_url: str | None = None


# ─── Background-task DB session factory ──────────────────────────────────────
#
# Background tasks run outside the request/response lifecycle so they cannot
# use the request-scoped `get_session` dependency.  We create a dedicated
# engine + session factory here.
#
# In test mode (TESTING=true, SQLite) the same DATABASE_URL in-process engine
# is used, so background tasks and test-client requests share the same rows.

_bg_engine = create_async_engine(DATABASE_URL, echo=False)
_bg_SessionLocal = async_sessionmaker(_bg_engine, expire_on_commit=False)


def configure_bg_session(factory: async_sessionmaker) -> None:
    """Override the background-task session factory.

    Called by the test suite to point the background runners at the same
    per-test in-memory engine that the HTTP client fixture uses.  Must be
    called before any background tasks are dispatched.
    """
    global _bg_SessionLocal
    _bg_SessionLocal = factory


@asynccontextmanager
async def _job_session():
    """Async context manager for a DB session in a background task."""
    async with _bg_SessionLocal() as session:
        yield session


# ─── Public job-store helpers (used by a2a_api too) ───────────────────────────


def _now_iso() -> str:
    return datetime.now(UTC).isoformat()


async def _jobs_get(job_id: str, db: AsyncSession) -> Job | None:
    """Return a Job row by ID, or None."""
    result = await db.execute(select(Job).where(Job.id == job_id))
    return result.scalar_one_or_none()


async def _jobs_get_owned(job_id: str, user_id: str, db: AsyncSession) -> Job:
    """Return a Job row owned by user_id, or raise 404."""
    job = await _jobs_get(job_id, db)
    if not job or str(job.user_id) != user_id:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


async def _jobs_create(
    job_id: str,
    user_id: str,
    runtime: str,
    db: AsyncSession,
    *,
    org_id: str | None = None,
    extra: dict | None = None,
) -> Job:
    """Insert a new queued Job row and return it."""
    now = datetime.now(UTC)
    row = Job(
        id=job_id,
        user_id=uuid.UUID(user_id),
        org_id=uuid.UUID(org_id) if org_id else None,
        status="queued",
        runtime=runtime,
        started_at=now,
        node_events=[],
        **(extra or {}),
    )
    db.add(row)
    await db.commit()
    await db.refresh(row)
    return row


async def _evict_stale_jobs(db: AsyncSession) -> None:
    """Delete completed/errored jobs older than JOB_TTL_HOURS."""
    cutoff = datetime.now(UTC) - timedelta(hours=JOB_TTL_HOURS)
    await db.execute(
        delete(Job).where(
            Job.status.in_(["done", "error"]),
            Job.ended_at.isnot(None),
            Job.ended_at < cutoff,
        )
    )
    await db.commit()


# ─── Process-local compiled-graph store (HITL only) ──────────────────────────
#
# The compiled LangGraph graph object cannot be serialised to Postgres — it is
# a live Python object.  We keep it in a process-local dict for the duration of
# a paused HITL job so the resume path can reuse it without re-compiling.
#
# The paused run's checkpoint lives in that object too: the generated code only has
# an in-memory checkpointer.  If the process restarts between pause and resume, or
# the resume reaches another worker, there is nothing to continue from — compiling
# the flow again would give an empty checkpoint — so the resume is refused.
#
# Non-HITL jobs are evicted from this dict as soon as they reach done/error.

_lg_runtime_state: dict[str, dict[str, Any]] = {}

_LG_STATE_LOST = (
    "Cannot resume: the paused LangGraph run is held in the memory of the API process that started it, and this "
    "process does not have it (it restarted, or another worker ran it). Start the run again."
)


# ─── Internal node-event / job-update helpers ─────────────────────────────────

# A job's events are one JSON column, rewritten for each event: two writes at once would drop one of them.
_event_locks: "weakref.WeakValueDictionary[str, asyncio.Lock]" = weakref.WeakValueDictionary()


async def _written(futures: list) -> None:
    """Wait for the event writes that worker threads scheduled on this loop. A failed write does not fail the run."""
    while futures:
        with contextlib.suppress(Exception):
            await asyncio.wrap_future(futures.pop(0))


async def _emit(
    job_id: str,
    node_id: str,
    status: str,
    db: AsyncSession,
    ms: int | None = None,
    tokens: int | None = None,
    error_message: str | None = None,
) -> None:
    """Append a node event to the job row.

    error_message is set when status='error' to carry the exception text so
    the canvas can display it inline on the failing node without a separate
    API call.
    """
    lock = _event_locks.get(job_id)
    if lock is None:
        lock = _event_locks[job_id] = asyncio.Lock()
    async with lock:  # waiters are served in the order they arrived
        job = await _jobs_get(job_id, db)
        if job is None:
            return
        await db.refresh(job, ["node_events"])  # this session may hold an older copy
        events: list = list(job.node_events or [])
        event: dict = {"node_id": node_id, "status": status, "ts": _now_iso(), "ms": ms, "tokens": tokens}
        if error_message is not None:
            event["error_message"] = error_message[:2000]  # guard against huge tracebacks
        events.append(event)
        job.node_events = events
        await db.commit()


async def _last_running_node(job_id: str, db: AsyncSession) -> str | None:
    job = await _jobs_get(job_id, db)
    if not job:
        return None
    for ev in reversed(job.node_events or []):
        if ev["status"] == "running":
            return ev["node_id"]
    return None


async def _mark_stale_nodes_done(job_id: str, trackable: list[str], db: AsyncSession) -> None:
    job = await _jobs_get(job_id, db)
    if not job:
        return
    # Use latest status per node — a node whose last event is "running" after a prior "done"
    # (race condition in the async emit callbacks) still needs to be corrected to "done".
    latest_status: dict[str, str] = {}
    for e in job.node_events or []:
        latest_status[e["node_id"]] = e["status"]
    for nid in trackable:
        if latest_status.get(nid) not in ("done", "paused", "error"):
            await _emit(job_id, nid, "done", db)


async def _mark_error_nodes(
    job_id: str,
    db: AsyncSession,
    error_message: str | None = None,
) -> None:
    """Mark all pending/running nodes as error.

    error_message is attached to the node that was 'running' at the time
    of failure (i.e. the probable cause node).  Pending nodes that never
    ran get no message — they failed because their predecessor failed.
    """
    job = await _jobs_get(job_id, db)
    if not job:
        return
    latest: dict[str, str] = {}
    for ev in job.node_events or []:
        latest[ev["node_id"]] = ev["status"]
    for nid, st in latest.items():
        if st in ("pending", "running"):
            # Only attach the error message to the node that was actively
            # running — that's the node that most likely caused the failure.
            msg = error_message if st == "running" else None
            await _emit(job_id, nid, "error", db, error_message=msg)


async def _job_update(job_id: str, db: AsyncSession, **fields: Any) -> None:
    """Set scalar fields on the Job row and commit."""
    job = await _jobs_get(job_id, db)
    if job is None:
        return
    for k, v in fields.items():
        setattr(job, k, v)
    await db.commit()


# ─── LangGraph streaming helper ───────────────────────────────────────────────


def _lg_fail_keys(spec: dict) -> dict[str, str]:
    """node id → the state field in which the node records that every attempt failed.

    A node with a fail_branch does not raise: the generated code (packages/compiler/src/langgraph.ts, failRoutes)
    puts the error in this field and the graph goes on to the branch's target.
    """
    return {
        n["id"]: f"_fail_{safe_id(n['id'])}"
        for n in spec.get("nodes", [])
        if n.get("type") in ("llm_call", "tool_invoke") and (n.get("fail_branch") or {}).get("target")
    }


def _stream_graph(
    job_id: str,
    compiled_graph: Any,
    inputs: Any,
    config: dict,
    trackable: list[str],
    emit_cb: Any,
    fail_keys: dict[str, str] | None = None,
) -> dict:
    """Stream a LangGraph graph synchronously (runs in an executor thread).

    Uses stream_mode=["updates","debug"] to get real per-node timing via debug
    "task"/"task_result" events — including harness canvas nodes that return {}.
    Falls back gracefully when debug mode is unavailable (non-tuple output).

    emit_cb(node_id, status, ms, tokens, error_message=None) schedules async
    DB writes on the main event loop so executor threads can emit events without
    their own loop.
    """
    final_state: dict = {}
    node_start_times: dict[str, datetime] = {}
    done_nodes: set[str] = set()
    trackable_set: set[str] = set(trackable)

    # _current_node tracks the active node so exception handlers can emit a
    # precise "error" event rather than marking every pending node.
    _current_node: str | None = None

    # In LangGraph >=1.x, interrupt() ends the stream cleanly with an
    # __interrupt__ chunk.  Capture it and re-raise after the loop.
    _pending_interrupt: Any = None

    try:
        for chunk in compiled_graph.stream(inputs, stream_mode=["updates", "debug"], config=config):
            # Combined stream_mode yields (mode, data) tuples in LangGraph 0.2+.
            # Older versions yield plain dicts — treat those as "updates".
            if isinstance(chunk, tuple):
                mode, data = chunk
            else:
                mode, data = "updates", chunk

            # ── debug events: real node start / end timing ─────────────────
            if mode == "debug":
                evt_type = (data or {}).get("type", "")
                payload = (data or {}).get("payload", {}) or {}
                node_name = payload.get("name", "")

                if not node_name or node_name.startswith("__") or node_name not in trackable_set:
                    continue

                if evt_type == "task":
                    # Node about to start — record wall-clock start time.
                    node_start_times[node_name] = datetime.now(UTC)
                    done_nodes.discard(node_name)  # a loop runs a node again
                    emit_cb(node_name, "running", None, None)
                    _current_node = node_name

                elif evt_type == "task_result":
                    # Node just finished (fires even for nodes that return {}).
                    if node_name not in done_nodes:
                        t0 = node_start_times.get(node_name, datetime.now(UTC))
                        ms = int((datetime.now(UTC) - t0).total_seconds() * 1000)
                        written = payload.get("result") or {}
                        # a node that raised has a result too, with the error in it (LangGraph 1.2.24)
                        failure = payload.get("error") or dict(written).get((fail_keys or {}).get(node_name, ""))
                        if failure is None:
                            emit_cb(node_name, "done", ms, None)
                        else:
                            emit_cb(node_name, "error", ms, None, str(failure))
                        done_nodes.add(node_name)
                        if _current_node == node_name:
                            _current_node = None

            # ── updates: accumulate final state ────────────────────────────
            elif mode == "updates":
                for node_id, state_update in (data or {}).items():
                    if node_id == "__interrupt__":
                        _pending_interrupt = state_update
                        continue
                    if node_id.startswith("__"):
                        continue

                    _current_node = node_id

                    # Check for LangGraph node-level error payloads.
                    if isinstance(state_update, dict) and "__error__" in state_update:
                        node_err = state_update["__error__"]
                        err_msg = str(node_err) if not isinstance(node_err, str) else node_err
                        t0 = node_start_times.get(node_id, datetime.now(UTC))
                        ms = int((datetime.now(UTC) - t0).total_seconds() * 1000)
                        emit_cb(node_id, "error", ms, None, err_msg)
                        done_nodes.add(node_id)
                        raise RuntimeError(f"Node '{node_id}' failed: {err_msg}")

                    try:
                        with _buildaharness_tracer.start_as_current_span(
                            f"node.{node_id}",
                            attributes={"node.id": node_id, "flow.job_id": job_id},
                        ) as span:
                            span.set_attribute(
                                "node.output_keys",
                                str(list(state_update.keys()))[:200] if isinstance(state_update, dict) else "",
                            )
                    except Exception:
                        pass

                    if isinstance(state_update, dict):
                        final_state.update(state_update)

                    _current_node = None

    except Exception:
        if _current_node is not None and _current_node not in done_nodes:
            import sys

            exc_info = sys.exc_info()
            err_msg = str(exc_info[1]) if exc_info[1] else "Unknown error"
            emit_cb(_current_node, "error", None, None, err_msg)
        raise

    if _pending_interrupt is not None and _GraphInterrupt is not None:
        raise _GraphInterrupt(_pending_interrupt)

    return final_state


class _EmitCallback:
    """A thread-safe synchronous emit callback for _stream_graph.

    Signature: cb(node_id, status, ms, tokens, error_message=None)
    error_message is forwarded to _emit so it lands in the node_events row
    and the canvas can display it inline.

    Await written() once the stream has ended, before reading or finishing the job.
    """

    def __init__(self, job_id: str, loop: asyncio.AbstractEventLoop, db_factory: Any) -> None:
        self._job_id, self._loop, self._db_factory = job_id, loop, db_factory
        self._pending: list = []

    def __call__(
        self,
        node_id: str,
        status: str,
        ms: int | None,
        tokens: int | None,
        error_message: str | None = None,
    ) -> None:
        async def _do():
            async with self._db_factory() as db:
                await _emit(self._job_id, node_id, status, db, ms, tokens, error_message)

        self._pending.append(asyncio.run_coroutine_threadsafe(_do(), self._loop))

    async def written(self) -> None:
        await _written(self._pending)


# ─── CrewAI runner ────────────────────────────────────────────────────────────


def _subgraph_refs(spec: dict) -> list[str]:
    return [n["flow_ref"] for n in spec.get("nodes", []) if n.get("type") == "subgraph" and n.get("flow_ref")]


async def _subflow(job_id: str, flow_ref: str, org_id: str | None, db: AsyncSession) -> Flow | None:
    """The saved flow a subgraph names, by the rule of the flows API: only the job owner's flows, within the
    organisation of the request."""
    job = await _jobs_get(job_id, db)
    flow = await db.get(Flow, flow_ref)
    if not (flow and flow.current_spec and job and str(flow.user_id) == str(job.user_id)):
        return None
    if org_id and flow.org_id and str(flow.org_id) != org_id:
        return None
    return flow


async def _crewai_subflows(
    job_id: str, spec: dict, org_id: str | None, harness_nodes: str | None = None
) -> dict[str, str]:
    """The CrewAI export of every flow that spec's subgraphs name, and theirs, from the saved flows of the job's owner.

    Each is checked like the flow of the run: a module that is not listed fails the run. A flow that is not found is
    left out, and the run fails where it reaches that subgraph.
    """
    exports: dict[str, str] = {}
    pending = _subgraph_refs(spec)
    if not pending:
        return exports
    async with _job_session() as db:
        while pending:
            ref = pending.pop()
            if ref in exports:
                continue
            flow = await _subflow(job_id, ref, org_id, db)
            if flow is None:
                continue
            child = flow.current_spec
            _validate_spec(child)
            require_listed_modules(child)
            exports[ref], _ = await asyncio.to_thread(compile_crewai, child, harness_nodes)
            pending.extend(_subgraph_refs(child))
    return exports


@_lf_observe(name="crewai-flow-run", as_type="chain")
async def _run_crewai(
    job_id: str, spec: dict, org_id: str | None = None, inputs: dict | None = None, harness_nodes: str | None = None
) -> None:
    async with _job_session() as db:
        await _job_update(job_id, db, status="running", started_at=datetime.now(UTC))
        trace_id, trace_url = _lf_trace_info()
        if trace_id:
            await _job_update(job_id, db, trace_id=trace_id, trace_url=trace_url)

    writes: list = []  # node events scheduled by task callbacks
    try:
        require_listed_modules(spec)
        mode = _service_run(job_id, harness_nodes, spec=spec)
        code, warnings = await asyncio.to_thread(compile_crewai, spec, mode)
        namespace: dict = {"_inputs": inputs or {}, "_subflows": await _crewai_subflows(job_id, spec, org_id, mode)}
        exec(compile(code, "<crewai_generated>", "exec"), namespace)

        crew = namespace.get("crew")
        if crew is None:
            raise RuntimeError("Generated code did not produce a 'crew' variable")

        obj_id_to_node: dict[int, str] = {}
        for node in spec.get("nodes", []):
            nid = node["id"]
            var = f"task_{safe_id(nid)}"
            if var in namespace:
                obj_id_to_node[id(namespace[var])] = nid

        task_sequence: list[str] = [obj_id_to_node[id(t)] for t in crew.tasks if id(t) in obj_id_to_node]

        async with _job_session() as db:
            for i, nid in enumerate(task_sequence):
                await _emit(job_id, nid, "running" if i == 0 else "pending", db)

        task_start: dict[str, datetime] = {}
        if task_sequence:
            task_start[task_sequence[0]] = datetime.now(UTC)

        loop = asyncio.get_running_loop()

        # With a condition in the flow, CrewAI still goes through every task: the generated code answers for those on
        # branches not taken, and _runs() says which they are, as far as the conditions have been decided.
        runs, step_class = namespace.get("_runs"), namespace.get("_StateTask")

        def skipped(task: Any) -> bool:
            return bool(runs and step_class and isinstance(task, step_class) and not runs(task.node_id))

        tasks = [t for t in crew.tasks if id(t) in obj_id_to_node]

        for i, task in enumerate(tasks):
            nid = obj_id_to_node[id(task)]

            def make_cb(node_id: str, later: list, _loop: asyncio.AbstractEventLoop = loop):
                def cb(task_output):
                    next_node_id = next((obj_id_to_node[id(t)] for t in later if not skipped(t)), None)
                    elapsed: int | None = None
                    if node_id in task_start:
                        elapsed = int((datetime.now(UTC) - task_start[node_id]).total_seconds() * 1000)
                    tokens: int | None = None
                    try:
                        usage = getattr(task_output, "token_usage", None)
                        if usage:
                            tokens = (
                                int(
                                    getattr(usage, "total_tokens", None)
                                    or getattr(usage, "prompt_tokens", 0) + getattr(usage, "completion_tokens", 0)
                                    or 0
                                )
                                or None
                            )
                    except Exception:
                        pass

                    async def _do():
                        async with _job_session() as _db:
                            await _emit(job_id, node_id, "done", _db, elapsed, tokens)
                            if next_node_id:
                                task_start[next_node_id] = datetime.now(UTC)
                                await _emit(job_id, next_node_id, "running", _db)

                    # CrewAI 1.14+ runs kickoff() via asyncio.to_thread(), so callbacks
                    # fire from a worker thread with no running event loop.
                    # run_coroutine_threadsafe is thread-safe; create_task is not.
                    writes.append(asyncio.run_coroutine_threadsafe(_do(), _loop))

                return cb

            task.callback = make_cb(nid, tasks[i + 1 :])

        # Hybrid mode: pre-crew fn_ref transforms have already run during exec()
        # and enriched _flow_state.  Use it as kickoff inputs so CrewAI task
        # descriptions see the resolved state values.
        _flow_state: dict = namespace.get("_flow_state") or {}
        _kickoff_inputs = dict(_flow_state) if _flow_state else (inputs if inputs else None)

        # Use kickoff_async() directly — avoids Flow.kickoff()'s internal asyncio.run()
        # which hangs when called from within a run_in_executor thread in Python 3.12.
        result = await (crew.kickoff_async(inputs=_kickoff_inputs) if _kickoff_inputs else crew.kickoff_async())

        # Hybrid mode: call _post_crew() to execute post-agent fn_ref transforms.
        _post_crew = namespace.get("_post_crew")
        if callable(_post_crew):
            await loop.run_in_executor(None, lambda: _post_crew(str(result)))
            # Refresh _flow_state reference after post_crew updated the module global
            _flow_state = namespace.get("_flow_state") or _flow_state

        await _written(writes)
        not_taken = {obj_id_to_node[id(t)] for t in tasks if skipped(t)}
        async with _job_session() as db:
            job = await _jobs_get(job_id, db)
            if job:
                latest = {e["node_id"]: e["status"] for e in (job.node_events or [])}
                for nid in task_sequence:
                    # a step that did not run stays "pending"
                    status = "pending" if nid in not_taken else "done"
                    if latest.get(nid) != status:
                        await _emit(job_id, nid, status, db)

        # Prefer _flow_state JSON (hybrid mode — contains response_draft + full state)
        # over the crew's plain-text last-task output.
        _flow_state_final = namespace.get("_flow_state")
        if _flow_state_final and isinstance(_flow_state_final, dict) and _flow_state_final.get("response_draft"):
            import json as _json_local

            output = _json_local.dumps(_flow_state_final, default=str)
        else:
            output = str(result)
        if warnings:
            output = f"[warnings]\n{chr(10).join(warnings)}\n\n{output}"

        async with _job_session() as db:
            await _job_update(job_id, db, status="done", result=output, ended_at=datetime.now(UTC))

    except Exception as exc:
        await _written(writes)
        async with _job_session() as db:
            await _mark_error_nodes(job_id, db, error_message=str(exc))
            await _job_update(job_id, db, status="error", error=str(exc), ended_at=datetime.now(UTC))


# ─── MS Agent Framework runner ───────────────────────────────────────────────
#
# MAF execution is in-process (like LangGraph) rather than sidecar-based.
# The generated Python code is exec()'d and _run_flow_async is called directly
# in the event loop, with per-node callbacks that emit node events.
#
# HITL: hitl_breakpoint nodes raise _HitlPause which we catch here.
#       Resume re-runs the whole flow from the original inputs, handing it every answer given so far, per pause node
#       (there is no checkpoint, so the steps before a pause run again).


@_lf_observe(name="maf-flow-run", as_type="chain")
async def _run_maf(
    job_id: str, spec: dict, org_id: str | None = None, inputs: dict | None = None, harness_nodes: str | None = None
) -> None:
    async with _job_session() as db:
        await _job_update(job_id, db, status="running", started_at=datetime.now(UTC))
        trace_id, trace_url = _lf_trace_info()
        if trace_id:
            await _job_update(job_id, db, trace_id=trace_id, trace_url=trace_url)

    try:
        require_listed_modules(spec)
        mode = _service_run(job_id, harness_nodes, spec=spec)
        code, warnings = await asyncio.to_thread(compile_maf, spec, mode)
        namespace: dict = {}
        exec(compile(code, "<maf_generated>", "exec"), namespace)

        run_flow_async = namespace.get("_run_flow_async")
        if run_flow_async is None:
            raise RuntimeError("Generated MAF code did not produce a '_run_flow_async' function")

        skip = {"input", "output", "annotation"}
        trackable = [n["id"] for n in spec.get("nodes", []) if n.get("type") not in skip]

        async with _job_session() as db:
            for nid in trackable:
                await _emit(job_id, nid, "pending", db)

        node_start_times: dict[str, datetime] = {}

        async def on_node_start(node_id: str) -> None:
            node_start_times[node_id] = datetime.now(UTC)
            async with _job_session() as db:
                await _emit(job_id, node_id, "running", db)

        async def on_node_done(node_id: str, elapsed_ms: int, tokens: int | None) -> None:
            async with _job_session() as db:
                await _emit(job_id, node_id, "done", db, elapsed_ms, tokens)

        # a node that took its fail_branch: the flow goes on
        async def on_node_error(node_id: str, error: str) -> None:
            async with _job_session() as db:
                await _emit(job_id, node_id, "error", db, error_message=error)

        initial_state = _build_initial_state(spec, inputs)

        try:
            final_state = await run_flow_async(
                initial_state,
                on_node_start=on_node_start,
                on_node_done=on_node_done,
                on_node_error=on_node_error,
            )
        except Exception as exc:
            # Check for _HitlPause raised by hitl_breakpoint nodes
            pause_cls = namespace.get("_HitlPause")
            if pause_cls and isinstance(exc, pause_cls):
                # Kept before the job shows as paused, so a resume cannot arrive ahead of it.
                _maf_runtime_state[job_id] = {"namespace": namespace, "spec": spec}
                await _pause_maf(job_id, exc, inputs or {}, {}, mode)
                return
            raise

        # Mark any nodes that didn't emit done (e.g. condition branches not taken)
        async with _job_session() as db:
            await _mark_stale_nodes_done(job_id, trackable, db)

        import json as _json_mod

        _lf_update_trace_output(final_state)
        output = _json_mod.dumps(final_state, default=str, indent=2)
        if warnings:
            output = f"[warnings]\n{chr(10).join(warnings)}\n\n{output}"

        async with _job_session() as db:
            await _job_update(job_id, db, status="done", result=output, ended_at=datetime.now(UTC))

        _maf_runtime_state.pop(job_id, None)

    except Exception as exc:
        async with _job_session() as db:
            await _mark_error_nodes(job_id, db, error_message=str(exc))
            await _job_update(job_id, db, status="error", error=str(exc), ended_at=datetime.now(UTC))
        _maf_runtime_state.pop(job_id, None)


# In-memory map of paused MAF jobs: job_id → {namespace, spec}
# Used to re-inject resume payload on HITL resume.
_maf_runtime_state: dict[str, dict] = {}


async def _pause_maf(
    job_id: str, pause: Any, inputs: dict, answers: dict[str, list], harness_nodes: str | None = None
) -> None:
    """Mark a MAF job paused.

    A resume runs the flow again from the start, so the run's inputs and the answers given at earlier pauses are
    stored with the pause. They sit under "_resume", which the status response (HitlState) leaves out.
    `answers` is node id → the answers to that node's pauses so far, in order.
    """
    async with _job_session() as db:
        await _emit(job_id, pause.node_id, "paused", db)
        await _job_update(
            job_id,
            db,
            status="paused",
            hitl_state={
                "node_id": pause.node_id,
                "prompt": pause.prompt,
                "resume_schema_fields": pause.fields,
                "_resume": {"inputs": inputs, "pause_answers": answers, "harness_nodes": harness_nodes},
            },
            ended_at=None,
        )


def _maf_resume_refusal(job_id: str, hitl_state: dict, spec: dict) -> str | None:
    """Why this paused MAF job cannot be resumed with what the request carries, or None."""
    if "_resume" not in hitl_state:
        return "Cannot resume: the inputs of this run were not stored when it paused. Start the run again."
    if job_id in _maf_runtime_state:
        return None
    if not spec:
        return (
            "Cannot resume: this API process does not hold the paused flow (it restarted, or another worker ran it). "
            "Send the flow of the run in the 'spec' field of the resume request."
        )
    if hitl_state.get("node_id") not in {n.get("id") for n in spec.get("nodes", [])}:
        return f"Cannot resume: the flow in 'spec' has no node '{hitl_state.get('node_id')}', where the run paused."
    return None


@_lf_observe(name="maf-flow-resume", as_type="chain")
async def _resume_maf(job_id: str, resume_payload: dict, spec: dict, org_id: str | None = None) -> None:
    """Resume a paused MAF job by re-running the flow with the original inputs and every HITL answer so far."""
    async with _job_session() as db:
        paused_job = await _jobs_get(job_id, db)
        hitl_state_snap = (paused_job.hitl_state or {}) if paused_job else {}
        await _job_update(job_id, db, status="running", ended_at=None)

    try:
        stored = hitl_state_snap.get("_resume") or {}
        inputs: dict = stored.get("inputs") or {}
        # The mode the run started in (stored resolved), so that a flow compiled again compiles the same; an older
        # job's None means the environment's default
        attempts = sum(len(v) for v in (stored.get("pause_answers") or {}).values()) + 1
        mode = _service_run(job_id, stored.get("harness_nodes"), attempts)

        # The flow the run was started with, when this process still holds it; the caller's copy otherwise.
        rt_state = _maf_runtime_state.get(job_id)
        if rt_state:
            namespace = rt_state["namespace"]
            run_spec = rt_state["spec"]
        else:
            run_spec = spec
            require_listed_modules(run_spec or {})
            code, _ = await asyncio.to_thread(compile_maf, run_spec, mode)
            namespace = {}
            exec(compile(code, "<maf_generated_resume>", "exec"), namespace)
        run_flow_async = namespace.get("_run_flow_async")

        # The payload answers the pause the job is at: the next answer of that node.
        node_id = hitl_state_snap.get("node_id", "")
        answers: dict[str, list] = dict(stored.get("pause_answers") or {})
        answers[node_id] = [*answers.get(node_id, []), resume_payload]

        if run_flow_async is None:
            raise RuntimeError("Could not find _run_flow_async for MAF resume")

        skip = {"input", "output", "annotation"}
        trackable = [n["id"] for n in run_spec.get("nodes", []) if n.get("type") not in skip]

        async def on_node_start(node_id: str) -> None:
            async with _job_session() as db:
                await _emit(job_id, node_id, "running", db)

        async def on_node_done(node_id: str, elapsed_ms: int, tokens: int | None) -> None:
            async with _job_session() as db:
                await _emit(job_id, node_id, "done", db, elapsed_ms, tokens)

        async def on_node_error(node_id: str, error: str) -> None:
            async with _job_session() as db:
                await _emit(job_id, node_id, "error", db, error_message=error)

        initial_state = _build_initial_state(run_spec, inputs)

        try:
            final_state = await run_flow_async(
                initial_state,
                on_node_start=on_node_start,
                on_node_done=on_node_done,
                on_node_error=on_node_error,
                _hitl_resume=answers,
            )
        except Exception as exc:
            pause_cls = namespace.get("_HitlPause")
            if pause_cls and isinstance(exc, pause_cls):
                # Chained HITL — pause again
                _maf_runtime_state[job_id] = {"namespace": namespace, "spec": run_spec}
                await _pause_maf(job_id, exc, inputs, answers, mode)
                return
            raise

        async with _job_session() as db:
            await _mark_stale_nodes_done(job_id, trackable, db)

        import json as _json_mod

        _lf_update_trace_output(final_state)
        output = _json_mod.dumps(final_state, default=str, indent=2)

        async with _job_session() as db:
            await _job_update(job_id, db, status="done", result=output, ended_at=datetime.now(UTC))

        _maf_runtime_state.pop(job_id, None)

    except Exception as exc:
        async with _job_session() as db:
            await _mark_error_nodes(job_id, db, error_message=str(exc))
            await _job_update(job_id, db, status="error", error=str(exc), ended_at=datetime.now(UTC))
        _maf_runtime_state.pop(job_id, None)


# ─── Mastra runner client ─────────────────────────────────────────────────────
#
# The Mastra runner is a separate Node.js sidecar (mastra-runner/).  We forward
# the compiled TypeScript there via HTTP, then poll for the result.
#
# MASTRA_RUNNER_URL — base URL of the sidecar (default: http://mastra-runner:8001)
# MASTRA_RUNNER_API_KEY — shared bearer token (empty = no auth, dev only)
# MASTRA_POLL_INTERVAL_S — how often to poll sidecar for status (default 0.8s)
# MASTRA_RUNNER_TIMEOUT_S — maximum wall-clock seconds before a job is failed
#
# If the runner is unreachable we raise RuntimeError so the job lands in "error"
# rather than silently staying "queued" forever.

MASTRA_RUNNER_URL = os.getenv("MASTRA_RUNNER_URL", "http://mastra-runner:8001")
MASTRA_RUNNER_API_KEY = os.getenv("MASTRA_RUNNER_API_KEY", "")
MASTRA_POLL_INTERVAL = float(os.getenv("MASTRA_POLL_INTERVAL_S", "0.8"))
MASTRA_RUNNER_TIMEOUT = float(os.getenv("MASTRA_RUNNER_TIMEOUT_S", str(60 * 60)))


def _mastra_headers() -> dict[str, str]:
    h: dict[str, str] = {"Content-Type": "application/json"}
    if MASTRA_RUNNER_API_KEY:
        h["Authorization"] = f"Bearer {MASTRA_RUNNER_API_KEY}"
    return h


@_lf_observe(name="mastra-flow-run", as_type="chain")
async def _run_mastra(job_id: str, spec: dict, org_id: str | None = None, inputs: dict | None = None) -> None:
    """Execute a Mastra workflow via the Node.js runner sidecar.

    Steps:
      1. Compile the spec to TypeScript via compile_mastra().
      2. POST the code to the sidecar's /execute endpoint.
      3. Poll the sidecar's /jobs/:job_id endpoint, writing node events
         into the Postgres job row as they arrive.
      4. When the sidecar reports done/error, finalise the Postgres row.
    """
    async with _job_session() as db:
        await _job_update(job_id, db, status="running", started_at=datetime.now(UTC))
        trace_id, trace_url = _lf_trace_info()
        if trace_id:
            await _job_update(job_id, db, trace_id=trace_id, trace_url=trace_url)

    try:
        # ── 1. Codegen ────────────────────────────────────────────────────────
        code, warnings = await asyncio.to_thread(compile_mastra, spec)

        # ── 2. Submit to sidecar ──────────────────────────────────────────────
        payload = {
            "job_id": job_id,
            "code": code,
            "trigger_data": inputs or {},  # user-supplied inputs flow to the workflow
        }
        async with _httpx.AsyncClient(timeout=30) as client:
            resp = await client.post(
                f"{MASTRA_RUNNER_URL}/execute",
                json=payload,
                headers=_mastra_headers(),
            )

        if resp.status_code == 409:
            # Duplicate submission — treat as already running (idempotent).
            pass
        elif resp.status_code != 202:
            raise RuntimeError(f"Mastra runner rejected job: HTTP {resp.status_code} — {resp.text[:300]}")

        # ── 3. Emit initial node events (pending) ─────────────────────────────
        skip = {"input", "output", "annotation"}
        trackable = [n["id"] for n in spec.get("nodes", []) if n.get("type") not in skip]
        async with _job_session() as db:
            for nid in trackable:
                await _emit(job_id, nid, "pending", db)

        # ── 4. Poll sidecar until terminal ────────────────────────────────────
        sent_events: int = 0
        poll_deadline = asyncio.get_running_loop().time() + MASTRA_RUNNER_TIMEOUT
        while True:
            await asyncio.sleep(MASTRA_POLL_INTERVAL)

            if asyncio.get_running_loop().time() > poll_deadline:
                raise RuntimeError(
                    f"Mastra job exceeded the runner timeout "
                    f"({MASTRA_RUNNER_TIMEOUT:.0f}s) without completing. "
                    "Check the sidecar logs."
                )

            async with _httpx.AsyncClient(timeout=10) as client:
                poll = await client.get(
                    f"{MASTRA_RUNNER_URL}/jobs/{job_id}",
                    headers=_mastra_headers(),
                )

            if poll.status_code == 404:
                raise RuntimeError("Mastra runner lost the job (404) — runner may have restarted")

            if poll.status_code != 200:
                raise RuntimeError(f"Mastra runner poll error: HTTP {poll.status_code}")

            data = poll.json()
            runner_events: list[dict] = data.get("node_events", [])

            # Sync new events to the Postgres job row.
            new_events = runner_events[sent_events:]
            if new_events:
                async with _job_session() as db:
                    for ev in new_events:
                        await _emit(
                            job_id,
                            ev["node_id"],
                            ev["status"],
                            db,
                            ev.get("ms"),
                            ev.get("tokens"),
                        )
                sent_events += len(new_events)

            runner_status = data.get("status", "running")

            if runner_status == "done":
                result = data.get("result", "")
                if warnings:
                    result = f"[warnings]\n{chr(10).join(warnings)}\n\n{result}"
                async with _job_session() as db:
                    await _job_update(job_id, db, status="done", result=result, ended_at=datetime.now(UTC))
                return result

            if runner_status == "suspended":
                hitl = data.get("hitl_state", {}) or {}
                node_id = hitl.get("node_id", "unknown")
                async with _job_session() as db:
                    await _emit(job_id, node_id, "paused", db)
                    await _job_update(job_id, db, status="paused", hitl_state=hitl, ended_at=datetime.now(UTC))
                return

            if runner_status == "error":
                error = data.get("error", "Unknown Mastra runner error")
                async with _job_session() as db:
                    await _mark_error_nodes(job_id, db, error_message=error)
                    await _job_update(job_id, db, status="error", error=error, ended_at=datetime.now(UTC))
                return

    except Exception as exc:
        async with _job_session() as db:
            await _mark_error_nodes(job_id, db, error_message=str(exc))
            await _job_update(job_id, db, status="error", error=str(exc), ended_at=datetime.now(UTC))


# ─── LangGraph helpers ────────────────────────────────────────────────────────


def _build_initial_state(spec: dict, inputs: dict | None = None) -> dict:
    """Build the initial state dict for a flow run.

    Seeds every field listed in ``state_schema.required`` with its schema
    default (or a sensible type-zero), then overlays the caller-supplied
    *inputs* so that any value the user actually provided wins.
    """
    schema = spec.get("state_schema") or {}
    props = schema.get("properties") or {}
    required = schema.get("required") or []

    _type_defaults: dict[str, Any] = {
        "string": "",
        "number": 0.0,
        "integer": 0,
        "boolean": False,
        "array": [],
        "object": {},
        "null": None,
    }

    result: dict[str, Any] = {}
    for field in required:
        field_schema = props.get(field) or {}
        field_type = field_schema.get("type", "string")

        if isinstance(field_type, list):
            non_null = [t for t in field_type if t != "null"]
            field_type = non_null[0] if non_null else "null"

        if "default" in field_schema:
            result[field] = field_schema["default"]
        else:
            result[field] = _type_defaults.get(field_type, None)

    # User-supplied inputs take priority over schema defaults.
    if inputs:
        result.update(inputs)

    return result


def _extract_interrupt_info(exc: Exception) -> dict:
    if hasattr(exc, "interrupts") and exc.interrupts:
        first = exc.interrupts[0]
        return first.value if hasattr(first, "value") else {}
    if exc.args:
        candidates = exc.args[0]
        if isinstance(candidates, (list, tuple)) and candidates:
            first = candidates[0]
            return first.value if hasattr(first, "value") else {}
    return {}


def _is_interrupt(exc: Exception) -> bool:
    if _HAS_LANGGRAPH and _GraphInterrupt is not None:
        return isinstance(exc, _GraphInterrupt)
    return "GraphInterrupt" in type(exc).__name__


# ─── LangGraph runner ─────────────────────────────────────────────────────────


@_lf_observe(name="langgraph-flow-run", as_type="chain")
async def _run_langgraph(
    job_id: str, spec: dict, org_id: str | None = None, inputs: dict | None = None, harness_nodes: str | None = None
) -> None:
    async with _job_session() as db:
        await _job_update(job_id, db, status="running", started_at=datetime.now(UTC))
        trace_id, trace_url = _lf_trace_info()
        if trace_id:
            await _job_update(job_id, db, trace_id=trace_id, trace_url=trace_url)

    try:
        require_listed_modules(spec)
        mode = _service_run(job_id, harness_nodes, spec=spec)
        code, warnings = await asyncio.to_thread(compile_langgraph, spec, mode)
        namespace: dict = {}
        exec(compile(code, "<langgraph_generated>", "exec"), namespace)

        # Compile referenced subgraph flows and inject into namespace so subgraph
        # nodes can call them via globals()['{flow_ref}_compiled'].
        _sub_pauses = False
        for _sub_node in spec.get("nodes", []):
            if _sub_node.get("type") == "subgraph":
                _flow_ref = _sub_node.get("flow_ref", "")
                if _flow_ref:
                    async with _job_session() as db:
                        _sub_flow = await _subflow(job_id, _flow_ref, org_id, db)
                    if _sub_flow and _sub_flow.current_spec:
                        # outside the try: a refused module fails the run rather than leaving a stub in its place
                        require_listed_modules(_sub_flow.current_spec)
                        try:
                            _sub_code, _ = await asyncio.to_thread(compile_langgraph, _sub_flow.current_spec, mode)
                            _sub_ns: dict = {}
                            exec(compile(_sub_code, f"<langgraph_{_flow_ref}>", "exec"), _sub_ns)
                            _sub_compiled = _sub_ns.get("compiled")
                            if _sub_compiled is not None:
                                namespace[safe_id(_flow_ref) + "_compiled"] = _sub_compiled
                                _sub_pauses |= "human_interrupt" in required_capabilities(_sub_flow.current_spec)
                        except Exception:
                            pass  # Subgraph compile failure is non-fatal; stub handles it

        compiled_graph = namespace.get("compiled")
        if compiled_graph is None:
            raise RuntimeError("Generated code did not produce a 'compiled' variable")
        # A pause inside a subflow is resumed from the parent's checkpoint, and the generated code gives the parent
        # one only for pauses of its own.
        if _sub_pauses and compiled_graph.checkpointer is None:
            from langgraph.checkpoint.memory import MemorySaver

            compiled_graph.checkpointer = MemorySaver()

        # Namespace the LangGraph checkpointer thread_id with org_id so memory
        # state is siloed per tenant: {org_id}:{job_id} on Postgres checkpointer.
        _thread_id = f"{org_id}:{job_id}" if org_id else job_id
        # recursion_limit: complex graphs with multiple recovery cycles can reach
        # ~67 steps in worst case; 150 gives ample headroom.
        config = {"configurable": {"thread_id": _thread_id}, "recursion_limit": 150}
        skip = {"input", "output", "annotation"}
        trackable = [n["id"] for n in spec.get("nodes", []) if n.get("type") not in skip]

        _lg_runtime_state[job_id] = {
            "compiled_graph": compiled_graph,
            "lg_config": config,
            "trackable": trackable,
            "fail_keys": _lg_fail_keys(spec),
        }

        async with _job_session() as db:
            for nid in trackable:
                await _emit(job_id, nid, "pending", db)

        initial_state = _build_initial_state(spec, inputs)
        loop = asyncio.get_running_loop()
        emit_cb = _EmitCallback(job_id, loop, _job_session)
        ctx = contextvars.copy_context()

        try:
            final_state = await loop.run_in_executor(
                None,
                ctx.run,
                _stream_graph,
                job_id,
                compiled_graph,
                initial_state,
                config,
                trackable,
                emit_cb,
                _lg_runtime_state[job_id]["fail_keys"],
            )
        except Exception as exc:
            if _is_interrupt(exc):
                await emit_cb.written()
                await _handle_pause(job_id, exc)
                return
            raise
        finally:
            await emit_cb.written()

        async with _job_session() as db:
            await _mark_stale_nodes_done(job_id, trackable, db)

        _lf_update_trace_output(final_state)
        output = _json.dumps(final_state, default=str, indent=2)
        if warnings:
            output = f"[warnings]\n{chr(10).join(warnings)}\n\n{output}"

        async with _job_session() as db:
            await _job_update(job_id, db, status="done", result=output, ended_at=datetime.now(UTC))

        _lg_runtime_state.pop(job_id, None)

    except Exception as exc:
        async with _job_session() as db:
            await _mark_error_nodes(job_id, db, error_message=str(exc))
            await _job_update(job_id, db, status="error", error=str(exc), ended_at=datetime.now(UTC))
        _lg_runtime_state.pop(job_id, None)


async def _handle_pause(job_id: str, exc: Exception) -> None:
    interrupt_val = _extract_interrupt_info(exc)
    async with _job_session() as db:
        node_id = await _last_running_node(job_id, db) or "unknown"
        await _emit(job_id, node_id, "paused", db)
        await _job_update(
            job_id,
            db,
            status="paused",
            hitl_state={
                "node_id": node_id,
                "prompt": interrupt_val.get("prompt", "Human review required."),
                "resume_schema_fields": interrupt_val.get("resume_schema_fields", []),
            },
            ended_at=None,
        )


@_lf_observe(name="langgraph-flow-resume", as_type="chain")
async def _resume_langgraph(job_id: str, resume_payload: dict, org_id: str | None = None) -> None:
    """Resume a paused LangGraph job from the compiled graph and checkpoint held in _lg_runtime_state."""
    async with _job_session() as db:
        await _job_update(job_id, db, status="running", hitl_state=None)
        trace_id, trace_url = _lf_trace_info()
        if trace_id:
            job = await _jobs_get(job_id, db)
            if job and not job.trace_id:
                await _job_update(job_id, db, trace_id=trace_id, trace_url=trace_url)

    try:
        from langgraph.types import Command

        rt = _lg_runtime_state.get(job_id)
        if rt is None:
            raise RuntimeError(_LG_STATE_LOST)
        compiled_graph = rt["compiled_graph"]
        config = rt["lg_config"]
        trackable = rt["trackable"]

        loop = asyncio.get_running_loop()
        emit_cb = _EmitCallback(job_id, loop, _job_session)
        ctx = contextvars.copy_context()

        try:
            final_state = await loop.run_in_executor(
                None,
                cast(Any, ctx.run),
                _stream_graph,
                job_id,
                compiled_graph,
                Command(resume=resume_payload),
                config,
                trackable,
                emit_cb,
                rt["fail_keys"],
            )
        except Exception as exc:
            if _is_interrupt(exc):
                await emit_cb.written()
                await _handle_pause(job_id, exc)
                return
            raise
        finally:
            await emit_cb.written()

        async with _job_session() as db:
            await _mark_stale_nodes_done(job_id, trackable, db)

        _lf_update_trace_output(final_state)
        output = _json.dumps(final_state, default=str, indent=2)

        async with _job_session() as db:
            await _job_update(job_id, db, status="done", result=output, ended_at=datetime.now(UTC))

        _lg_runtime_state.pop(job_id, None)

    except Exception as exc:
        async with _job_session() as db:
            await _mark_error_nodes(job_id, db, error_message=str(exc))
            await _job_update(job_id, db, status="error", error=str(exc), ended_at=datetime.now(UTC))
        _lg_runtime_state.pop(job_id, None)


# ─── Routes ───────────────────────────────────────────────────────────────────


def _refuse_unlisted_modules(spec: dict) -> None:
    try:
        require_listed_modules(spec)
    except ModuleNotAllowedError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None


def _require_bridge_key(x_bridge_key: str = Header(default="")) -> None:
    """The bridge routes run listed functions and read and write flow memory without a user, so a caller must hold
    the key that the adapter and the Mastra runner share. Without a key the routes are off."""
    expected = os.getenv("BRIDGE_API_KEY", "")
    if not expected:
        raise HTTPException(status_code=503, detail="BRIDGE_API_KEY is not set, so the Mastra runner's bridge is off")
    if not hmac.compare_digest(x_bridge_key.encode(), expected.encode()):
        raise HTTPException(status_code=401, detail="Wrong or missing X-Bridge-Key")


_BRIDGE = [Depends(_require_bridge_key)]


@router.post("/fn_ref", dependencies=_BRIDGE)
async def call_fn_ref(body: FnRefRequest) -> dict:
    """Execute a Python fn_ref on behalf of the Mastra runner sidecar.

    The runner's generated TypeScript cannot import Python modules directly,
    so it calls this endpoint to delegate fn_ref execution back to the adapter
    process where private fn_ref modules are already loaded.

    No user auth: the caller holds BRIDGE_API_KEY.
    """
    import importlib

    from validate import check_fn_ref as _check_fn_ref

    full_ref = f"{body.module}:{body.function}"
    _check_fn_ref(full_ref, "fn_ref bridge")

    allowed = allowed_modules()
    if body.module not in allowed:
        raise HTTPException(
            status_code=400,
            detail=f"Module '{body.module}' is not in the fn_ref callable allowlist. Allowed: {sorted(allowed)}",
        )

    try:
        mod = importlib.import_module(body.module)
    except ModuleNotFoundError as exc:
        raise HTTPException(status_code=400, detail=f"Module '{body.module}' not found") from exc

    fn = getattr(mod, body.function, None)
    if fn is None or not callable(fn):
        raise HTTPException(
            status_code=400,
            detail=f"Function '{body.function}' not found in module '{body.module}'",
        )

    try:
        result = fn(body.state)
        if not isinstance(result, dict):
            result = {"result": result}
        return result
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@router.post("/memory_write", dependencies=_BRIDGE)
async def bridge_memory_write(body: MemoryWriteRequest) -> dict:
    """Write a value to the shared key-value store on behalf of the Mastra runner.

    Uses the same Redis/in-memory backend as the LangGraph adapter's _store_set,
    so session state written by one runtime is readable by the other.
    No user auth: the caller holds BRIDGE_API_KEY.
    """
    _bridge_store_set(body.store_id, body.key, body.value)
    return {"written": True}


@router.post("/memory_read", dependencies=_BRIDGE)
async def bridge_memory_read(body: MemoryReadRequest) -> dict:
    """Read a value from the shared key-value store on behalf of the Mastra runner.

    Returns {"value": <stored_value>} — value is null when the key has no entry.
    No user auth: the caller holds BRIDGE_API_KEY.
    """
    value = _bridge_store_get(body.store_id, body.key)
    return {"value": value}


@router.post("", status_code=202)
@limiter.limit("20/minute")
async def run_flow(
    request: Request,
    req: RunRequest,
    background: BackgroundTasks,
    runtime: str | None = Query(default=None),
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_session),
    org: Org = Depends(_current_org),
):
    spec = req.spec
    inputs = req.inputs  # user-supplied initial state values (e.g. {"topic": "photosynthesis"})
    _validate_spec(spec)
    try:
        harness_nodes_mode(req.harness_nodes)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from None

    # P-PC — reject unknown process_concept_id early (INV-PC-04: hard error)
    harness_meta = spec.get("harness_meta") or {}
    pc_id = harness_meta.get("process_concept_id")
    if pc_id and _concept_registry is not None and _ProcessConceptNotFoundError is not None:
        try:
            _concept_registry.load(pc_id)
        except _ProcessConceptNotFoundError:
            raise HTTPException(
                status_code=400,
                detail=f"process_concept_id {pc_id!r} is not registered. "
                "Check available concepts at GET /run/concepts.",
            ) from None

    spec = await resolve_prompts(spec, org)

    if not runtime:
        runtime = spec.get("runtime_hints", {}).get("preferred_adapter", "langgraph")
    runtime = runtime.lower()

    if runtime not in {"crewai", "langgraph", "mastra", "microsoft_agent_framework"}:
        raise HTTPException(
            status_code=400,
            detail=(
                f"Runtime '{runtime}' is not yet executable. "
                "Supported: crewai, langgraph, mastra, microsoft_agent_framework"
            ),
        )

    # Mastra code runs in the runner's sandbox, and its fn_refs go through /run/fn_ref, which checks the same list.
    if runtime != "mastra":
        _refuse_unlisted_modules(spec)

    await _evict_stale_jobs(db)

    job_id = str(uuid.uuid4())
    org_id = str(org.id) if org else None
    await _jobs_create(job_id, str(user.id), runtime, db, org_id=org_id)

    if runtime == "langgraph":
        background.add_task(_run_langgraph, job_id, spec, org_id, inputs, req.harness_nodes)
    elif runtime == "mastra":
        background.add_task(_run_mastra, job_id, spec, org_id, inputs)
    elif runtime == "microsoft_agent_framework":
        background.add_task(_run_maf, job_id, spec, org_id, inputs, req.harness_nodes)
    else:
        background.add_task(_run_crewai, job_id, spec, org_id, inputs, req.harness_nodes)

    return {"job_id": job_id, "status": "queued", "runtime": runtime}


@_lf_observe(name="mastra-flow-resume", as_type="chain")
async def _resume_mastra(job_id: str, resume_payload: dict, org_id: str | None = None) -> None:
    """Resume a suspended Mastra HITL job by forwarding the payload to the runner."""
    async with _job_session() as db:
        job = await _jobs_get(job_id, db)
        hitl_state = (job.hitl_state if job else None) or {}
        step_id = hitl_state.get("node_id", "")
        await _job_update(job_id, db, status="running", ended_at=None)

    payload = {
        "step_id": step_id,
        "resume_data": resume_payload,
    }
    async with _httpx.AsyncClient(timeout=30) as client:
        # The runner keeps a job's events across a pause: the ones already there are stored.
        before = await client.get(f"{MASTRA_RUNNER_URL}/jobs/{job_id}", headers=_mastra_headers())
        sent_events = len(before.json().get("node_events", [])) if before.status_code == 200 else 0
        resp = await client.post(
            f"{MASTRA_RUNNER_URL}/jobs/{job_id}/resume",
            json=payload,
            headers=_mastra_headers(),
        )
    if resp.status_code not in (200, 202):
        async with _job_session() as db:
            await _job_update(
                job_id,
                db,
                status="error",
                error=f"Mastra runner resume failed: HTTP {resp.status_code} — {resp.text[:200]}",
                ended_at=datetime.now(UTC),
            )
        return

    # Re-enter the poll loop to track the resumed run
    from asyncio import sleep as _sleep

    failure = f"Mastra job exceeded the runner timeout ({MASTRA_RUNNER_TIMEOUT:.0f}s) without completing."
    for _ in range(int(MASTRA_RUNNER_TIMEOUT / MASTRA_POLL_INTERVAL)):
        await _sleep(MASTRA_POLL_INTERVAL)
        async with _httpx.AsyncClient(timeout=10) as client:
            poll = await client.get(
                f"{MASTRA_RUNNER_URL}/jobs/{job_id}",
                headers=_mastra_headers(),
            )
        if poll.status_code != 200:
            failure = f"Mastra runner poll error: HTTP {poll.status_code}"
            break
        data = poll.json()
        runner_events = data.get("node_events", [])
        new_events = runner_events[sent_events:]
        if new_events:
            async with _job_session() as db:
                for ev in new_events:
                    await _emit(job_id, ev["node_id"], ev["status"], db, ev.get("ms"), ev.get("tokens"))
            sent_events += len(new_events)

        runner_status = data.get("status", "running")
        if runner_status == "done":
            result = data.get("result", "")
            async with _job_session() as db:
                await _job_update(job_id, db, status="done", result=result, ended_at=datetime.now(UTC))
            return
        if runner_status == "suspended":
            hitl = data.get("hitl_state", {}) or {}
            node_id = hitl.get("node_id", "unknown")
            async with _job_session() as db:
                await _emit(job_id, node_id, "paused", db)
                await _job_update(job_id, db, status="paused", hitl_state=hitl, ended_at=datetime.now(UTC))
            return
        if runner_status == "error":
            error = data.get("error", "Unknown error after resume")
            async with _job_session() as db:
                await _mark_error_nodes(job_id, db, error_message=error)
                await _job_update(job_id, db, status="error", error=error, ended_at=datetime.now(UTC))
            return

    async with _job_session() as db:
        await _mark_error_nodes(job_id, db, error_message=failure)
        await _job_update(job_id, db, status="error", error=failure, ended_at=datetime.now(UTC))


@router.post("/{job_id}/resume", status_code=202)
@limiter.limit("10/minute")
async def resume_flow(
    request: Request,
    job_id: str,
    req: ResumeRequest,
    background: BackgroundTasks,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_session),
):
    job = await _jobs_get_owned(job_id, str(user.id), db)
    if job.status != "paused":
        raise HTTPException(status_code=409, detail=f"Job is '{job.status}', not paused")
    if job.runtime not in ("langgraph", "microsoft_agent_framework", "mastra"):
        raise HTTPException(status_code=400, detail=f"Runtime '{job.runtime}' does not support HITL resume")

    # A resume may carry the flow again to be recompiled and executed: it is checked like a new run.
    if req.spec:
        _validate_spec(req.spec)
        if job.runtime != "mastra":
            _refuse_unlisted_modules(req.spec)

    # Refused here, before anything changes, so that the job stays paused and can be resumed correctly.
    # (With several workers, the one that holds the paused run can still take a later request.)
    if job.runtime == "langgraph" and job_id not in _lg_runtime_state:
        raise HTTPException(status_code=409, detail=_LG_STATE_LOST)
    if job.runtime == "microsoft_agent_framework":
        refusal = _maf_resume_refusal(job_id, job.hitl_state or {}, req.spec)
        if refusal:
            raise HTTPException(status_code=409, detail=refusal)

    if job.runtime == "mastra":
        background.add_task(_resume_mastra, job_id, req.payload, str(job.org_id) if job.org_id else None)
    elif job.runtime == "microsoft_agent_framework":
        background.add_task(_resume_maf, job_id, req.payload, req.spec, str(job.org_id) if job.org_id else None)
    else:
        background.add_task(_resume_langgraph, job_id, req.payload, str(job.org_id) if job.org_id else None)
    return {"job_id": job_id, "status": "running"}


@router.get("/{job_id}", response_model=JobStatusResponse)
async def job_status(
    job_id: str,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_session),
):
    job = await _jobs_get_owned(job_id, str(user.id), db)
    return {
        "job_id": job.id,
        "status": job.status,
        "runtime": job.runtime,
        "started_at": job.started_at,
        "ended_at": job.ended_at,
        "result": job.result,
        "error": job.error,
        "node_events": job.node_events or [],
        "hitl_state": job.hitl_state,
        "trace_id": job.trace_id,
        "trace_url": job.trace_url,
    }


# ─── Process concept endpoints (P-PC) ────────────────────────────────────────


@router.get("/concepts", status_code=200)
async def list_concepts(
    user: User = Depends(current_user),
):
    """Return a list of all registered process concept IDs.

    Returns an empty list when the concept registry is unavailable.
    """
    if _concept_registry is None:
        return {"concepts": []}
    return {"concepts": _concept_registry.list_available()}


# ─── Harness state endpoints (P0.6) ──────────────────────────────────────────


class HarnessStateUpdateRequest(BaseModel):
    state: dict = {}


@router.get("/{job_id}/harness-state")
async def get_harness_state(
    job_id: str,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_session),
):
    """Return the full harness run state for a job.

    Returns 404 for non-harness runs — no empty-state response is leaked.
    """
    from harness.state_store import load as _harness_load

    job = await _jobs_get_owned(job_id, str(user.id), db)
    if not job.is_harness_run:
        raise HTTPException(status_code=404, detail="No harness state for this run")

    state = await _harness_load(job_id, db)
    if state is None:
        raise HTTPException(status_code=404, detail="No harness state for this run")

    return state.to_dict()


@router.put("/{job_id}/harness-state", status_code=200)
async def put_harness_state(
    job_id: str,
    req: HarnessStateUpdateRequest,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_session),
):
    """Upsert harness run state for a job.

    Merges the provided partial state dict with any existing state, then
    persists. Marks the job as a harness run on first write.
    """
    from harness.state_store import HarnessRunState
    from harness.state_store import load as _harness_load
    from harness.state_store import save as _harness_save

    await _jobs_get_owned(job_id, str(user.id), db)

    existing = await _harness_load(job_id, db)
    if existing is None:
        existing = HarnessRunState(run_id=job_id)

    existing_dict = existing.to_dict()
    existing_dict.update(req.state)
    merged = HarnessRunState.from_dict(job_id, existing_dict)

    await _harness_save(job_id, merged, db)

    return {"job_id": job_id, "saved": True}


# ─── Escalation endpoints (P7.3) ─────────────────────────────────────────────


class EscalationRespondRequest(BaseModel):
    clarification: dict = {}
    # Q3 (the internal plan) — the batched-questions counterpart
    # to `clarification` above. Populated only when the paused run's `pending_escalation`
    # carries a `questions` batch (Q0); mirrors AskResponse.to_dict()'s `answers` shape
    # exactly (personal-assistant's OneShotAnswerChannel wraps the same list under
    # `clarification_answers`, see AskClarificationService). Left unset, this endpoint's
    # behavior is byte-identical to pre-Q3.
    answers: list[dict] | None = None


@router.post("/{job_id}/escalation/respond", status_code=200)
async def respond_to_escalation(
    job_id: str,
    req: EscalationRespondRequest,
    user: User = Depends(current_user),
    db: AsyncSession = Depends(get_session),
):
    """Post a human clarification response to a paused (escalated) harness run.

    Writes the clarification payload to harness_run_state.pending_clarification.
    On the next run_one_iteration() call, await_clarification() retrieves it and
    the constraint change propagation path (P7.2) handles the update, resuming
    the run without a restart.

    Returns 404 if no harness state exists for the job.
    Returns 409 if the run is not currently in an escalated state.
    Returns 422 if the paused run's escalation carries a batched `questions`
    payload (Q0) and `answers` is missing or fails INV-27/28 validation against
    exactly those questions — the one-round-trip resolve (INV-27) is rejected
    outright rather than partially applied (fail-closed, per the Protected
    Invariants section of the ask-question/plan-mode plan).
    """
    from harness.escalation import AskResponse, validate_ask_response
    from harness.state_store import load as _harness_load
    from harness.state_store import save as _harness_save

    job = await _jobs_get_owned(job_id, str(user.id), db)
    if not job.is_harness_run:
        raise HTTPException(status_code=404, detail="No harness state for this run")

    state = await _harness_load(job_id, db)
    if state is None:
        raise HTTPException(status_code=404, detail="No harness state for this run")

    if not state.escalation_pending:
        raise HTTPException(status_code=409, detail="Run is not currently escalated")

    pending_questions = state.pending_escalation.questions if state.pending_escalation is not None else None

    if pending_questions:
        if req.answers is None:
            raise HTTPException(
                status_code=422,
                detail="This escalation carries a batched question set — 'answers' is required",
            )
        try:
            response = AskResponse.from_dict({"answers": req.answers})
            validate_ask_response(pending_questions, response)
        except (ValueError, KeyError, TypeError) as exc:
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        payload: dict = {
            "clarification_answers": response.to_dict()["answers"],
            # Q4 — carried alongside the answers so inject_clarification() can resolve each
            # answer's question text (describe_ask_answer()) rather than falling back to the
            # bare question id.
            "ask_questions": [q.to_dict() for q in pending_questions],
        }
    else:
        payload = dict(req.clarification)

    payload.setdefault("update_type", "clarification")
    state.pending_clarification = payload

    await _harness_save(job_id, state, db)

    return {"job_id": job_id, "clarification_posted": True}
