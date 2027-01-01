"""Client for the @buildaharness/memory server. Standard library only; no logic of its own."""

from __future__ import annotations

import json
from typing import Any, Dict, List, Optional, Union
from urllib.error import HTTPError
from urllib.parse import quote, urlencode
from urllib.request import Request, urlopen

__all__ = ["MemoryClient", "MemoryServerError"]

Json = Dict[str, Any]


class MemoryServerError(Exception):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"{status}: {message}")
        self.status = status


def _given(values: Json) -> Json:
    return {key: value for key, value in values.items() if value is not None}


class MemoryClient:
    """Method names follow Python style; the fields of what comes back are the server's."""

    def __init__(self, url: str, token: str, timeout: float = 30.0) -> None:
        self._url = url.rstrip("/")
        self._token = token
        self._timeout = timeout

    def _call(self, method: str, path: str, query: Optional[Json] = None, body: Optional[Json] = None) -> Any:
        if query:
            path = f"{path}?{urlencode(_given(query))}"
        request = Request(
            self._url + path,
            method=method,
            data=None if body is None else json.dumps(_given(body)).encode(),
            headers={"authorization": f"Bearer {self._token}", "content-type": "application/json"},
        )
        try:
            with urlopen(request, timeout=self._timeout) as response:
                return json.loads(response.read())
        except HTTPError as error:
            try:
                message = json.loads(error.read()).get("error", error.reason)
            except ValueError:
                message = error.reason
            raise MemoryServerError(error.code, str(message)) from None

    # what was said
    def add(self, messages: Union[str, List[Json]], userId: str, runId: Optional[str] = None, extract: Optional[str] = None,
            project: Optional[str] = None, facts: Optional[List[Json]] = None, infer: Optional[bool] = None,
            metadata: Optional[Json] = None, expirationDate: Optional[str] = None) -> Json:
        """With a host token. `extract="now"` reads the messages into memories before returning; `infer=False` keeps
        each user message word for word."""
        said = {"text": messages} if isinstance(messages, str) else {"messages": messages}
        return self._call("POST", "/v1/memories", body={**said, "userId": userId, "runId": runId, "extract": extract, "project": project, "facts": facts,
                                                     "infer": infer, "metadata": metadata, "expirationDate": expirationDate})

    def propose(self, text: str, userId: str, runId: Optional[str] = None) -> Json:
        """With an agent token: something the agent suggests remembering. It waits for the person."""
        return self._call("POST", "/v1/memories", body={"text": text, "userId": userId, "runId": runId})

    def end_conversation(self, run_id: str, userId: str) -> Json:
        return self._call("POST", f"/v1/conversations/{quote(run_id, safe='')}/end", body={"userId": userId})

    # recall
    def build_context(self, query: str, filters: Json, project: Optional[str] = None, budget_chars: Optional[int] = None) -> str:
        """The block to put into a prompt; empty when nothing bears on the query."""
        return self._call("POST", "/v1/context", body={"query": query, "filters": filters, "project": project, "budgetChars": budget_chars})["text"]

    def search(self, query: str, filters: Json, since: Optional[str] = None, until: Optional[str] = None, top_k: Optional[int] = None) -> Json:
        return self._call("POST", "/v1/memories/search", body={"query": query, "filters": filters, "since": since, "until": until, "topK": top_k})

    # memories
    def get_all(self, userId: str, status: Optional[str] = None, limit: Optional[int] = None, cursor: Optional[str] = None) -> Json:
        return self._call("GET", "/v1/memories", {"userId": userId, "status": status, "limit": limit, "cursor": cursor})

    def get(self, memory_id: str, userId: str) -> Json:
        return self._call("GET", f"/v1/memories/{quote(memory_id, safe='')}", {"userId": userId})

    def why(self, memory_id: str, userId: str) -> Json:
        return self._call("GET", f"/v1/memories/{quote(memory_id, safe='')}/why", {"userId": userId})

    def history(self, memory_id: str, userId: str) -> List[Json]:
        return self._call("GET", f"/v1/memories/{quote(memory_id, safe='')}/history", {"userId": userId})["results"]

    # what only the person may do (host token)
    def pending(self, userId: str, limit: Optional[int] = None, cursor: Optional[str] = None) -> Json:
        return self._call("GET", "/v1/pending", {"userId": userId, "limit": limit, "cursor": cursor})

    def confirm(self, memory_id: str, userId: str) -> Json:
        return self._call("POST", f"/v1/pending/{quote(memory_id, safe='')}/confirm", body={"userId": userId})

    def reject(self, memory_id: str, userId: str) -> None:
        self._call("POST", f"/v1/pending/{quote(memory_id, safe='')}/reject", body={"userId": userId})

    def update(self, memory_id: str, userId: str, memory: str) -> Json:
        return self._call("PATCH", f"/v1/memories/{quote(memory_id, safe='')}", {"userId": userId}, {"memory": memory})

    def delete(self, memory_id: str, userId: str, erase: bool = False) -> None:
        self._call("DELETE", f"/v1/memories/{quote(memory_id, safe='')}", {"userId": userId, "erase": "true" if erase else None})

    def forget_matching(self, topic: str, userId: str, dry_run: bool = True, erase: bool = False) -> Json:
        """Everything about a topic. Only lists it unless ``dry_run=False``."""
        return self._call("POST", "/v1/forget", body={"topic": topic, "userId": userId, "dryRun": dry_run, "erase": erase})

    def open_questions(self, topic: str, userId: str, runId: Optional[str] = None) -> List[Json]:
        return self._call("POST", "/v1/questions", body={"topic": topic, "userId": userId, "runId": runId})["results"]

    def answer(self, memory_id: str, reply: str, userId: str) -> str:
        return self._call("POST", f"/v1/questions/{quote(memory_id, safe='')}/answer", body={"userId": userId, "reply": reply})["answer"]

    # actions and the record
    def record_action(self, userId: str, action: Json, runId: Optional[str] = None) -> Json:
        return self._call("POST", "/v1/actions", body={"userId": userId, "runId": runId, "action": action})

    def actions(self, userId: str, query: Optional[str] = None, limit: Optional[int] = None, cursor: Optional[str] = None) -> Json:
        return self._call("GET", "/v1/actions", {"userId": userId, "query": query, "limit": limit, "cursor": cursor})

    def timeline(self, userId: str, runId: Optional[str] = None, limit: Optional[int] = None, cursor: Optional[str] = None) -> Json:
        return self._call("GET", "/v1/timeline", {"userId": userId, "runId": runId, "limit": limit, "cursor": cursor})

    def export(self, userId: str, limit: Optional[int] = None, cursor: Optional[str] = None) -> Json:
        return self._call("GET", "/v1/export", {"userId": userId, "limit": limit, "cursor": cursor})
