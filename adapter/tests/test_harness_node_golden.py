"""The Python code each harness node type compiles to, as golden cases the TypeScript twin must reproduce
(packages/compiler/src/harness-nodes.test.ts). UPDATE_GOLDENS=1 rewrites them after an intended change.
"""

from __future__ import annotations

import json
import os
from pathlib import Path

from harness import node_compilers as compilers

GOLDEN = Path(__file__).resolve().parents[2] / "packages" / "compiler" / "fixtures" / "golden" / "harness-nodes.json"

# (compiler, harness_config, positional variable names, keyword arguments)
CASES: list[tuple[str, dict, list[str], dict]] = [
    ("gather_evidence", {}, ["es"], {}),
    ("gather_evidence", {"source_tool": "web", "evidence_type": "INFERENCE"}, ["es"], {}),
    ("gather_evidence", {"source_tool": "web", "reliability_override": "LOW"}, ["es"], {}),
    ("apply_tool_reliability", {}, ["es", "diag"], {}),
    ("apply_tool_reliability", {"apply_to": "all"}, ["es", "diag"], {}),
    ("update_world_model", {}, ["wm", "es"], {}),
    (
        "update_world_model",
        {"reliability_threshold": "LOW", "integration_mode": "infer_beliefs"},
        ["wm", "es"],
        {"model": "m"},
    ),
    ("world_model", {}, ["wm"], {}),
    ("world_model", {"max_beliefs_shown": 3}, ["wm", "snap"], {}),
    ("hypothesis_set", {"max_hypotheses_shown": 2}, ["wm", "es"], {}),
    ("control_state", {}, ["diag", "wm"], {}),
    ("task_graph_node", {}, ["tg"], {}),
    ("verification_gate", {}, ["res", "man"], {}),
    ("verification_gate", {"enabled_layers": []}, ["res", "man"], {}),
    ("verification_gate", {"enabled_layers": ["unit", "syntax", "unit"]}, ["res", "man"], {}),
    ("recovery_node", {}, [], {}),
    ("recovery_node", {"read_only": True, "strategy_order_override": ["ESCALATE"]}, [], {}),
    ("recovery_node", {"strategy_order_override": ["MINIMAL_FIX", "ESCALATE"]}, ["ss"], {}),
    ("evidence_store_node", {}, [], {}),
    ("experience_store_node", {}, [], {}),
    ("reviewer_pass", {}, [], {}),
    ("reviewer_pass", {}, ["wm", "tg", "hs", "out", "fd", "diag", "es"], {}),
    ("verification_gate", {}, ["res", "man", "crit", "assume", "risk", "out", "es", "wm"], {}),
    ("verification_gate", {"enabled_layers": ["unit"]}, ["r", "man", "c", "a", "risk", "out", "es", "wm"], {}),
    ("process_concept", {}, ["meta"], {}),
    ("process_concept", {"concept_id": "review"}, ["meta"], {}),
]


def generate() -> list[dict]:
    return [
        {
            "type": name,
            "config": config,
            "args": args,
            "model": kwargs.get("model"),
            "code": compilers.HARNESS_NODE_COMPILERS[name]({"harness_config": config}, *args, **kwargs),
        }
        for name, config, args, kwargs in CASES
    ]


def test_harness_node_code_is_unchanged() -> None:
    assert set(compilers.HARNESS_NODE_COMPILERS) == {case[0] for case in CASES}
    if os.environ.get("UPDATE_GOLDENS"):
        GOLDEN.write_text(json.dumps(generate(), indent=1) + "\n")
    assert json.loads(GOLDEN.read_text()) == generate()
