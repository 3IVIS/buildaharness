"""Migration 0013 (the agent_memory tables, which the TypeScript memory service reads and writes) up/down on SQLite,
and the exact table layout the service's Postgres store (packages/memory-service/src/pg-store.ts) depends on."""

import importlib.util
import pathlib

import sqlalchemy as sa
from alembic.migration import MigrationContext
from alembic.operations import Operations

_PATH = pathlib.Path(__file__).resolve().parent.parent / "migrations" / "versions" / "0013_agent_memory.py"
TABLES = {"agent_memory_facts", "agent_memory_audit", "agent_memory_state"}


def _load():
    spec = importlib.util.spec_from_file_location("mig_0013", _PATH)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _run(conn, fn):
    ctx = MigrationContext.configure(conn)
    with Operations.context(ctx):
        fn()


def test_revision_chain():
    mod = _load()
    assert (mod.revision, mod.down_revision) == ("0013", "0012")


def test_upgrade_downgrade_roundtrip(tmp_path):
    mod = _load()
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'mig.db'}")
    with engine.begin() as conn:
        _run(conn, mod.upgrade)
    insp = sa.inspect(engine)
    assert TABLES <= set(insp.get_table_names())
    with engine.begin() as conn:
        _run(conn, mod.downgrade)
    assert not (TABLES & set(sa.inspect(engine).get_table_names()))
    with engine.begin() as conn:  # up again: downgrade left nothing behind
        _run(conn, mod.upgrade)
    assert TABLES <= set(sa.inspect(engine).get_table_names())


# What pg-store.ts reads and writes (column name -> nullable). A change here must change its PG_SCHEMA_SQL too.
EXPECTED = {
    "agent_memory_facts": {
        "id": False,
        "owner_id": False,
        "store": False,
        "position": False,
        "fact_id": False,
        "payload": False,
        "created_at": False,
    },
    "agent_memory_audit": {
        "owner_id": False,
        "seq": False,
        "at": True,
        "op": False,
        "store": False,
        "fact_id": False,
        "payload": False,
    },
    "agent_memory_state": {"owner_id": False, "key": False, "value": False},
}
PRIMARY_KEYS = {
    "agent_memory_facts": {"id"},
    "agent_memory_audit": {"owner_id", "seq"},
    "agent_memory_state": {"owner_id", "key"},
}


def test_migration_matches_the_layout_the_typescript_store_uses(tmp_path):
    mod = _load()
    engine = sa.create_engine(f"sqlite:///{tmp_path / 'mig.db'}")
    with engine.begin() as conn:
        _run(conn, mod.upgrade)
    insp = sa.inspect(engine)
    for table, expected in EXPECTED.items():
        cols = {c["name"]: c for c in insp.get_columns(table)}
        assert set(cols) == set(expected), table
        for name, nullable in expected.items():
            assert cols[name]["nullable"] == nullable, (table, name)
        assert set(insp.get_pk_constraint(table)["constrained_columns"]) == PRIMARY_KEYS[table]
    uq = insp.get_unique_constraints("agent_memory_facts")
    assert any(u["column_names"] == ["owner_id", "store", "position"] for u in uq)
    idx = insp.get_indexes("agent_memory_facts")
    assert any(i["column_names"] == ["owner_id", "store"] for i in idx)
