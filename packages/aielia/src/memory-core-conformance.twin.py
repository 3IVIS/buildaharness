"""Runs the Python twin of the memory core over the table that memory-core-conformance.test.ts sends on stdin."""
import json
from dataclasses import replace
import os
import sys

sys.path.insert(0, os.environ["MEMORY_TWIN_ADAPTER"])

from harness.agent_memory.audit import AuditDraft, AuditEntry, append_audit
from harness.agent_memory.gate import admit_candidate
from harness.agent_memory.model import CandidateJudgement, Fact
from harness.agent_memory.render import render_facts_block
from harness.agent_memory.routing import resolve_write_route, resolve_write_mode

data = json.load(sys.stdin)


def fact(d):
    return Fact.from_dict(d)


out = {"admit": [], "route": [], "render": [], "audit": []}
for c in data["admit"]:
    cand = fact(c["candidate"])
    cand = replace(cand, judgement=CandidateJudgement.from_dict(c["candidate"].get("judgement")))
    d = admit_candidate(cand, c["gateOn"])
    out["admit"].append({"action": d.action, "fact": d.fact.to_dict()})
for c in data["route"]:
    f = Fact(text="x", extracted_at="", source_turn="", durable=c["durable"], source=c["source"], confidence=c.get("confidence"))
    out["route"].append(resolve_write_route(resolve_write_mode(c["mode"]), c["writer"], f))
for c in data["render"]:
    r = render_facts_block([fact(f) for f in c["facts"]], c["budget"])
    out["render"].append({"block": r.block, "shown": [f.text for f in r.shown], "dropped": r.dropped_count})
for c in data["audit"]:
    log = [AuditEntry.from_dict(e) for e in c["log"]]
    drafts = [AuditDraft(op=d["op"], fact_id=d["factId"], store=d["store"], writer=d["writer"], turn=d["turn"], after=fact(d["after"])) for d in c["drafts"]]
    out["audit"].append([e.seq for e in append_audit(log, drafts, "2026-02-01T00:00:00.000Z", keep=c["keep"], watermark=c["watermark"])])
json.dump(out, sys.stdout)
