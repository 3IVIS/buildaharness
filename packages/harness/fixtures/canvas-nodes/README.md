# Harness canvas nodes: Python-captured fixtures

`canvas-nodes.json`: 116 cases, each the behaviour of one harness canvas node (or the action gate) as the Python text
the compiler writes for it runs on Python harness state: the starting state (`expected.init_state`), the flow state
read, what the node returned (`flow_state_update`), the values left in its scope (`locals`), the harness structures it
changed (`state`), or that it raised (`error`) or halted (`halt`). `src/canvas-nodes/canvas-nodes.test.ts` replays
every case with the TypeScript functions.

Regenerate (Python 3.12, `adapter/` importable, `packages/compiler` built):

    node packages/harness/fixtures/canvas-nodes/regenerate.mjs

`--check` compares the SHA-256 of each case's Python text with the file and needs no Python. `cases.mjs` lists the cases,
`run_py_canvas_nodes.py` runs them. Instants made while a node ran are written as `<now>`, generated ids as `<uuid>` and
`<belief-id>`; both languages project values the same way before comparing (rounded to 9 places, sets as sorted lists).
