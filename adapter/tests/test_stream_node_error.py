"""Newer LangGraph ends a node that raised with a task_result, older versions with none at all."""

from __future__ import annotations

import run_api


def test_a_task_result_that_carries_an_error_is_recorded_as_one() -> None:
    class Graph:
        def stream(self, *_args: object, **_kwargs: object):
            yield "debug", {"type": "task", "payload": {"name": "save"}}
            yield "debug", {"type": "task_result", "payload": {"name": "save", "error": "boom", "result": {}}}

    events: list[tuple[str, str]] = []
    run_api._stream_graph("job", Graph(), {}, {}, ["save"], lambda nid, status, *_: events.append((nid, status)))
    assert events == [("save", "running"), ("save", "error")]
