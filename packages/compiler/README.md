# @buildaharness/compiler (private)

Compiles a FlowSpec to framework code, in TypeScript. It replaces `adapter/*_adapter.py` one framework at a time;
until a framework's Python compiler is deleted, the API still uses the Python one.

| Framework | TypeScript | Used by the API |
|---|---|---|
| Mastra | `src/mastra.ts` | not yet |
| LangGraph, CrewAI, Microsoft Agent Framework | not yet | Python |

`*.golden.test.ts` requires the output to equal what the Python compiler generated for every flow in `flows/` and
`adapter/tests/exports/flows/`.

Intended differences from Python:

- Input the compiler cannot read (a node without a string `id` and `type`, a non-object where one belongs) raises
  `SpecError`. Python raised an arbitrary error for most of these and accepted a few, such as a numeric node id.
- A whole-number float such as `1.0` prints as `1`; JSON numbers carry no such distinction here.
