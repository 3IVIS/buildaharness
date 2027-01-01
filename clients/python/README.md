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
