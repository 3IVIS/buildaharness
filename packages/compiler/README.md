# @buildaharness/compiler (private)

Compiles a FlowSpec to framework code, in TypeScript. The API uses it for all four frameworks:
`adapter/compiler.py` runs the bundled command line (`dist/buildaharness-compile.mjs`, rebuilt with
`npm run bundle`). Validation, the capability check and prompt resolution still happen in the API.

Entry points: `compileSpec(spec, runtime)` (validate, check capabilities, compile) and the command
`buildaharness-compile`, which reads `{"spec", "runtime"}` on stdin and writes one JSON reply. `validateSpec` is the
port of `adapter/validate.py`, which the API still uses. The API asks for `codegen_only`, and `{"batch": [...]}`
compiles many specs in one process.

| Framework | TypeScript |
|---|---|
| Mastra | `src/mastra.ts` (`compileMastra`) |
| LangGraph | `src/langgraph.ts` (`compileLangGraph`) |
| CrewAI | `src/crewai.ts` (`compileCrewAI`) |
| Microsoft Agent Framework | `src/maf.ts` (`compileMaf`; plugin tool bodies are an argument) |

Every compiler first runs `checkShape` and `prepareForCodegen` (`codegen-guard.ts`, the twin of
`adapter/codegen_guard.py`, which the API's validator uses): flow values are written into code that gets executed.

`*.golden.test.ts` requires the output to equal the golden files for every flow in `flows/` and
`adapter/tests/exports/flows/`. `UPDATE_GOLDENS=1 pytest adapter/tests/test_export_golden.py` rewrites them.

Differences from the Python compilers this replaced (deleted 2026-11-29), kept on purpose:

- Input the compiler cannot read (a node without a string `id` and `type`, a non-object where one belongs) raises
  `SpecError`. Python raised an arbitrary error for most of these and accepted a few, such as a numeric node id.
- A whole-number float such as `1.0` prints as `1`; JSON numbers carry no such distinction here. Very small or very
  large numbers may be spelled differently (`1e-05` / `0.00001`).
- Object keys that look like integers (`"1"`) are visited first, as JavaScript orders them.
- Characters added to Unicode after Python 3.12's version may be written literally where Python escaped them.

## Faults of the old compilers fixed since

Each changes generated code, and the golden files with it.

- A model call with `fail_branch` produced Python that did not parse (LangGraph, Microsoft Agent Framework).
- A text over several lines was indented inside its string, so the model received other text than written (LangGraph,
  Microsoft Agent Framework). Such a text is now written on one line, escaped.
- A state field or output key that is not a Python name (`my-field`, `class`) produced a class that did not parse
  (LangGraph). Such a state type is now declared with `TypedDict(...)`.
- Conditions were translated by search and replace, so `!`, `not`, `contains`, `true` and `false` came out wrong or
  not at all, and text inside quotes was rewritten (all four). They are now parsed once (`expression.ts`) and written
  per language. A path on its own with neither `op` nor `value` is true when the value is.

Open:

- Nothing reads `fail_target`, so after the last attempt the error is raised and the target node does not run.
- The generated Python cannot look up a list index (`$.state.items[0]` reads as missing).
- `<`, `>` and the like inside a compound LangGraph or Microsoft expression raise when the value is missing.
