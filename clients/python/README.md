# buildaharness-memory (Python)

A client for the [`@buildaharness/memory`](../../packages/memory/README.md) server. Standard library only, Python 3.9+.
Not published to PyPI yet; install it from a checkout:

```bash
pip install ./clients/python
```

```python
from buildaharness_memory import MemoryClient

memory = MemoryClient("http://127.0.0.1:8787", HOST_TOKEN)
block = memory.build_context(question, filters={"userId": "alice", "runId": thread_id})   # put into your prompt
memory.add(turn, userId="alice", runId=thread_id)                                          # after replying
memory.end_conversation(thread_id, userId="alice")
```

## LangChain agents

```bash
pip install "./clients/python[langchain]"
```

```python
from langchain.agents import create_agent
from buildaharness_memory.langchain import MemoryMiddleware

agent = create_agent(model, tools, middleware=[MemoryMiddleware(memory, user_id="alice", run_id=thread_id)])
```

Before each model call it adds what is remembered to the system prompt (not to the agent's state); after the run it
saves the message and the reply; each tool call is recorded with how it ended. It needs a host token, and if the server
is down the agent carries on without memory.
