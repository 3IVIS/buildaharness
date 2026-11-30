"""A local OpenAI-compatible endpoint with a fixed answer, so generated export code can run without a real model.

Serves chat completions (plain and streamed) and embeddings, and records every request body.
"""

from __future__ import annotations

import json
import threading
from collections.abc import Callable
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REPLY = "SCRIPTED-REPLY"
# CrewAI agents parse a ReAct answer; the others take the text as it is.
REACT_REPLY = f"Thought: I now know the final answer\nFinal Answer: {REPLY}"


def _tool_call(body: dict) -> list[dict] | None:
    """A model offered a tool calls it once, with the last "hello" the fixtures put in the conversation."""
    tools = body.get("tools") or []
    if not tools or any(m.get("role") == "tool" for m in body.get("messages", [])):
        return None
    function = {"name": tools[0]["function"]["name"], "arguments": json.dumps({"query": "hello"})}
    return [{"id": "call_scripted", "type": "function", "function": function}]


def _content(body: dict) -> str:
    text = json.dumps(body.get("messages", []))
    return REACT_REPLY if "Final Answer" in text else REPLY


class _Handler(BaseHTTPRequestHandler):
    requests: list[dict]
    answer: Callable[[dict], str] | None = None

    def log_message(self, *args: object) -> None:  # quiet
        pass

    def _json(self, status: int, payload: dict) -> None:
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self) -> None:
        self._json(200, {"object": "list", "data": [{"id": "scripted", "object": "model"}]})

    def do_POST(self) -> None:
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))) or b"{}")
        self.requests.append({"path": self.path, "body": body})
        model = body.get("model", "scripted")
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        if self.path.endswith("/embeddings"):
            inputs = body.get("input", "")
            n = len(inputs) if isinstance(inputs, list) else 1
            data = [{"object": "embedding", "index": i, "embedding": [0.0] * 8} for i in range(n)]
            return self._json(200, {"object": "list", "data": data, "model": model, "usage": usage})
        if not self.path.endswith("/chat/completions"):
            return self._json(404, {"error": {"message": f"scripted model does not serve {self.path}"}})
        base = {"id": "chatcmpl-scripted", "created": 0, "model": model}
        calls = _tool_call(body)
        content = None if calls else (type(self).answer or _content)(body)
        finished = "tool_calls" if calls else "stop"
        message = {"role": "assistant", "content": content, **({"tool_calls": calls} if calls else {})}
        if not body.get("stream"):
            choice = {"index": 0, "message": message, "finish_reason": finished, "logprobs": None}
            return self._json(200, {**base, "object": "chat.completion", "choices": [choice], "usage": usage})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        if calls:
            message["tool_calls"] = [{"index": i, **c} for i, c in enumerate(calls)]
        for delta, finish in ((message, None), ({}, finished)):
            chunk = {
                **base,
                "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": delta, "finish_reason": finish}],
            }
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")


@contextmanager
def scripted_model(answer: Callable[[dict], str] | None = None):
    """Yields (base_url, requests). `answer` says what to reply to a request body; the default is a fixed text."""
    requests: list[dict] = []
    attributes = {"requests": requests, "answer": staticmethod(answer) if answer else None}
    handler = type("Handler", (_Handler,), attributes)
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}/v1", requests
    finally:
        server.shutdown()
        server.server_close()
