# @buildaharness/compiler (private)

Compiles a FlowSpec to framework code, in TypeScript. It replaces `adapter/*_adapter.py` one framework at a time;
until a framework's Python compiler is deleted, the API still uses the Python one.

Entry points: `compileSpec(spec, runtime)` (validate, check capabilities, compile) and the command
`buildaharness-compile`, which reads `{"spec", "runtime"}` on stdin and writes one JSON reply. `validateSpec` is the
port of `adapter/validate.py`.

| Framework | TypeScript | Used by the API |
|---|---|---|
| Mastra | `src/mastra.ts` (`compileMastra`) | not yet |
| LangGraph | `src/langgraph.ts` (`compileLangGraph`) | not yet |
| CrewAI | `src/crewai.ts` (`compileCrewAI`) | not yet |
| Microsoft Agent Framework | `src/maf.ts` (`compileMaf`; plugin tool bodies are an argument) | not yet |

Every compiler first runs `checkShape` and `prepareForCodegen` (`codegen-guard.ts`, the twin of
`adapter/codegen_guard.py`): flow values are written into code that gets executed.

`*.golden.test.ts` requires the output to equal what the Python compiler generated for every flow in `flows/` and
`adapter/tests/exports/flows/`.

Intended differences from Python:

- Input the compiler cannot read (a node without a string `id` and `type`, a non-object where one belongs) raises
  `SpecError`. Python raised an arbitrary error for most of these and accepted a few, such as a numeric node id.
- A whole-number float such as `1.0` prints as `1`; JSON numbers carry no such distinction here. Very small or very
  large numbers may be spelled differently (`1e-05` / `0.00001`).
- Object keys that look like integers (`"1"`) are visited first, as JavaScript orders them.
- Characters added to Unicode after Python 3.12's version may be written literally where Python escaped them.
