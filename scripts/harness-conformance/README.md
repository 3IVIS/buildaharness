# TS/Python harness conformance runner (T10)

A narrow, standalone cross-language conformance check between
`@buildaharness/harness` (TS) and `adapter/harness/*.py` (Python) — the two
independent hand-written reimplementations of the 11-layer harness that,
per the gap-coverage review's §8, share only a mirrored JSON state-shape
convention and (via `spec/harness-core.json`, Phase C1) a generated set of
decision constants — but no shared algorithm and, until now, no shared
test suite.

Eight comparators exist today (all wired into `.github/workflows/ci.yml`); the
table below lists them:

- **`resolveControlState()` / `resolve_control_state()`** — the five-tier
  control-state resolver. Fixtures in `fixtures/`, runner pair
  `run-ts.mts` / `run_py.py`, diff via `compare.mjs`. Byte-identical
  `ControlState` output on both runtimes.
- **`verify()` / `verify.ts`** — the nine-layer verification-layer runner.
  Fixtures in `fixtures-verify/`, runner pair
  `run-ts-verify.mts` / `run_py_verify.py`, diff via `compare-verify.mjs`.
  See "VERIFY-EQUIVALENCE CONTRACT" below — a deliberately narrower
  contract (layer *status*, not `detail` prose) that has surfaced (and now resolved) two
  tracked divergences.

| Comparator | Fixtures | What it pins |
|---|---|---|
| `compare.mjs` | 53 | `resolveControlState()` (byte-identical `ControlState`) |
| `compare-verify.mjs` | 25 | `verify()` layer status projection |
| `compare-ask-question.mjs` | 49 | the generic ask-question mechanism |
| `compare-supervisor.mjs` | 20 | Trajectory Supervisor directive/digest serialisation and coercion |
| ~~`compare-checkpoint.mjs`~~, ~~`compare-runtime.mjs`~~ (deleted 2026-12-10, retiring local mode) | 3 checks, 71 scenarios | the Python `HarnessRuntime` is gone; now only `check-goldens.mjs runtime checkpoint` (TypeScript against the frozen Python output) |
| `compare-nodes.mjs` | 69 live + 38 frozen-only | per-node post-state (diagnostics, risk, VOI, hypotheses, contradictions, ...) |
| ~~`compare-memory.mjs`~~ (deleted 2026-12-09) | 40 (2 tracked) | the agent-memory port; now only `check-goldens.mjs memory` (TypeScript against the frozen Python output in `goldens-memory/`) |

Extending this pattern (new fixtures + a `run-ts*`/`run_py*` pair) to
another harness node file is the natural way to grow coverage
incrementally. All comparators need `node_modules` (`npm ci`), `npx tsx`
and Python 3.12 with the adapter dependencies.

## The named equivalence contract

**RESOLVER-EQUIVALENCE CONTRACT.** The `fixtures/*.json` set in this
directory *is* the equivalence contract for the five-tier control-state
resolver. `resolve_control_state()` (`adapter/harness/control_state.py`)
and `resolveControlState()`
(`packages/harness/src/nodes/resolve-control-state.ts`) are hand-mirrored
reimplementations of the same ~150-line algorithm; the fixture set is the
executable definition of "the same".

Therefore:

1. **A change to the resolver algorithm on either side that ships without
   fixtures proving the other side still produces identical `ControlState`
   output must not merge.** A PR that edits `control_state.py`'s or
   `resolve-control-state.ts`'s tier logic, deadlock detection, estimate
   pools, or note formatting is incomplete until (a) the matching change
   lands on the other runtime, (b) `node scripts/harness-conformance/compare.mjs`
   reports every fixture `PASS` with `0 untracked`, and (c) the goldens
   (`goldens/*.json`) are regenerated in the same PR if behaviour changed
   (`node scripts/harness-conformance/gen-goldens.mjs --write`).
2. **New resolver behaviour requires a new fixture that pins it** — on
   both runtimes at once — before the behaviour is considered shipped.
3. **A genuine, intentional divergence** is recorded in
   `known-discrepancies.json` with a reason (a human still owns resolving
   it); it is *not* a licence to leave `compare.mjs` red.

This contract is enforced three ways:

- `compare.mjs` — cross-language diff, the source of truth for "TS ==
  Python" (needs both toolchains; slow). Wired into CI
  (`.github/workflows/ci.yml`, "Harness TS/Python conformance") as the
  regression gate.
- `adapter/tests/test_harness_conformance_gate.py` — **INV-13**, Python
  side: every fixture, run through `resolve_control_state()`, asserted
  equal to its golden. Fails in a plain `pytest` run; runs in CI as part
  of `adapter && pytest tests/`.
- `packages/harness/src/nodes/conformance-gate.test.ts` — **INV-13**, TS
  side: every fixture, run through `resolveControlState()`, asserted equal
  to the *same* golden. Fails in a plain `vitest` / `npm test` run in
  `packages/harness`.

Because `compare.mjs` proves TS output equals Python output for every
committed fixture, a single golden set (captured from the Python resolver)
is valid for both in-suite gates. A one-side drift then fails that side's
unit run even when the cross-language runner isn't invoked.

## Frozen goldens (checked without Python)

Every comparator above also has a **frozen** form: the committed PYTHON output for each fixture, so the TypeScript
runners can be checked with no Python installed. The live `compare*.mjs` steps are unchanged; this runs beside them.

| Comparator | Goldens | Count |
|---|---|---|
| `compare.mjs` | `goldens/<id>.json` (also the INV-13 pytest/vitest gates) | 53 |
| `compare-verify.mjs` | `goldens-verify/` | 25 |
| `compare-ask-question.mjs` | `goldens-ask-question/` | 49 |
| `compare-supervisor.mjs` | `goldens-supervisor/` | 20 |
| _(frozen)_ `compare-runtime.mjs` was deleted with the Python runtime | `goldens-runtime/` (random `rebuilt-task-N-xxxx` suffixes normalised; the last Python output, never regenerated) | 71 |
| `compare-nodes.mjs` | `goldens-nodes/<fixture>.json` (the Python run is one process; its map is split per fixture; the 38 fixtures of `estimate_risk`, `estimate_voi`, `merge_world_models`, `reconcile_parallel_branches` and `learn_from_journal` have no live Python side since 2026-12-10: `run_py_nodes.py` skips them and their goldens are frozen) | 107 |
| _(frozen)_ `compare-memory.mjs` was deleted with the Python memory twin | `goldens-memory/` (`{ steps, final }` only; the last Python output, never regenerated) | 40 |
| _(frozen)_ `compare-checkpoint.mjs` was deleted with the Python runtime | `goldens-checkpoint/`: `py-baseline.json` plus two checkpoints written by Python (`py-pause-proposal.json`, `py-pause-iteration.json`); never regenerated | 3 |

- **CI / local check, no Python:** `node scripts/harness-conformance/check-goldens.mjs [--only=<set>]`
  (sets: `resolver verify ask-question supervisor runtime memory nodes checkpoint`). It runs each TS runner and
  compares with the same rules as the live comparator (resolver/verify: byte-equal JSON; ask-question/supervisor/memory:
  keys deep-sorted; runtime: normalised diff; memory: also each fixture's own `expected`/`mustNotContain` oracle). A
  fixture in `known-discrepancies-*.json` is reported as tracked (exit 0); anything else, a missing golden or an orphan
  golden exits 1. Checkpoints: the baseline of an uninterrupted TS run must equal the Python baseline, and each frozen
  Python-written checkpoint must resume in TS to that same outcome. The memory set needs `packages/aielia`'s
  dependencies built first (`npm run build:harness && npm run build:runtime`), as the live memory step does.
- **Frozen sets cannot be regenerated, ever (2026-12-10):** `goldens-runtime/`, `goldens-checkpoint/`, `goldens-memory/` and the node goldens of the five retired Python nodes are the LAST Python output. The Python code that wrote them is deleted; a change of TypeScript behaviour is a hand-reviewed edit of the affected fixture and golden.
- **Regenerate the sets that still have a Python side (`resolver verify ask-question supervisor nodes`; needs Python 3.12 + adapter deps, `PYTHON=<interpreter>` to override):**
  `node scripts/harness-conformance/gen-goldens.mjs --write` (or `--only=<set>`); without `--write` it re-runs Python and
  reports STALE/MISSING/ORPHAN goldens. Only do this when behaviour changed on purpose and the live comparators are
  green (the INV-13 rule above); review the diff of the goldens like code. The two checkpoint files hold wall-clock
  timestamps and random id suffixes, so the check mode compares them with those masked and `--write` only rewrites them
  when something else changed.
- **Not frozen:** the TS-written-checkpoint -> Python-resume direction (it exercises the Python reader, which is what is
  being retired) and the TS-vs-Python diff itself; both stay live-only.
- Goldens contain no absolute paths. Shared code for both scripts: `golden-kinds.mjs`.

## Usage

```bash
node scripts/harness-conformance/compare.mjs        # cross-language diff (CI regression gate)
node scripts/harness-conformance/gen-goldens.mjs    # --check goldens are current (default)
```

For each `fixtures/*.json`, `compare.mjs` feeds the same input to both
languages' own implementation (via `npx tsx run-ts.mts <fixture>` and
`python3.12 run_py.py <fixture>`), serializes both outputs to the shared
`ControlState` JSON shape, and diffs them.

- A fixture whose outputs match on both sides: `PASS`.
- A fixture listed in `known-discrepancies.json`: `DISCREPANCY (tracked)` —
  a real, already-identified divergence a human still needs to resolve,
  but not a regression. Exit code stays 0. **`known-discrepancies.json` is
  currently empty (`{}`) — the two `dep_class_gap` divergences it tracked
  were resolved in Phase C1 (see below).**
- Any other mismatch: `MISMATCH (untracked!)` — a new divergence. Exit
  code 1 — this is the regression gate.

### Goldens and how to regenerate them

`goldens/<fixture-id>.json` holds the expected serialized `ControlState`
for each fixture — one golden per fixture, same id. They are the **Python
resolver's own output**, captured by `gen-goldens.mjs`, and are valid for
the TS gate too only because `compare.mjs` proves the two runtimes agree.

Regenerate **only** when the resolver algorithm legitimately changed and
both runtimes were updated in lockstep:

```bash
node scripts/harness-conformance/compare.mjs            # MUST be all PASS, 0 untracked
node scripts/harness-conformance/gen-goldens.mjs --write # rewrite goldens/*.json
```

A `--write` that is not backed by a green `compare.mjs` run is precisely
the one-side drift INV-13 exists to catch — don't do it to "make the
tests pass". `gen-goldens.mjs` with no flag (`--check`) fails if any
golden is stale, missing, or orphaned.

## Coverage

**53 fixtures (2026-09-05).** Grown from 27 → 53 as ADR-004 Phase C2
residual work. The set now covers:

- **Every one of the 10 sub-dimensions individually below
  `CRITICAL_THRESHOLD`** (the `tier2-block-*` fixtures at 0.15), each
  producing its own single `block_mask` entry with the dimension's
  `DIMENSION_RECOVERY` action class and no deadlock.
- **Every one of the 10 sub-dimensions at BOTH exact threshold
  boundaries** (`boundary-*` + the two pre-existing
  `tier2-boundary-exactly-critical` / `tier3-boundary-exactly-caution`):
  - at exactly `0.2` (`CRITICAL_THRESHOLD`): strict `<` means **no**
    tier-2 block; a non-coverage dim then elevates to `CAUTIOUS` via
    tier-4 (`deficit 0.2 / 0.4 = 0.5 > 0.05`), a coverage dim additionally
    emits its tier-3 `Coverage gap …` note.
  - at exactly `0.4` (`CAUTION_THRESHOLD`): strict `<` on both the tier-3
    check and `compute_elevation_factor` means **nothing** fires →
    `NORMAL`/`ALLOW`.
  - `failure_recurrence` / `oscillation_score` are covered via their
    inverted raw inputs. `boundary-*-critical-float-inversion` pins that
    `1.0 - 0.8` evaluates to `0.19999999999999996` **bit-identically on
    both runtimes** — just below `0.2`, so these two dims *do* block at
    that raw value (the strict `<` is satisfied by the rounding error).
- **Tier-4 proportional elevation with a matched failure pattern** at
  several confidences: `0.25` (elevation factor exactly `0.05`, the strict
  `> 0.05` boundary → stays `NORMAL`), and `0.3 / 0.5 / 0.7 / 0.9` (all
  elevate → `CAUTIOUS`), plus the pre-existing confidence-`1.0` case that
  also exercises Python's `MatchResult.confidence` `@property` alias.
- **Tier-3 coverage gaps**: single gap (`symptom_coverage` only /
  `explanation_coverage` only) and dual gap (both), each with the exact
  per-dimension note text.
- **The two disjoint estimate pools** (`estimates-*`): `risk_estimate`
  from `_RISK_DIMENSIONS`, `confidence_estimate` from
  `_CONFIDENCE_DIMENSIONS`, computed from non-overlapping sub-dimension
  sets.
- **Tier 1**: a `SYSTEM_BREAKING` contradiction dominating otherwise-
  healthy diagnostics; a non-`SYSTEM_BREAKING` contradiction correctly
  *not* firing tier 1.
- **`dep_class_gap_annotation`** (INV-07, advisory-only): canonical
  `dep_class_gap: <annotation>` note format, and empty-string vs. absent
  (both Phase C1 regression fixtures).

Result: **53 PASS, 0 tracked discrepancies, 0 untracked** — the two
resolvers are byte-identical across this whole boundary space.

### On deadlock cycles

`detect_deadlock` / `detectDeadlock` build a recovery-action graph from
`RECOVERY_ACTION_DEPENDENCIES` restricted to *currently-blocked*
dimensions and look for a directed cycle. **A genuine recovery-action
cycle is not reachable through the resolver's public inputs**
(`diagnostics` + `world_model` + `matched_pattern`), because tier-2 only
ever blocks the 10 named sub-dimensions and every sub-dimension's
recovery-dependency chain terminates at `dep_graph_quality` — which is not
itself a sub-dimension and so is never blocked. The only structural
2-cycle in the dependency table (`verification_strength` ⇄
`dep_graph_quality`, via `verification_pass` / `dep_graph_refresh`)
requires `dep_graph_quality` to be in the block mask, which the resolver
never does on its own.

The fixture set therefore pins this with **no-deadlock** cases at
increasing chain length:

- `tier2-block-multi-no-deadlock` — three independent sub-dim blocks, no
  edges between them.
- `tier2-no-deadlock-recovery-chain-len2` — two blocked sub-dims with a
  real recovery-dependency **edge** between them
  (`belief_consistency → verification_strength`); still open (no back
  edge) → `escalation` stays `NONE`.
- `tier2-no-deadlock-recovery-chain-len3` — a 3-hop chain
  (`belief_support → belief_freshness → verification_feasibility →` dead
  end at `dep_graph_quality`) that still does not close.

Constructing a *true* cycle would require feeding `detect_deadlock` a
hand-built `block_mask` containing non-sub-dimension entries — a lower
level than `run-ts.mts` / `run_py.py` expose. The `INV-04` tests in
`adapter/tests/test_harness_invariants.py` cover `detect_deadlock`'s
graph-level behaviour directly on the Python side.

## What the original pass found

Five fixtures (`tier1-system-breaking`, `tier2-blocked-multi-dim`,
`tier3-coverage-gap`, `tier4-elevation-with-matched-pattern`,
`tier5-normal`) prove genuine parity across all five tiers, including a
case (`tier4-elevation-with-matched-pattern`) that specifically confirms
Python's `MatchResult.confidence` `@property` alias (returning
`normalised_confidence`) is correctly read by
`resolve_control_state()`'s `getattr(matched_pattern, "confidence", 0.0)`
— this was suspected to be a dead-code footgun before being read in full
and confirmed otherwise.

Two fixtures surfaced real behavioral drift in `dep_class_gap_annotation`
handling (advisory-only, per INV-07 — neither affects
`permission`/`block_mask`, only `notes[]` content):

- **Note formatting**: TS prefixed the note with `dep_class_gap: `;
  Python appended the raw annotation with no prefix.
- **Empty-string vs. absent**: TS treated an explicit empty-string
  annotation as "no annotation" (truthy check); Python treated it as
  present (`is not None` check) and appended an empty-string note.

**Resolved in Phase C1** (maintainer decision, 2026-09-04: canonical =
prefix + truthy check — align Python to TS). The prefix now comes from one
source (`DEP_CLASS_GAP_NOTE_PREFIX` in `spec/harness-core.json`, generated
into both runtimes), and Python's `_attach_annotation` uses the same
truthy check as `resolve-control-state.ts`. `known-discrepancies.json` is
now empty; `dep-class-gap-notes-format.json` /
`dep-class-gap-empty-string.json` stay as `PASS` regression fixtures.

---

## VERIFY-EQUIVALENCE CONTRACT

The `fixtures-verify/*.json` set *is* the equivalence contract for the
nine-layer verification-layer runner. `verify()`
(`adapter/harness/verification.py`) and `verify()`
(`packages/harness/src/nodes/verify.ts`) are hand-mirrored
reimplementations of the same layer sequence + aggregation.

**This contract is deliberately narrower than the resolver's.** It
compares a *status projection* of `VerificationResult`:

- each of the 9 layers' `status` (`PASS` / `FAIL` / `SKIPPED`),
- `has_critical_failure` (still `any(FAIL)` on both sides),
- `critical_failure_tiers` (the sorted set of `LAYER_TIER`s that
  contributed a FAIL — INV-12),
- `adversarial_passed` (`true` / `false` / `null`).

It does **not** compare each `LayerResult.detail`. That string is
per-implementation human-facing prose — each `verify_*` function's own
docstring owns its wording, and the TS side legitimately says things the
Python side can't (e.g. "no execution boundary in packages/harness"
vs. Python's "no target_path provided"). The plan's scope for this pair
(the internal plan, Phase C2) is
"fixtures covering each layer's PASS / FAIL / SKIPPED and
`has_critical_failure` aggregation" — status, not prose.

Same three rules as the resolver contract otherwise: a `verify()`
algorithm change on either side that ships without fixtures proving the
other side's status projection still matches must not merge; new
behaviour needs a new fixture pinning it on both runtimes; a genuine
intentional divergence goes in `known-discrepancies-verify.json` with a
reason (a human owns resolving it).

### Enforcement

- `compare-verify.mjs` — cross-language diff, the source of truth. Wired
  into CI (`.github/workflows/ci.yml`, "Harness TS/Python conformance").
- No golden/INV-13-style in-suite gate for `verify()` yet — the resolver
  has one (`test_harness_conformance_gate.py` / `conformance-gate.test.ts`)
  because its output is byte-identical; `verify()`'s two tracked
  divergences mean a single golden set isn't valid for both sides today.
  Adding one is natural follow-up once the divergences below are resolved.

### Coverage

**25 fixtures (2026-09-06).** `all-clean-local` (baseline) +
`all-tools-unavailable` (every layer's tool gate), then per layer:

- **syntax** — FAIL on null result; SKIPPED when the linter tool is
  unavailable (gate checked before the null check).
- **unit / integration / goal_correctness** — the always-SKIPPED
  judgment-tier layers, covered by the two baseline fixtures.
- **consistency** — FAIL on an unresolved HIGH contradiction; FAIL on
  SYSTEM_BREAKING; PASS with only LOW+MEDIUM contradictions; SKIPPED with
  no world model.
- **requirements / assumptions** — FAIL when criteria/assumptions are
  stated but no result was produced; SKIPPED when a result exists
  (semantic satisfaction is model-tier).
- **evidence_sufficiency** — FAIL on null store; FAIL local `< 2` items;
  FAIL global `< 5` HIGH/MEDIUM; PASS global with exactly 5 qualifying;
  FAIL global where 6 LOW items yield 0 qualifying.
- **output_contract_partial** — PASS with an empty contract; the two
  tracked divergences below.
- **adversarial pass** — `true` at HIGH risk with no hypotheses; `true`
  with a clean result under an active hypothesis; `false` when the result
  carries an `adversarial_failure` flag; `null` at LOW risk even with an
  active hypothesis.
- **aggregation** — `aggregation-multi-tier-failures-collapse`: five
  simultaneous FAILs across mechanical + environmental tiers →
  `critical_failure_tiers == ['environmental','mechanical']` (N same-tier
  FAILs count once — INV-12).

Result: **25 PASS, 0 tracked discrepancies, 0 untracked** (re-run 2026-10-07).

### What this pass found (resolved)

**`output_contract_partial` used to check different contract fields on each runtime.** TS
`verify_output_contract_partial` → `contractShadowCheck` inspects `outputContract.required_sections`;
Python's `contract_shadow_check` used to inspect `required_interface_fields` + `interface_constraints` and never
looked at `required_sections`. Resolved by making Python follow TS: `contract_shadow_check` now checks
`required_sections` only (a missing key of a dict result → `Missing required field: <section>`), and the fuller
checks (format, interface constraints, validation rules, caller constraints) live in `output_validation()`,
the twin of TS `outputValidation`. `known-discrepancies-verify.json` is now empty; the two
`output-contract-*-only` fixtures stay as regression fixtures.

### Usage

```bash
node scripts/harness-conformance/compare-verify.mjs   # cross-language diff (CI gate)
```

---

## ASK-QUESTION-EQUIVALENCE CONTRACT

The `fixtures-ask-question/*.json` set *is* the equivalence contract for
Q8 of the internal plan — the generic,
Trajectory-Supervisor-independent ask-question mechanism.
`adapter/harness/ask_question.py` + the `AskQuestion`/`AskAnswer`/
`AskResponse`/`SurfaceBlocker` types and helpers in
`adapter/harness/escalation.py` are hand-mirrored by
`packages/harness/src/ask-question.ts` +
`packages/harness/src/nodes/escalate.ts`.

**This contract is deliberately narrower than the resolver's**, same
carve-out as the Trajectory Supervisor pair: it covers only the
deterministic parts — schema validation (`AskQuestion`/`AskAnswer`
construction rules), batching/cap enforcement, the three-tier
`resolve_ask_mode`/`resolveAskMode` INV-29 resolution, `build_ask_blocker`/
`buildAskBlocker`'s degrade-vs-batch decision, and `SurfaceBlocker`
round-tripping. The LLM-authored question *text* itself (Q7's
`budget_exhausted`/`review_failure` sites still draft nothing — they're
templated — but any future model-drafted question content) is out of
scope, same as `compare-supervisor.mjs`'s carve-out.

Each fixture names an `op` (`validate_ask_question`, `make_questions_batch`,
`validate_ask_answer`, `validate_ask_response`, `resolve_ask_mode`,
`build_ask_blocker`, `batch_questions`, `refine_deferred_batch`, or
`surface_blocker_roundtrip`) plus that op's inputs; the runner pair
(`run_py_ask_question.py` / `run-ts-ask-question.mts`) feeds them through
the real primitive on each side and reports either a normalised output
object or `{"threw": true/false}` for the validation ops — the exact
error *message* text is not part of the contract (Python and TS phrase
errors differently), only whether each side agrees an input is valid.

One genuine cross-language gap this pass surfaced and fixed rather than
tracked: `validateAskAnswer` (`packages/harness/src/nodes/escalate.ts`)
had a `switch` over `kind` with no `default` branch, so a payload
carrying an unrecognized `kind` (e.g. deserialized from a malformed
resume payload) silently passed instead of throwing, while the Python
twin's `AskAnswer.__post_init__` always rejects an unknown `kind`. Fixed
by adding a `default` case that throws, matching Python — pinned by
`26-vaa-unknown-kind.json`. `known-discrepancies-ask-question.json` is
empty; there are no other tracked divergences.

Same three rules as the resolver contract: an algorithm change on either
side that ships without fixtures proving the other side's `op` output
still matches must not merge; new behaviour needs a new fixture pinning
it on both runtimes; a genuine intentional divergence goes in
`known-discrepancies-ask-question.json` with a reason.

### Coverage

**49 fixtures (2026-09-14).** Per op:

- **`validate_ask_question`** (7) — the min/max option-count boundary (2
  and 4 valid; 1 and 5 rejected), the `allowMultiple`+`preview` conflict
  (rejected) and its non-conflicting sibling (accepted), and a
  free-text-only question (no `options` key at all) constructing cleanly.
- **`make_questions_batch`** (3) — exactly `MAX_QUESTIONS_PER_BATCH` (4)
  batches cleanly; 5 is rejected (INV-34); an empty batch is trivially
  valid.
- **`validate_ask_answer`** (7) — each of the three `kind`s valid and
  invalid (empty `selectedLabels`, empty `editText`, empty `freeText`),
  plus the unknown-`kind` case above.
- **`validate_ask_response`** (6) — full match (INV-27); a missing answer
  (INV-28); an answer referencing an unknown question id; multiple
  selected labels rejected on an `allowMultiple: false` question and
  accepted on an `allowMultiple: true` one; a 2-question batch with mixed
  answer kinds all answered.
- **`resolve_ask_mode`** (9) — the full INV-29 three-tier table: all-on,
  each tier independently forcing off (global, session, call-site
  `structured`), and the one-way-override cases proving a narrower tier's
  `true` never overrides a broader tier's `false`.
- **`build_ask_blocker`** (7) — effective-on with questions (full Q0 batch
  shape) vs. effective-off with questions (collapses to the first
  question's pre-Q0 `question`/`options` shape); both effective states
  with zero questions (plain `missing_info`-only halt, identical either
  way); the free-text-only collapse (no `options` key emitted); and the
  session/call-site override cases forcing collapse even with the global
  flag on.
- **`batch_questions`** (3) — 6 candidates over the default cap (4+2
  deferred, INV-37); exactly the cap (empty deferred); a caller-supplied
  cap of 2.
- **`refine_deferred_batch`** (3) — some deferred questions moot after an
  earlier batch's answers, all moot, and none moot with the cap
  re-applied to the refined list.
- **`surface_blocker_roundtrip`** (4) — no `questions` field round-trips
  byte-identical to a pre-Q0 blocker (INV-26); the legacy single
  `question`/`options` fields still round-trip; a full multi-question
  batch; and `header`/`description`/`preview`/`recommended` all
  round-tripping together.

Result: **49 PASS, 0 tracked discrepancies, 0 untracked.**

### Usage

```bash
node scripts/harness-conformance/compare-ask-question.mjs   # cross-language diff (CI gate)
```


## TRAJECTORY-SUPERVISOR CONTRACT (`compare-supervisor.mjs`)

`fixtures-supervisor/*.json` (20) feed `directive_in` / `digest_in` through `SupervisorDirective.from_dict()`/`fromJSON()` and
`TrajectoryDigest.from_dict()`/`fromJSON()` on both runtimes and diff the normalised `to_dict()`/`toJSON()` output (keys deep-sorted, so
field order is not part of the contract). This pins the enum-safety, payload-shape, length-cap and clamp coercion rules as byte-identical.
It deliberately does not cover the model-driven decider (`decide_supervisor_directive` is Python-only; TS takes an injected `decider`) or
the investigation cap counting (see `HARNESS_PY_VS_TS_MISMATCHES.md`). Tracked divergences go in `known-discrepancies-supervisor.json`.

Usage: `node scripts/harness-conformance/compare-supervisor.mjs`.


## Checkpoint cross-resume (frozen)

> **2026-12-10:** the Python runtime, `run_py_checkpoint.py` and `compare-checkpoint.mjs` are deleted. `goldens-checkpoint/` (the Python baseline and two checkpoints written by Python) stays, and `node scripts/harness-conformance/check-goldens.mjs --only=checkpoint` resumes them in TypeScript. The direction TS-written to Python-resume went with the Python reader.


## Differential runtime scenarios (frozen)

> **2026-12-10:** the Python runtime, `run_py_runtime.py` and `compare-runtime.mjs` are deleted. `fixtures-runtime/` and `goldens-runtime/` stay: `check-goldens.mjs --only=runtime` runs the TypeScript runtime on each scenario and compares with the frozen Python trace. Where the text below says "Python" or "both runtimes", read "the frozen Python output".

`fixtures-runtime/*.json` are declarative scenarios (objective/criteria or explicit tasks, per-task tool behaviours `ok` /
`fail` / `continue` / `seeded-fail`, optional supervisor decider, semantic hooks, caller update, output contract,
`env` for the `HARNESS_LEXICAL_*` switches, `skipControlState` etc.). Each is run through the TS `HarnessRuntime`
(`run-ts-runtime.mts`) and the Python one (`run_py_runtime.py`) and their trace projections are diffed: node order, steps,
task statuses, final result, strategy state, failure classes, beliefs/observations, control state, journal, the callback log
(verify / gate / supervisor / semantic hooks) and halts. Random id suffixes (`rebuilt-task-N-xxxx`) are normalised.

    PYTHON=<python with the adapter deps> node scripts/harness-conformance/compare-runtime.mjs [name-substring]

69 scenarios today. A reviewed, intentional difference goes in `known-discrepancies-runtime.json` (`{"<fixture>": "<reason>"}`; the file is optional and
does not exist while there are none); it is reported as tracked, and a tracked fixture that starts passing fails the run so the entry gets removed.

The `seeded-fail` tool mirrors `packages/harness/src/harness-runtime-stall.test.ts`: a stall (and so the supervisor consult)
is otherwise unreachable, because the control state goes to DENY after two failures and blocks a third attempt.

## Node-level differential (`compare-nodes.mjs`)

`fixtures-nodes/*.json` (107) each name one harness node and the TS-wire-format state to run it on:
`{ "node": "...", "state": { worldModel, hypothesisSet, ... }, "args": { ... }, "env": { ... } }`. `run-ts-nodes.mts` and
`run_py_nodes.py` hydrate the state (fixture keys are shallow-merged over each class's defaults), run the node, and print the
full post-state of every structure it may mutate plus its return value; `compare-nodes.mjs` diffs the two. One process per
language, so the whole set runs in a few seconds.

Nodes covered: `update_diagnostics`, `estimate_risk`, `estimate_voi`, `generate_update_hypotheses`, `detect_contradictions`,
`propagate_beliefs`, `context_compression` (pressure, staleness sweep, decay, journal retention), `merge_world_models`,
`reconcile_parallel_branches`, `warm_start`, `learn_from_journal`. Every node also has a `*-defaults` fixture, which pins the
default value of every structure it touches (this is what caught the `CoverageHealth` default drift).

Projection rules (the only places the comparison is not byte-equal):
- floats are rounded to 6 dp (JS round-half-up on both sides);
- wall-clock fields (`timestamp`, `recorded_at`, `last_update`, `escalated_at`) are masked;
- contradiction ids are random on both sides, so they are renamed by position in `worldModel.contradictions`;
- the four optional belief fields (`reliability`, `supporting_evidence`, `applied_contradiction_ids`, `pending_sweep`) are
  dropped when unset/empty/false: TS omits them, Python always emits the empty default, and zod accepts both.

Lexical checks default to `disabled` on both sides, so fixtures that exercise them set `env: {"HARNESS_LEXICAL_MODE": "enabled"}`
(`dc-lex-*`, `ud-lex-*`, `guh-lex-*`). Adding a fixture: write the JSON, run `node scripts/harness-conformance/compare-nodes.mjs`.
Reviewed differences go in `known-discrepancies-nodes.json`.

Usage: `node scripts/harness-conformance/compare-nodes.mjs` (uses `python3` (must be 3.12), or set `PYTHON`).


## MEMORY-EQUIVALENCE CONTRACT (frozen goldens: `check-goldens.mjs memory`)

> **2026-12-09 (deletion batch D-B):** the Python memory twin (`adapter/harness/agent_memory`), its runner `run_py_memory.py` and the live comparator `compare-memory.mjs` are deleted. `fixtures-memory/` and `goldens-memory/` stay: the goldens are the last Python output, `check-goldens.mjs memory` runs the TypeScript runner against them (and each fixture's own `expected` oracle), and `gen-goldens.mjs` leaves that set alone (`frozen`). Where this section says "Python" or "both runtimes", read "the frozen Python output". A behaviour change in the TypeScript memory part now ships with a hand-reviewed edit of the affected fixture and golden.

**MEMORY-EQUIVALENCE CONTRACT.** The `fixtures-memory/*.json` set is the executable definition of "the same" for the agent-memory
port: `packages/aielia`'s `MemoryService` (budgeted render, keyed supersession, write gate, write-route table, audit log and undo,
pending confirm/reject, forget) and `adapter/harness/agent_memory`'s `AgentMemoryService`. A change to render, gate, routing, tier
or audit behaviour on either side ships with a fixture change; `compare-memory.mjs` exits 1 on any untracked TS-vs-Python
mismatch, any fixture whose own `expected` oracle fails on either runtime, and any forbidden string (secret canary) found in either
output. Constants (budget, header, store keys, tier rules, write-route table, undo messages) are generated from
`spec/memory-core.json` (`spec/gen-memory-core.mjs`, checked in CI); algorithms are hand-mirrored, and these fixtures pin them.

Scope boundary, same carve-out as the other pairs: only the ported contract is compared. Not compared (deferred in Python by the
M8 scoping addendum): corroboration and the entry/promotion-time contradiction checks (disabled in the TS runner with
`AUDIT_SEMANTIC_CONTRADICTION=0`), the legacy 20-fact cap, digests, reviewer, consolidation, the lexical fact pass.

### Fixture shape

```jsonc
{ "description": "...",
  "flags":   { "writeGate": true, "auditLog": true },          // AUDIT_MEMORY_WRITE_GATE / AUDIT_MEMORY_AUDIT_LOG
  "config":  { "budgetChars": 4000, "writeMode": "staged", "project": null },
  "clock":   ["2026-01-01T00:00:00.000Z"],                     // see "Clock"
  "initial": { "facts:durable": [...], "facts:s1": [...], "memory:audit": [...] },   // wire stores, verbatim
  "steps":   [ { "call": "load_facts|record_facts|admit|route|tier|forget|confirm|reject|undo|history", "args": {...} } ],
  "expected": { ... },          // optional hand-reviewed oracle, matched as a SUBSET against BOTH runtimes
  "mustNotContain": ["..."] }   // optional: strings that must appear nowhere in either output (secret canaries)
```

Both runners print `{ steps: [result per step], final: { every store key present }, diagnostics }`. `final` omits absent keys, so
"absent" and "empty list" stay distinguishable (undo of a change that created a side store must leave it absent again).
`diagnostics` (the clock-call count) is informational and not compared. Keys are deep-sorted before comparing.

- **Judgements are plain data.** `candidate.judgement` (`containsSecret`, `redactedText`, `looksLikeInstruction`) is injected; no
  model is involved on either side. TS in-turn candidates go through `recordFacts()` as the classifier's `StatedFact`s (empty user
  message, so the lexical pass adds nothing); other writers (`writer: "digest"` etc.) go through `submitCandidate()`.
- **Clock.** Every timestamp a service writes (`extractedAt` of in-turn facts, audit `at`, `retiredAt`, usage flush, `rejectedAt`)
  comes from the injected clock: each call pops the next entry; once the list is exhausted it keeps ticking one second past the last
  entry. The pop order is therefore part of the contract (a Python port that stamps in a different order produces a different
  `at`/`extractedAt` and fails the fixture).
- **`expected` subset matching.** Objects: listed keys must match. Arrays: same length, element-wise subset. `{"$absent": true}`:
  key must be absent. `{"$length": n, "$first": x, "$last": y}`: array shape check (used for bulk audit logs).
- **`{"$repeat": N, "template": {...}, "seqFrom": 1}`** inside an `initial` list expands to N audit entries (rotation fixtures);
  the audit keep is the contract constant (500).
- Step results: `load_facts` -> `{facts, factsBlock, droppedCount}` (`droppedCount` is `null` for `record: false`);
  `record_facts` -> `{}` for the in-turn writer, `{routes: [{route, fact}]}` otherwise; `admit` -> `{action, fact}`;
  `route` -> `{routes}` (one row, or `rows` for a matrix; the mode goes through the unknown-resolves-to-staged rule);
  `tier` -> `{tiers: [{tier, knowledge}]}`; `forget`/`confirm`/`reject` -> `{fact}`; `undo` -> `{ok, message}`; `history` -> `{entries}`.

### Coverage

| Group | Fixtures |
|---|---|
| Render | 01-08: durable before session under a budget, exact-fit / 1-over / shorter-later skip rule and dropped count, retired excluded, empty block, `(unconfirmed)` suffix, tie-breaks, project scope + durable-first merge, usage flush (once per render batch; `record:false` writes nothing) |
| Keys and supersession | 09-15: keyed update (retire + add, see below), same-value no-op, pending does not retire the live value, two live priors (retire then replace), other project, unkeyed accumulate, pre-M1 fact migration |
| Gate | 16-24: secret redaction (canary in no store), secret-only drop, fail-closed on missing judgement, instruction flagged to pending, non-user origin, user_asserted bypass, gate off, full write-route matrix (384 rows vs an independent oracle), unknown mode -> staged |
| Tiers | 25-28: the structural rule over a 216-row category-bearing matrix, non-user origin never Knowledge, category-less cases |
| Audit and undo | 29-40: entries and seq, undo of add / replace / index restore, refusal messages, grouped undo, rotation and the consolidation watermark, forget + undo, confirm / reject + undo, apply-then-undo identity on the durable store, audit log off |

Two TS behaviours the fixtures pin that are easy to misread: (1) a keyed update of a fact held in BOTH the durable and the session
store (the normal state of an in-turn durable fact) audits `retire` + `add`, not `replace`, because the `isLast` test compares the
durable copy against the session copy; `replace` appears only when the old fact is durable-only (fixture 12). (2) Audit rotation
never drops an entry newer than `memory:consolidation-state.lastSeq`, whose default is 0, so without a consolidation state the log
is never trimmed (fixtures 35 vs 36).

### Tracked discrepancies (`known-discrepancies-memory.json`)

- `27-tier-category-less-identity-text`: TS keeps its two regexes as a fallback ONLY for a category-less fact (the lexical pass);
  Python has only the structural, category-first rule (no lexical code is ever ported).
- `34-audit-undo-grouped`: consolidation groups are deferred in Python; undo of a grouped entry refuses with a fixed message.

### Usage

`node scripts/harness-conformance/check-goldens.mjs memory` (needs `npx tsx`, and `packages/harness` + `packages/runtime`
built, because aielia resolves them from `dist`; CI builds them first). It compares the TS runner with the frozen goldens and with each fixture's
`expected` and `mustNotContain`. Adding a fixture: write the JSON in `fixtures-memory/` (numbered, one scenario each), run
`check-goldens.mjs`, and hand-review the `expected` oracle before trusting a green run.
