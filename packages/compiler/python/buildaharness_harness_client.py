"""Calls the harness endpoints of the buildaharness node service from generated flow code (compiler mode
`harnessNodes: 'service'`). Transport only: every failure raises, so nothing carries on as if a node had run.

Contract: docs/node-service-harness-api.md (POST /v1/harness/node, POST /v1/harness/action-gate).

NODE_SERVICE_URL and NODE_SERVICE_SECRET say where the service is (as for buildaharness_nodes.py). HARNESS_RUN_ID names
the run; keep it the same when running a flow again after a pause. Without it a run gets an id of its own: LangGraph keeps
it in the flow state (`_harness_run`), CrewAI and Microsoft Agent Framework make one for each run of a flow.

Standard library only. When the Python `harness` package is importable its EscalationHalt and SurfaceBlocker are used, so
code that catches them keeps working; without it, classes of the same names and fields are defined here.
"""

from __future__ import annotations

import contextvars
import json
import os
import re
import urllib.error
import urllib.request
import uuid
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

PROTOCOL = 1

try:  # the in-process harness, when there is one
    from harness.escalation import EscalationHalt, SurfaceBlocker
except Exception:  # the exported flow has no harness package

    @dataclass
    class SurfaceBlocker:  # type: ignore[no-redef]
        """What a person is shown when the run halts: why, what is missing, and what was being done."""

        reason: str
        missing_info: list[str]
        current_task_summary: str
        escalated_at: datetime = field(default_factory=lambda: datetime.now(UTC))

    class EscalationHalt(Exception):  # type: ignore[no-redef]
        """Raised to halt the run; the runner that started it turns the run into a paused one."""

        def __init__(self, blocker: SurfaceBlocker) -> None:
            self.blocker = blocker
            super().__init__(f"Escalation halt: {blocker.reason}")


class HarnessServiceError(RuntimeError):
    """The node did not run, or the service's answer cannot be used. The run has failed. `code` is the service's error code
    when it refused the call ("" when it did not answer); `detail` is its message."""

    code: str = ""
    detail: str = ""


class HarnessServiceUnsupported(HarnessServiceError):
    """Something the node service does not serve. Nothing raises it any more (the process helpers and `harness_state` are
    served); kept so that code that imports it keeps working."""


try:  # what the process helpers raise for an unknown concept, as harness.process_concept does
    from harness.process_concept import ProcessConceptNotFoundError
except Exception:

    class ProcessConceptNotFoundError(KeyError):  # type: ignore[no-redef]
        """Raised when a requested concept ID is not registered."""


_RUN_ID = re.compile(r"^[A-Za-z0-9._:@-]{1,128}$")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args: Any, **kwargs: Any) -> None:
        return None


# no proxy and no redirect: the secret goes to the configured address and nowhere else
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)

# ─── The run id ──────────────────────────────────────────────────────────────

_current: contextvars.ContextVar[str | None] = contextvars.ContextVar("_harness_run_id", default=None)
_job: contextvars.ContextVar[str | None] = contextvars.ContextVar("_harness_job_run_id", default=None)
_latest: str | None = None
# the Langfuse trace of the job, for a host that knows it (the web adapter); see `trace_context`
_trace: contextvars.ContextVar[tuple[str, str | None] | None] = contextvars.ContextVar("_harness_trace", default=None)


def use_run_id(run_id: str | None) -> None:
    """For a host that runs many flows in one process (the web adapter): the run id every run started from this context
    gets, unless HARNESS_RUN_ID is set. A job's id here keeps its run the same across a pause and a resume, where a
    process-wide HARNESS_RUN_ID could not (it would be every job's)."""
    if run_id is not None and not _RUN_ID.match(run_id):
        raise HarnessServiceError(f"the harness run id {run_id!r} is not valid")
    _job.set(run_id)


def use_trace(trace_id: str | None, parent_observation_id: str | None = None) -> None:
    """For a host that knows the Langfuse trace of the flow it runs (the web adapter): the trace the node service's model
    calls are attached to, when the code that calls a node has no Langfuse context of its own."""
    _trace.set((trace_id, parent_observation_id) if trace_id else None)


def trace_context() -> dict[str, str]:
    """The Langfuse trace this call belongs to, as the request fields `trace_id` and `parent_observation_id`; empty when
    there is none. The live context of the calling code wins (it has the exact observation); else what `use_trace` set.
    Never raises: tracing must not break a flow."""
    found: tuple[str | None, str | None] = (None, None)
    if os.environ.get("LANGFUSE_PUBLIC_KEY"):
        try:
            from langfuse import get_client

            lf = get_client()
            found = (lf.get_current_trace_id(), lf.get_current_observation_id())
        except Exception:
            found = (None, None)
    if not found[0]:
        found = _trace.get() or (None, None)
    trace_id, observation_id = found
    if not trace_id or not _RUN_ID.match(trace_id):
        return {}
    fields = {"trace_id": trace_id}
    if observation_id and _RUN_ID.match(observation_id):
        fields["parent_observation_id"] = observation_id
    return fields


def new_run() -> str:
    """A run starts: its id is HARNESS_RUN_ID, or a new one."""
    global _latest
    run_id = os.environ.get("HARNESS_RUN_ID") or _job.get() or uuid.uuid4().hex
    _current.set(run_id)
    _latest = run_id
    return run_id


def harness_run_id(given: str | None = None, create: bool = True) -> str:
    """The id of the run a call belongs to: HARNESS_RUN_ID, else the one the flow state carries, else the run in progress
    (the latest one outside a run). With create=False there must be a run in progress."""
    run_id = os.environ.get("HARNESS_RUN_ID") or given or _current.get() or _latest
    if not run_id:
        if not create:
            raise RuntimeError("no flow is running: each run has a harness state of its own")
        run_id = new_run()
    if not _RUN_ID.match(run_id):
        raise HarnessServiceError(
            f"the harness run id {run_id!r} is not valid: 1 to 128 characters of A-Z a-z 0-9 . _ : @ - are allowed"
        )
    return run_id


# ─── Transport ───────────────────────────────────────────────────────────────


def _post(path: str, body: dict[str, Any], what: str) -> dict[str, Any]:
    return _call("POST", path, body, what)


def _call(method: str, path: str, body: dict[str, Any] | None, what: str) -> dict[str, Any]:
    url = os.environ.get("NODE_SERVICE_URL", "")
    secret = os.environ.get("NODE_SERVICE_SECRET", "")
    if not url.startswith(("http://", "https://")) or not secret:
        raise HarnessServiceError("NODE_SERVICE_URL and NODE_SERVICE_SECRET are not set: the node service is needed")
    try:
        data = None if body is None else json.dumps(body).encode()
    except (TypeError, ValueError) as exc:
        raise HarnessServiceError(f"{what}: the flow state cannot be sent as JSON: {exc}") from exc
    request = urllib.request.Request(
        url.rstrip("/") + path,
        data=data,
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {secret}"},
        method=method,
    )
    try:
        with _OPENER.open(request, timeout=float(os.environ.get("NODE_SERVICE_TIMEOUT_S", "300"))) as response:
            status = response.status
            answer = json.load(response)
    except urllib.error.HTTPError as exc:
        try:
            reply = json.load(exc)
            detail, code = str(reply.get("message", "")), str(reply.get("code", ""))
        except Exception:
            detail, code = "", ""
        refused = HarnessServiceError(
            f"{what}: the node service refused ({exc.code}{' ' + code if code else ''}) {detail}".strip()
        )
        refused.code = code
        refused.detail = detail
        raise refused from exc
    except (OSError, ValueError) as exc:
        raise HarnessServiceError(
            f"{what}: the node service at NODE_SERVICE_URL={url} cannot be reached or answered unreadably: {exc}. "
            "Start it (docker compose up node-service), fix NODE_SERVICE_URL, or set HARNESS_NODES_MODE=local to run the "
            "harness nodes in the adapter instead."
        ) from exc
    if status != 200 or not isinstance(answer, dict) or answer.get("status") != "ok":
        raise HarnessServiceError(f"{what}: the node service gave an answer that cannot be used (HTTP {status})")
    return answer


def _raise_on_halt(reply: dict[str, Any], what: str) -> None:
    halt = reply.get("halt")
    if halt is None:
        return
    if not isinstance(halt, dict) or not isinstance(halt.get("reason"), str):
        raise HarnessServiceError(f"{what}: the node service gave a halt that cannot be read")
    raise EscalationHalt(
        SurfaceBlocker(
            reason=halt["reason"],
            missing_info=[str(m) for m in (halt.get("missing_info") or [])],
            current_task_summary=str(halt.get("current_task_summary", "")),
        )
    )


# ─── What generated code calls ───────────────────────────────────────────────


def harness_node(
    run_id: str | None,
    node_type: str,
    config: dict[str, Any],
    flow: dict[str, Any],
    *,
    input_key: str = "input",
    appends_observations: bool = True,
    model: str | None = None,
    checkpointed: bool = False,
    gate_node_id: str | None = None,
) -> dict[str, Any]:
    """Runs one harness canvas node on the run. Returns the service's reply (`flow_state_update`, `locals`, ...).
    With gate_node_id the action gate runs first and a refusal raises EscalationHalt before the node runs."""
    run = harness_run_id(run_id)
    body: dict[str, Any] = {
        "protocol": PROTOCOL,
        "run_id": run,
        "node_type": node_type,
        "config": config,
        "flow": flow,
        "input_key": input_key,
        "appends_observations": appends_observations,
    }
    if model is not None:
        body["model"] = model
    body.update(trace_context())  # lets the service attach its model call (belief inference) to the flow's trace
    if checkpointed:
        body["checkpointed"] = True
    if gate_node_id is not None:
        body["gate_node_id"] = gate_node_id
    what = f"harness node {node_type}"
    reply = _post("/v1/harness/node", body, what)
    _raise_on_halt(reply, what)
    update = reply.get("flow_state_update")
    if not isinstance(update, dict) or not isinstance(reply.get("locals", {}), dict):
        raise HarnessServiceError(f"{what}: the node service gave an answer that cannot be read")
    reply.setdefault("locals", {})
    return reply


def harness_gate(run_id: str | None, node_id: str) -> None:
    """The action gate before a node that acts: returns when the node may run, raises EscalationHalt when it may not."""
    run = harness_run_id(run_id)
    what = f"harness action gate for {node_id}"
    reply = _post("/v1/harness/action-gate", {"protocol": PROTOCOL, "run_id": run, "node_id": node_id}, what)
    _raise_on_halt(reply, what)


# ─── The process helpers and the harness state ───────────────────────────────
# list_processes, load_process, get_current_step and complete_step of harness/process_tools.py, served by the node service
# (POST /v1/harness/process); harness_state reads the run (GET /v1/harness/runs/<id>). The run is the one the call belongs
# to (`harness_run_id`): LangGraph passes the `_harness_run` of its flow state as `run_id`, CrewAI and Microsoft Agent
# Framework leave it out. A transform node's `fn_ref` calls a function with the flow state as its one argument, so a dict
# is read as that state (its `_harness_run`, when it has one).


def _run_of(given: Any) -> str:
    if isinstance(given, dict):  # the flow state, as a fn_ref passes it
        given = given.get("_harness_run") or None
    if given is not None and not isinstance(given, str):
        raise TypeError(f"run_id must be a string (or the flow state), not {type(given).__name__}")
    return harness_run_id(given)


def _process(function: str, run_id: Any = None, **fields: Any) -> Any:
    what = f"process helper {function}"
    body: dict[str, Any] = {"protocol": PROTOCOL, "function": function, **fields}
    if function != "list_processes":
        body["run_id"] = _run_of(run_id)
    try:
        return _post("/v1/harness/process", body, what).get("result")
    except HarnessServiceError as exc:
        # what Python raises: ProcessConceptNotFoundError (a KeyError) for an unknown concept, ValueError for a bad step
        if exc.code == "unknown_concept":
            raise ProcessConceptNotFoundError(fields.get("concept_id")) from exc
        if exc.code == "bad_step":
            raise ValueError(exc.detail or str(exc)) from exc
        raise


def list_processes(_state: Any = None) -> list[dict[str, Any]]:
    """Summary of every process concept, sorted by id (`id`, `name`, `description`, `step_count`)."""
    return _process("list_processes")  # type: ignore[no-any-return]


def load_process(concept_id: str, run_id: Any = None) -> dict[str, Any]:
    """Seeds the run's task graph from a concept (once: loading it again changes nothing) and returns
    `{concept_id, seeded_steps, first_step}`. Raises ProcessConceptNotFoundError for an unknown concept."""
    return _process("load_process", run_id, concept_id=concept_id)  # type: ignore[no-any-return]


def get_current_step(run_id: Any = None) -> dict[str, Any] | None:
    """The next actionable step of the run's task graph, or None."""
    return _process("get_current_step", run_id)  # type: ignore[no-any-return]


def complete_step(step_id: str, run_id: Any = None) -> dict[str, Any]:
    """Marks one step COMPLETE and returns `{completed, next_step}`. Raises ValueError for an unknown or finished step."""
    return _process("complete_step", run_id, step_id=step_id)  # type: ignore[no-any-return]


def harness_state(run_id: Any = None) -> dict[str, Any]:
    """The harness state of the run as JSON-shaped data (`{format, run_id, state: {...}, ...}`): a READ-ONLY SNAPSHOT.
    In local mode `harness_state()` is the live object, and changing it changes the run; here a change is not sent back.
    Change the run through the harness nodes or the process helpers."""
    run = _run_of(run_id)
    # a run that does not exist yet is made, as the local harness_state makes one
    _post("/v1/harness/runs", {"protocol": PROTOCOL, "run_id": run}, "harness_state")
    reply = _call("GET", f"/v1/harness/runs/{run}", None, "harness_state")
    snapshot = reply.get("run")
    if not isinstance(snapshot, dict):
        raise HarnessServiceError("harness_state: the node service gave an answer that cannot be read")
    return snapshot
