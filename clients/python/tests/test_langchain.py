import asyncio

import pytest

langchain = pytest.importorskip("langchain")

from langchain.agents import create_agent  # noqa: E402
from langchain_core.language_models.fake_chat_models import GenericFakeChatModel  # noqa: E402
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage  # noqa: E402
from langchain_core.tools import tool  # noqa: E402

from buildaharness_memory import MemoryClient  # noqa: E402
from buildaharness_memory.langchain import MemoryMiddleware  # noqa: E402


class Scripted(GenericFakeChatModel):
    """Answers from a script and keeps what it was shown."""

    seen: list = []

    def bind_tools(self, tools, **kwargs):
        return self

    def _generate(self, messages, *args, **kwargs):
        self.seen.append(messages)
        return super()._generate(messages, *args, **kwargs)


@tool
def lookup(q: str) -> str:
    """Look something up."""
    return "found " + q


def agent_for(host, run_id, answers, errors=None):
    model = Scripted(messages=iter(answers), seen=[])
    middleware = MemoryMiddleware(host, user_id="alice", run_id=run_id, on_error=errors.append if errors is not None else None)
    return model, create_agent(model, [lookup], system_prompt="Be brief.", middleware=[middleware])


def test_recalls_saves_once_and_records_the_tool(server):
    host, _ = server
    host.add("My invoice number is INV-7", userId="alice", runId="before", facts=[{"claim": "invoice number is INV-7"}])
    model, agent = agent_for(host, "now", [
        AIMessage(content="", tool_calls=[{"name": "lookup", "args": {"q": "x"}, "id": "call-1"}]),
        AIMessage(content="It is INV-7."),
    ])
    out = agent.invoke({"messages": [HumanMessage(content="invoice number?")]})

    assert all(isinstance(m[0], SystemMessage) and "Be brief." in m[0].content and "INV-7" in m[0].content for m in model.seen)
    assert not any(isinstance(m, SystemMessage) for m in out["messages"])
    line = host.timeline("alice", runId="now")["results"]
    said = [(e["role"], e["text"]) for e in line if e["kind"] == "message"]
    assert said == [("user", "invoice number?"), ("assistant", "It is INV-7.")]
    assert [(e["tool"], e["outcome"]) for e in line if e["kind"] == "action"] == [("lookup", "succeeded")]


def test_works_async(server):
    host, _ = server
    _, agent = agent_for(host, "async", [AIMessage(content="hello to you")])
    asyncio.run(agent.ainvoke({"messages": [HumanMessage(content="hello")]}))
    assert [m["text"] for m in host.timeline("alice", runId="async")["results"]] == ["hello", "hello to you"]


def test_carries_on_without_the_server(server):
    errors = []
    _, agent = agent_for(MemoryClient("http://127.0.0.1:1", "nope", timeout=1), "down", [AIMessage(content="still here")], errors)
    assert agent.invoke({"messages": [HumanMessage(content="hi")]})["messages"][-1].content == "still here"
    assert errors
