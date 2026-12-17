"""Schema migrations of data/jobs.db, run by `db.init` before the server starts.

- A new database gets `db.SCHEMA` and `db.SCHEMA_VERSION` at once, no migration.
- One from before `BASE_VERSION` isn't migrated: the history before it was dropped, with no
  database left to need it.
- From there, `MIGRATIONS` holds one step per version, run in order. Each step and its
  `user_version` commit together, in one transaction (SQLite's DDL is transactional): a
  failing step leaves the database as it was.
- Before the first step the file is copied next to itself (`jobs.before-v<N>-<time>.db`, N
  the first version written); the last three copies are kept.
- A database newer than the code stops the start: a version is never written backwards.

Rules for a new step: forward only; never edit a merged one (write another); never delete the
user's data (a column may go only once nothing reads it and what it held lives elsewhere); no guessing from the data, a value
that can't be known is NULL. Each step has its test from the fixture of the version before
(tests/fixtures/db_v<N>.sql, tests/test_migrations.py).

`python -m career_agent.migrations --check` migrates the database in `$CAREER_AGENT_DATA`
(a copy of the real one) and prints, per table, the rows before and after.
"""

import logging
import os
import re
import sqlite3
import sys
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

log = logging.getLogger(__name__)

BASE_VERSION = 17  # the oldest database this code migrates
KEEP_COPIES = 3


class MigrationError(RuntimeError):
    """The database can't be brought to this code's version; nothing was half done."""


def migrate(path: Path) -> list[int]:
    """Bring the database at `path` to `db.SCHEMA_VERSION`; the versions written."""
    from . import db

    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(path, isolation_level=None)
    conn.row_factory = sqlite3.Row
    try:
        version = _version(conn)
        goal = db.SCHEMA_VERSION
        if version > goal:
            raise MigrationError(
                f"{path} is at schema v{version}, newer than this code's v{goal}: run the "
                f"code that wrote it, or put back the copy taken before it left v{goal} "
                f"({_copy_name(path, goal + 1, '*')}) with the server stopped"
            )
        if version == goal:
            return []
        if not _tables(conn):  # a new database
            conn.executescript(f"BEGIN IMMEDIATE; {db.SCHEMA}")
            conn.execute(f"PRAGMA user_version = {goal}")
            conn.execute("COMMIT")
            return [goal]
        if version < BASE_VERSION:
            raise MigrationError(
                f"{path} is at schema v{version}, older than v{BASE_VERSION}, the oldest "
                "this code migrates: move it away to start with a new database"
            )
        broken = _integrity(conn)
        if broken:
            raise MigrationError(
                f"{path} fails SQLite's integrity check, so it isn't migrated: {broken}"
            )
        copy = _backup(conn, path, version + 1)
        done: list[int] = []
        dangling = _foreign_key_problems(conn)
        for step in range(version + 1, goal + 1):
            _run(conn, step, dangling, copy)
            done.append(step)
        broken = _integrity(conn)
        if broken:
            raise MigrationError(
                f"{path} fails SQLite's integrity check after migrating; the copy from "
                f"before is {copy}: {broken}"
            )
        log.warning("database migrated to v%d; the copy from before is %s", goal, copy)
        return done
    finally:
        conn.close()


def _run(conn: sqlite3.Connection, step: int, dangling: set, copy: Path) -> None:
    """One step and its version, all or nothing. Foreign keys are off meanwhile (a table
    rebuilt would cascade) and checked before the commit: no new dangling reference."""
    if step not in MIGRATIONS:
        raise MigrationError(f"no migration to v{step}")
    conn.execute("PRAGMA foreign_keys = OFF")
    conn.execute("BEGIN IMMEDIATE")
    try:
        MIGRATIONS[step](conn)
        new = _foreign_key_problems(conn) - dangling
        if new:
            raise MigrationError(
                f"leaves references to missing rows: {sorted(new)[:5]}"
            )
        conn.execute(f"PRAGMA user_version = {step}")
        conn.execute("COMMIT")
    except Exception as e:
        conn.execute("ROLLBACK")
        if isinstance(e, MigrationError):
            raise MigrationError(
                f"migration to v{step} failed and changed nothing, the database is at "
                f"v{step - 1}: {e}"
            ) from e
        raise MigrationError(
            f"migration to v{step} failed and changed nothing, the database is at "
            f"v{step - 1} (the copy from before migrating is {copy}): {e!r}"
        ) from e


def _version(conn: sqlite3.Connection) -> int:
    return conn.execute("PRAGMA user_version").fetchone()[0]


def _tables(conn: sqlite3.Connection) -> list[str]:
    return [
        r[0]
        for r in conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' "
            "AND name NOT LIKE 'sqlite_%' ORDER BY name"
        )
    ]


def _integrity(conn: sqlite3.Connection) -> str | None:
    rows = [r[0] for r in conn.execute("PRAGMA integrity_check")]
    return None if rows == ["ok"] else "; ".join(rows[:5])


def _foreign_key_problems(conn: sqlite3.Connection) -> set[tuple]:
    return {tuple(r) for r in conn.execute("PRAGMA foreign_key_check")}


_COPY = re.compile(r"\.before-v(\d+)-(\d{8}T\d{6})")


def _copy_name(path: Path, version: int, stamp: str) -> Path:
    return path.with_name(f"{path.stem}.before-v{version}-{stamp}{path.suffix}")


def _backup(conn: sqlite3.Connection, path: Path, version: int) -> Path:
    """A copy of the whole file before anything is written, never over an older one; the
    oldest copies beyond the last KEEP_COPIES are removed."""
    stamp = datetime.now(UTC).strftime("%Y%m%dT%H%M%S")
    copy = _copy_name(path, version, stamp)
    n = 1
    while copy.exists():
        n += 1
        copy = _copy_name(path, version, f"{stamp}.{n}")
    target_conn = sqlite3.connect(copy)
    try:
        conn.backup(target_conn)
    finally:
        target_conn.close()
    copies = sorted(
        (
            p
            for p in path.parent.glob(f"{path.stem}.before-v*{path.suffix}")
            if _COPY.search(p.name)
        ),
        key=lambda p: p.stat().st_mtime_ns,
    )
    for old in copies[:-KEEP_COPIES]:
        if old != copy:
            old.unlink(missing_ok=True)
    return copy


# --- The steps: N takes a database at N - 1 to N, inside the transaction; never commits ----


def _columns(conn: sqlite3.Connection, table: str) -> set[str]:
    return {r[1] for r in conn.execute(f'PRAGMA table_info("{table}")')}


def _v18_drop_by_hand(conn: sqlite3.Connection) -> None:
    """`jobs.by_hand`, never read or written since v15 (`opened_at`), goes."""
    if "by_hand" in _columns(conn, "jobs"):
        conn.execute("ALTER TABLE jobs DROP COLUMN by_hand")


MIGRATIONS: dict[int, Callable[[sqlite3.Connection], None]] = {
    18: _v18_drop_by_hand,
}


# --- python -m career_agent.migrations --check -------------------------------------------


def check() -> int:
    """Migrate the database in $CAREER_AGENT_DATA and report it; refuses the default
    directory and one a running server holds."""
    from . import datalock, db

    if not os.environ.get(datalock.DATA_ENV):
        print(
            f"set {datalock.DATA_ENV} to a folder holding a copy of data/jobs.db: --check "
            "migrates the database it finds there",
            file=sys.stderr,
        )
        return 2
    folder = datalock.data_root()
    path = folder / db.DB_PATH.name
    if not path.exists():
        print(f"no database at {path}", file=sys.stderr)
        return 2
    if datalock.held(folder):
        print(f"a server is running on {folder}/: stop it first", file=sys.stderr)
        return 2
    before = _counts(path)
    try:
        done = migrate(path)
    except MigrationError as e:
        print(f"FAILED: {e}", file=sys.stderr)
        return 1
    after = _counts(path)
    conn = sqlite3.connect(path)
    try:
        version = _version(conn)
        integrity = _integrity(conn) or "ok"
        dangling = len(_foreign_key_problems(conn))
    finally:
        conn.close()
    print(f"{path}: v{version}, migrations run: {done or 'none'}")
    width = max(map(len, before | after), default=5)
    for table in sorted(before | after):
        b, a = before.get(table, "-"), after.get(table, "-")
        mark = "" if b == a else "   <- changed"
        print(f"  {table:<{width}}  {b!s:>7} -> {a!s:>7}{mark}")
    print(f"integrity: {integrity}; references to missing rows: {dangling}")
    return 0 if integrity == "ok" else 1


def _counts(path: Path) -> dict[str, int]:
    conn = sqlite3.connect(path)
    try:
        return {
            t: conn.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
            for t in _tables(conn)
        }
    finally:
        conn.close()


if __name__ == "__main__":
    if sys.argv[1:] != ["--check"]:
        sys.exit(
            "usage: CAREER_AGENT_DATA=<folder with a copy> python -m career_agent.migrations --check"
        )
    sys.exit(check())
