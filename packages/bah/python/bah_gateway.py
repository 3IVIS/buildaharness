"""A small client for `bah gateway` (standard library only): ask the gateway before each tool call an agent makes.

    from bah_gateway import Gateway, governed

    gateway = Gateway()                      # BAH_GATEWAY_URL and BAH_GATEWAY_TOKEN from the environment

    @governed(gateway, tool="write_file")    # the function runs only if the gateway allows the call
    def write_file(path, text): ...

    gateway.report_cost(0.012)               # dollars spent on a model call; the cap is enforced by the gateway

It governs the calls you route through it, nothing else. A gateway that cannot be reached DENIES the call (it fails closed).
"""

from __future__ import annotations

import functools
import json
import os
import urllib.error
import urllib.request
from typing import Any, Callable


class Denied(Exception):
    """The gateway did not allow the call; the message says why."""


class Gateway:
    def __init__(self, url: str | None = None, token: str | None = None, agent: str = "python-agent", timeout: float = 300.0) -> None:
        self.url = (url or os.environ.get("BAH_GATEWAY_URL") or "").rstrip("/")
        self.token = token or os.environ.get("BAH_GATEWAY_TOKEN") or ""
        self.agent = agent
        self.timeout = timeout
        if not self.url or not self.token:
            raise ValueError("a gateway URL and token are needed: pass them or set BAH_GATEWAY_URL and BAH_GATEWAY_TOKEN")

    def _post(self, path: str, body: dict[str, Any]) -> dict[str, Any]:
        request = urllib.request.Request(
            self.url + path,
            data=json.dumps(body, default=repr).encode("utf-8"),
            headers={"authorization": f"Bearer {self.token}", "content-type": "application/json"},
            method="POST",
        )
        # Never through a proxy from the environment: it would be sent the token, and its answer would stand for the gateway's.
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=self.timeout) as response:  # noqa: S310 - a local URL the person gave
            return json.loads(response.read().decode("utf-8"))

    def check(self, tool: str, input: Any = None) -> tuple[bool, str]:
        """Ask the gateway. Returns (allowed, reason). Any failure to ask is a denial."""
        try:
            answer = self._post("/v1/tool-calls", {"agent": self.agent, "tool": tool, "input": input})
        except (urllib.error.URLError, OSError, ValueError) as error:
            return False, f"the gateway could not be asked ({error}); the call is not run"
        return answer.get("decision") == "allow", str(answer.get("reason", ""))

    def report_cost(self, cost_usd: float) -> dict[str, Any]:
        """Tell the gateway what was spent. Returns {spentUsd, capReached}."""
        return self._post("/v1/usage", {"costUsd": cost_usd})


def governed(gateway: Gateway, tool: str | None = None) -> Callable[[Callable[..., Any]], Callable[..., Any]]:
    """Run the function only when the gateway allows it; otherwise raise Denied."""

    def wrap(fn: Callable[..., Any]) -> Callable[..., Any]:
        name = tool or fn.__name__

        @functools.wraps(fn)
        def inner(*args: Any, **kwargs: Any) -> Any:
            allowed, reason = gateway.check(name, {"args": list(args), "kwargs": kwargs})
            if not allowed:
                raise Denied(f"{name}: {reason}")
            return fn(*args, **kwargs)

        return inner

    return wrap
