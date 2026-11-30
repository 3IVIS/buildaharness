"""Calls the buildaharness node service from an exported flow. Transport only: every failure raises, so nothing carries
on as if a node had run.

NODE_SERVICE_URL and NODE_SERVICE_SECRET say where the service is. BUILDAHARNESS_RUN_ID names the run; keep it the same
when running a flow again after approving a step.
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.request
import uuid

PROTOCOL = 1
_PROCESS_RUN_ID = str(uuid.uuid4())


class NodeServiceError(RuntimeError):
    """The node did not run, or did not finish."""


class NodeFailed(NodeServiceError):
    """The service ran the node, or refused its input, and it failed. A mapped item can fail alone this way."""


# what the service says went wrong with the node itself, as opposed to with reaching it
_NODE_CODES = {"input", "config", "output", "timeout", "budget", "failed", "approval"}


class NodeApprovalRequired(NodeServiceError):
    """A person has to approve this step before it runs."""

    def __init__(self, node: str, step: str, approval_id: str, run_id: str) -> None:
        super().__init__(
            f"{node} at step {step!r} needs approval. Approve it with "
            f"'buildaharness-node-service approve {approval_id}', then run again with BUILDAHARNESS_RUN_ID={run_id}."
        )
        self.approval_id = approval_id


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


# no proxy and no redirect: the secret goes to the configured address and nowhere else
_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), _NoRedirect)


def call_node(node: str, version: int, input: dict, config: dict, step: str) -> dict:
    url = os.environ.get("NODE_SERVICE_URL", "")
    secret = os.environ.get("NODE_SERVICE_SECRET", "")
    if not url.startswith(("http://", "https://")) or not secret:
        raise NodeServiceError("NODE_SERVICE_URL and NODE_SERVICE_SECRET are not set: the node service is needed")
    run_id = os.environ.get("BUILDAHARNESS_RUN_ID") or _PROCESS_RUN_ID
    body = {
        "protocol": PROTOCOL,
        "node": node,
        "version": version,
        "input": input,
        "config": config,
        "run_id": run_id,
        "step": step,
    }
    request = urllib.request.Request(
        url.rstrip("/") + "/v1/run",
        data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json", "Authorization": f"Bearer {secret}"},
        method="POST",
    )
    try:
        with _OPENER.open(request, timeout=float(os.environ.get("NODE_SERVICE_TIMEOUT_S", "300"))) as response:
            answer = json.load(response)
    except urllib.error.HTTPError as exc:
        try:
            reply = json.load(exc)
            detail, code = str(reply.get("message", "")), reply.get("code")
        except Exception:
            detail, code = "", None
        error = NodeFailed if code in _NODE_CODES else NodeServiceError
        raise error(f"{node}: the node service refused ({exc.code}) {detail}".strip()) from exc
    except (OSError, ValueError) as exc:
        raise NodeServiceError(f"{node}: the node service cannot be reached: {exc}") from exc
    if isinstance(answer, dict) and answer.get("status") == "approval_required":
        raise NodeApprovalRequired(node, step, str(answer.get("approval_id")), run_id)
    if not isinstance(answer, dict) or answer.get("status") != "ok" or not isinstance(answer.get("output"), dict):
        raise NodeServiceError(f"{node}: the node service gave an answer that cannot be read")
    return answer["output"]
