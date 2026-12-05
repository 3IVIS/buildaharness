"""A local OpenAI-compatible endpoint that answers from the rules of a behaviour case (the test kit's `model` list).

The rules mean what they mean in packages/runtime/src/testkit/scripted-model.ts: the first rule whose `when` holds
answers, `replies` are used one each, `fail` makes the call fail, and a call no rule answers is recorded and refused.
Every chat request is recorded in the form the kit compares: all system messages, the last user message, temperature
and max tokens.
"""

from __future__ import annotations

import json
import threading
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def _text(content: object) -> str:
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(part.get("text", "") for part in content if isinstance(part, dict))
    return ""


def observe(body: dict) -> dict:
    messages = [
        {"role": "system" if m.get("role") == "developer" else m.get("role"), "content": _text(m.get("content"))}
        for m in body.get("messages", [])
    ]
    seen = {
        "system": "\n\n".join(m["content"] for m in messages if m["role"] == "system"),
        "user": next((m["content"] for m in reversed(messages) if m["role"] == "user"), ""),
    }
    max_tokens = body.get("max_tokens", body.get("max_completion_tokens"))
    if isinstance(body.get("temperature"), (int, float)):
        seen["temperature"] = body["temperature"]
    if isinstance(max_tokens, int):
        seen["maxTokens"] = max_tokens
    return seen


def _all(text: str, wanted: str | list[str] | None) -> bool:
    if wanted is None:
        return True
    return all(part in text for part in ([wanted] if isinstance(wanted, str) else wanted))


def _matches(when: dict, seen: dict, body: dict) -> bool:
    tools = [t.get("function", {}).get("name") for t in body.get("tools") or []]
    after_tool = any(m.get("role") == "tool" for m in body.get("messages", []))
    return (
        _all(seen["system"], when.get("system"))
        and _all(seen["user"], when.get("user"))
        and ("tool" not in when or when["tool"] in tools)
        and ("afterTool" not in when or when["afterTool"] == after_tool)
    )


class Rules:
    def __init__(self, rules: list[dict]) -> None:
        self.rules = rules
        self.used = [0] * len(rules)
        self.calls: list[dict] = []
        self.unmatched: list[dict] = []
        self.lock = threading.Lock()

    def answer(self, body: dict) -> dict | str | None:
        seen = observe(body)
        with self.lock:
            self.calls.append(seen)
            for i, rule in enumerate(self.rules):
                if not _matches(rule.get("when", {}), seen, body):
                    continue
                if "replies" not in rule:
                    return rule["reply"]
                if self.used[i] < len(rule["replies"]):
                    self.used[i] += 1
                    return rule["replies"][self.used[i] - 1]
            self.unmatched.append(seen)
            return None


class _Handler(BaseHTTPRequestHandler):
    rules: Rules

    def log_message(self, *args: object) -> None:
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
        if not self.path.endswith("/chat/completions"):
            return self._json(404, {"error": {"message": f"the case model does not serve {self.path}"}})
        reply = self.rules.answer(body)
        if reply is None:
            return self._json(400, {"error": {"message": "scripted model: no rule answers this call"}})
        if isinstance(reply, dict) and reply.get("fail") is not None:
            return self._json(400, {"error": {"message": str(reply["fail"])}})
        if isinstance(reply, dict):
            content = json.dumps(reply["json"]) if "json" in reply else reply.get("content", "")
        else:
            content = reply
        model = body.get("model", "scripted")
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        base = {"id": "chatcmpl-case", "created": 0, "model": model}
        message = {"role": "assistant", "content": content}
        if not body.get("stream"):
            choice = {"index": 0, "message": message, "finish_reason": "stop", "logprobs": None}
            return self._json(200, {**base, "object": "chat.completion", "choices": [choice], "usage": usage})
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        for delta, finish in ((message, None), ({}, "stop")):
            choices = [{"index": 0, "delta": delta, "finish_reason": finish}]
            chunk = {**base, "object": "chat.completion.chunk", "choices": choices}
            self.wfile.write(f"data: {json.dumps(chunk)}\n\n".encode())
        self.wfile.write(b"data: [DONE]\n\n")


@contextmanager
def case_model(rules: list[dict]):
    """Yields (base_url, Rules). Rules.calls and Rules.unmatched fill as the exported code asks."""
    state = Rules(rules)
    server = ThreadingHTTPServer(("127.0.0.1", 0), type("Handler", (_Handler,), {"rules": state}))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_address[1]}/v1", state
    finally:
        server.shutdown()
        server.server_close()
