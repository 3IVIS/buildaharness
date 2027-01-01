"""Middleware for LangChain agents (``create_agent``): recall before the model is called, save what was said after, and
record what the tools did. It only calls the server, so screening and approval apply. Needs a **host** token."""

from __future__ import annotations

import asyncio
from typing import Any, Callable, Dict, Optional

from langchain.agents.middleware import AgentMiddleware
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage, ToolMessage

from . import MemoryClient

__all__ = ["MemoryMiddleware"]


def _text(message: Any) -> str:
    content = message.content
    if isinstance(content, str):
        return content
    return "\n".join(part if isinstance(part, str) else part.get("text", "") for part in content).strip()


def _last(messages: Any, kind: type) -> Any:
    return next((m for m in reversed(messages) if isinstance(m, kind) and _text(m)), None)


class MemoryMiddleware(AgentMiddleware):
    """``user_id`` and ``run_id`` (the conversation) are set by your code; the model cannot choose them."""

    def __init__(self, client: MemoryClient, user_id: str, run_id: str, project: Optional[str] = None,
                 on_error: Optional[Callable[[Exception], None]] = None) -> None:
        super().__init__()
        self._client = client
        self._user = user_id
        self._run = run_id
        self._project = project
        self._on_error = on_error
        self._recalled: Dict[str, str] = {}

    def _safely(self, call: Callable[[], Any]) -> Any:
        """Memory never breaks the agent."""
        try:
            return call()
        except Exception as error:  # noqa: BLE001
            if self._on_error:
                self._on_error(error)
            return None

    def _block(self, query: str) -> str:
        if query not in self._recalled:
            block = self._safely(lambda: self._client.build_context(query, {"userId": self._user, "runId": self._run}, self._project))
            self._recalled = {query: block or ""}
        return self._recalled[query]

    def _with_memory(self, request: Any) -> Any:
        said = _last(request.messages, HumanMessage)
        block = self._block(_text(said)) if said else ""
        if not block:
            return request
        # Only for this call: it is not kept in the agent's state.
        before = _text(request.system_message) + "\n\n" if request.system_message else ""
        return request.override(system_message=SystemMessage(content=before + block))

    def wrap_model_call(self, request: Any, handler: Callable[[Any], Any]) -> Any:
        return handler(self._with_memory(request))

    async def awrap_model_call(self, request: Any, handler: Callable[[Any], Any]) -> Any:
        return await handler(await asyncio.to_thread(self._with_memory, request))

    def _record(self, request: Any, outcome: str, result: str) -> None:
        call = request.tool_call
        self._safely(lambda: self._client.record_action(self._user, {
            "id": f"{self._run}.{call['id']}" if call.get("id") else None,
            "tool": call["name"],
            "summary": f"{call['name']}: {outcome}",
            "args": call.get("args"),
            "result": result,
            "outcome": outcome,
            "observedBy": "runtime",
        }, runId=self._run))

    @staticmethod
    def _outcome(answer: Any) -> "tuple[str, str]":
        if isinstance(answer, ToolMessage):
            return ("failed" if answer.status == "error" else "succeeded"), _text(answer)
        return "unknown", ""

    def wrap_tool_call(self, request: Any, handler: Callable[[Any], Any]) -> Any:
        try:
            answer = handler(request)
        except Exception as error:
            self._record(request, "failed", str(error))
            raise
        self._record(request, *self._outcome(answer))
        return answer

    async def awrap_tool_call(self, request: Any, handler: Callable[[Any], Any]) -> Any:
        try:
            answer = await handler(request)
        except Exception as error:
            await asyncio.to_thread(self._record, request, "failed", str(error))
            raise
        await asyncio.to_thread(self._record, request, *self._outcome(answer))
        return answer

    def _save(self, state: Any) -> None:
        messages = state["messages"]
        said = _last(messages, HumanMessage)
        if not said:
            return
        # Only a reply that came after what was said.
        reply = _last(messages[messages.index(said) + 1:], AIMessage)
        turn = [{"role": "user", "content": _text(said), "id": f"{self._run}.{said.id}" if said.id else None}]
        if reply:
            turn.append({"role": "assistant", "content": _text(reply), "id": f"{self._run}.{reply.id}" if reply.id else None})
        turn = [{k: v for k, v in message.items() if v is not None} for message in turn]
        self._safely(lambda: self._client.add(turn, userId=self._user, runId=self._run, project=self._project))

    def after_agent(self, state: Any, runtime: Any) -> None:
        self._save(state)

    async def aafter_agent(self, state: Any, runtime: Any) -> None:
        await asyncio.to_thread(self._save, state)
