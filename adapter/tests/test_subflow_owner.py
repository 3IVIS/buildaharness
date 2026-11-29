"""A subgraph runs only a flow of the user whose job it is."""

from __future__ import annotations

import uuid
from types import SimpleNamespace
from typing import Any

import pytest

import run_api

OWNER, OTHER, ORG, OTHER_ORG = (str(uuid.uuid4()) for _ in range(4))


class _Db:
    def __init__(self, flow: Any) -> None:
        self.flow = flow

    async def get(self, _model: object, _key: str) -> Any:
        return self.flow


@pytest.mark.parametrize(
    ("user", "flow_org", "found"),
    [(OWNER, None, True), (OWNER, ORG, True), (OTHER, None, False), (OTHER, ORG, False), (OWNER, OTHER_ORG, False)],
)
async def test_only_the_job_owners_flow_is_loaded(
    monkeypatch: pytest.MonkeyPatch, user: str, flow_org: str | None, found: bool
) -> None:
    async def job(_job_id: str, _db: object) -> SimpleNamespace:
        return SimpleNamespace(user_id=OWNER)

    monkeypatch.setattr(run_api, "_jobs_get", job)
    flow = SimpleNamespace(user_id=user, org_id=flow_org, current_spec={"nodes": []})
    result = await run_api._subflow("job", "kid", ORG, _Db(flow))  # type: ignore[arg-type]
    assert (result is flow) is found
