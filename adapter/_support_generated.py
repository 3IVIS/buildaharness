# Generated from spec/support.json by spec/gen-support.mjs: do not edit by hand.
from __future__ import annotations

from typing import Literal

SupportLevel = Literal["full", "partial", "missing"]

RUNTIME_CAPABILITIES: dict[str, dict[str, SupportLevel]] = {
    "langgraph": {
        "durable_checkpoint": "partial",
        "human_interrupt": "full",
        "parallel_join": "full",
        "transactional_tool": "missing",
        "streaming_tokens": "missing",
    },
    "crewai": {
        "durable_checkpoint": "partial",
        "human_interrupt": "partial",
        "parallel_join": "partial",
        "transactional_tool": "missing",
        "streaming_tokens": "missing",
    },
    "mastra": {
        "durable_checkpoint": "missing",
        "human_interrupt": "full",
        "parallel_join": "full",
        "transactional_tool": "missing",
        "streaming_tokens": "missing",
    },
    "microsoft_agent_framework": {
        "durable_checkpoint": "partial",
        "human_interrupt": "full",
        "parallel_join": "full",
        "transactional_tool": "missing",
        "streaming_tokens": "missing",
    },
}
