# Harness canvas nodes: Python-captured fixtures (frozen)

`canvas-nodes.json`: 116 cases, each the behaviour of one harness canvas node (or the action gate) as the Python text
the compiler used to write for it ran on Python harness state: the starting state (`expected.init_state`), the flow
state read, what the node returned (`flow_state_update`), the values left in its scope (`locals`), the harness
structures it changed (`state`), or that it raised (`error`) or halted (`halt`). `src/canvas-nodes/canvas-nodes.test.ts`
replays every case with the TypeScript functions, and `adapter/tests/test_harness_service_mode.py` replays them through
the node service.

**Frozen on 2026-12-10**, when local mode was retired and the Python harness modules the capture ran on were deleted
(`regenerate.mjs`, `run_py_canvas_nodes.py` and `cases.mjs` went with them). The file can no longer be regenerated from
Python, ever: a change of node behaviour is a hand-reviewed edit of the affected case. Instants made while a node ran are
written as `<now>`, generated ids as `<uuid>` and `<belief-id>`; both sides project values the same way before comparing
(rounded to 9 places, sets as sorted lists).
