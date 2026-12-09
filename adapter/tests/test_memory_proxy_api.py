"""Every test of ``test_memory_api.py`` (the Python router's own suite), run through the proxy to the TS service.

The mid-test flag changes those tests make (``monkeypatch.setenv("AUDIT_MEMORY_WRITE_GATE", "1")``) are applied to
the service by pointing the proxy at a service started with them, because the service reads its flags from its own
process environment. Skipped, with the reason, when node or ``packages/memory-service/dist/server.mjs`` is missing
(a failure under ``MEMORY_PROXY_REQUIRED=1``).
"""

from __future__ import annotations

import os
from typing import Any

import pytest

from tests import test_memory_api as _api_tests
from tests.test_memory_proxy import SERVICE_KEY, ServiceFarm, farm  # noqa: F401 - farm is a fixture
from tests.test_memory_rest_cases import FLAG_ENV


class _FlagAwareMonkeyPatch:
    """Wraps pytest's monkeypatch: a change to a memory flag points the proxy at a service started with it."""

    def __init__(self, real: pytest.MonkeyPatch, service_farm: ServiceFarm) -> None:
        self._real, self._farm = real, service_farm
        self._flags: dict[str, str] = {}

    def repoint(self) -> None:
        self._real.setenv("MEMORY_SERVICE_URL", self._farm.url_for(self._flags))

    def setenv(self, name: str, value: str, prepend: str | None = None) -> None:
        self._real.setenv(name, value, prepend)
        if name in FLAG_ENV:
            self._flags[name] = value
            self.repoint()

    def delenv(self, name: str, raising: bool = True) -> None:
        self._real.delenv(name, raising=raising)
        if name in FLAG_ENV:
            self._flags.pop(name, None)
            self.repoint()

    def __getattr__(self, name: str) -> Any:
        return getattr(self._real, name)


@pytest.fixture
def monkeypatch(monkeypatch, farm):  # noqa: F811 - overrides the built-in for this module on purpose
    for name in FLAG_ENV:
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("TESTING", "true")
    # MEMORY_PROXY_MODE=auto runs the same tests with the default choice instead of the strict one.
    monkeypatch.setenv("MEMORY_BACKEND", os.environ.get("MEMORY_PROXY_MODE", "ts"))
    monkeypatch.setenv("MEMORY_SERVICE_KEY", SERVICE_KEY)
    wrapped = _FlagAwareMonkeyPatch(monkeypatch, farm)
    wrapped.repoint()
    return wrapped


@pytest.fixture(autouse=True)
def _through_the_proxy(monkeypatch):
    """Every re-exported test runs with the proxy on, also the ones that never ask for ``monkeypatch`` themselves
    (without this they would silently run on whatever backend the environment selects)."""


# Re-export the tests and the fixtures they use: pytest collects them here, with the proxy on.
for _name in dir(_api_tests):
    if _name.startswith("test_"):
        globals()[_name] = getattr(_api_tests, _name)
_memory_tables = _api_tests._memory_tables
audit_on = _api_tests.audit_on
