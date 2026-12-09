"""Schema migrations of data/jobs.db, run by `db.init` before the server starts.

- A new database gets `db.SCHEMA` and `db.SCHEMA_VERSION` at once, no migration.
- One from before v14 goes through `_to_v14`: what `db.init` used to do, kept as it was and
  never changed again, on the v14 schema frozen below (`db.SCHEMA` moves on).
- From v15, `MIGRATIONS` holds one step per version, run in order. Each step and its
  `user_version` commit together, in one transaction (SQLite's DDL is transactional): a
  failing step leaves the database as it was.
- Before the first step the file is copied next to itself (`jobs.before-v<N>-<time>.db`, N
  the first version written); the last three copies are kept.
- A database newer than the code stops the start: a version is never written backwards.

Rules for a new step: forward only; never edit a merged one (write another); never delete or
drop the user's data (a column no longer used stays); no guessing from the data, a value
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

BASE_VERSION = 14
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
        broken = _integrity(conn)
        if broken:
            raise MigrationError(
                f"{path} fails SQLite's integrity check, so it isn't migrated: {broken}"
            )
        copy = _backup(conn, path, version + 1)
        done: list[int] = []
        if version < BASE_VERSION:
            _to_v14(conn, path, version)
            done.append(BASE_VERSION)
            version = BASE_VERSION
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


# A step may meet its own work again: code from before these migrations (main until they're
# merged) sets the version back to 13 and keeps the columns. Then each step only fills in the
# rows that code wrote since, which have no `key`.


def _v15_opened_at(conn: sqlite3.Connection) -> None:
    """When the user opened a posting gets its own column. Until v14 it was `first_seen` for
    a posting not flagged `by_hand` (opening one saved by an add rewrote `first_seen` and
    cleared the flag); a flagged one was never opened. `first_seen` is the saving again."""
    cols = _columns(conn, "jobs")
    if "opened_at" not in cols:
        conn.execute("ALTER TABLE jobs ADD COLUMN opened_at TEXT")
        conn.execute(
            "UPDATE jobs SET opened_at = CASE WHEN by_hand THEN NULL ELSE first_seen END"
        )
    elif "key" in cols:
        conn.execute(
            "UPDATE jobs SET opened_at = first_seen "
            "WHERE opened_at IS NULL AND key IS NULL AND NOT by_hand"
        )


def _v16_chat_by_posting(conn: sqlite3.Connection) -> None:
    """A conversation's key stops changing: `posting:<posting key>` for a saved posting's
    (until v15 its url) and an application's with a link (until v15 `application:<id>`
    while its posting wasn't saved). The two of one posting become one, in the order they
    were written; an application without a link, or one removed, keeps its key."""
    from .links import posting_key

    keys = dict(conn.execute("SELECT id, key FROM applications").fetchall())
    subjects = [
        r[0] for r in conn.execute("SELECT DISTINCT subject FROM chat_messages")
    ]
    for subject in subjects:
        if subject.startswith("posting:"):  # already keyed
            continue
        if subject.startswith("application:"):
            app_id = subject.removeprefix("application:")
            key = keys.get(int(app_id)) if app_id.isdigit() else None
            new = f"posting:{key}" if key else subject
        else:
            new = f"posting:{posting_key(subject)}"
        if new != subject:
            conn.execute(
                "UPDATE chat_messages SET subject = ? WHERE subject = ?", (new, subject)
            )


def _v17_jobs_key(conn: sqlite3.Connection) -> None:
    """A saved posting gets its posting key (`links.posting_key` of its url, as an
    application's), so it's found by it rather than by matching its url. Not unique: one
    posting saved under two addresses stays two rows, none removed or merged."""
    from .links import posting_key

    if "key" not in _columns(conn, "jobs"):
        conn.execute("ALTER TABLE jobs ADD COLUMN key TEXT")
    urls = [r[0] for r in conn.execute("SELECT url FROM jobs WHERE key IS NULL")]
    conn.executemany(
        "UPDATE jobs SET key = ? WHERE url = ?", [(posting_key(u), u) for u in urls]
    )
    conn.execute("CREATE INDEX IF NOT EXISTS jobs_key ON jobs(key, first_seen)")


MIGRATIONS: dict[int, Callable[[sqlite3.Connection], None]] = {
    15: _v15_opened_at,
    16: _v16_chat_by_posting,
    17: _v17_jobs_key,
}


# --- Up to v14: what db.init did, frozen -------------------------------------------------

SCHEMA_V14 = """
CREATE TABLE IF NOT EXISTS jobs (
    url         TEXT PRIMARY KEY,
    site        TEXT NOT NULL,
    title       TEXT NOT NULL,
    company     TEXT,
    location    TEXT,
    work_mode   TEXT NOT NULL,      -- onsite | hybrid | remote | unknown (inferred from text)
    job_type    TEXT,               -- ",fulltime,contract," (query.JobType tokens), NULL = not stated
    date_posted TEXT,               -- YYYY-MM-DD
    min_amount  REAL,               -- annualised
    max_amount  REAL,
    currency    TEXT,
    description TEXT,
    first_seen  TEXT NOT NULL,
    last_seen   TEXT NOT NULL,
    places      TEXT,               -- ",geo:1,*,": where the searches that found it looked
    by_hand     INTEGER NOT NULL DEFAULT 0  -- v14: saved by adding its application, never opened before
);
CREATE TABLE IF NOT EXISTS board_requests (
    site     TEXT NOT NULL,
    made_at  TEXT NOT NULL,         -- UTC ISO, when the search ended
    requests INTEGER NOT NULL       -- HTTP requests that search made
);
CREATE INDEX IF NOT EXISTS board_requests_at ON board_requests(site, made_at);
CREATE TABLE IF NOT EXISTS board_pauses (
    site  TEXT PRIMARY KEY,         -- a board that throttled us is left alone until then
    until TEXT NOT NULL,            -- UTC ISO
    strikes INTEGER NOT NULL DEFAULT 1  -- pauses in a row, each one longer
);
CREATE TABLE IF NOT EXISTS saved_searches (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    name        TEXT NOT NULL UNIQUE,
    query       TEXT NOT NULL,      -- JSON of career_agent.query.Query
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL,
    last_run_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL             -- JSON
);
-- Profile. The original files stay on disk under data/, so an import can be rerun later.
CREATE TABLE IF NOT EXISTS documents (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    sha256      TEXT NOT NULL UNIQUE,
    filename    TEXT,               -- NULL for pasted text
    mime        TEXT NOT NULL,
    path        TEXT NOT NULL,      -- relative to the data directory
    text        TEXT NOT NULL,      -- what the AI read
    uploaded_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_revisions (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    data        TEXT NOT NULL,      -- JSON of career_agent.profile.Profile; the latest row is the profile
    source      TEXT NOT NULL,      -- manual | import
    document_id INTEGER REFERENCES documents(id) ON DELETE SET NULL,
    created_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_drafts (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    status      TEXT NOT NULL,      -- running | ready | failed | confirmed | discarded
    provider    TEXT NOT NULL,
    model       TEXT,               -- NULL: the CLI's default
    data        TEXT,               -- JSON Profile, once ready (edited while reviewing)
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_reviews (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    revision_id INTEGER REFERENCES profile_revisions(id) ON DELETE CASCADE,  -- what was reviewed
    status      TEXT NOT NULL,      -- running | ready | failed | cancelled
    provider    TEXT NOT NULL,
    model       TEXT,
    suggestions TEXT,               -- JSON list of review.Suggestion, once ready
    dropped     INTEGER NOT NULL DEFAULT 0,  -- the AI's suggestions that failed the checks
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS job_scores (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    url         TEXT NOT NULL REFERENCES jobs(url) ON DELETE CASCADE,
    revision_id INTEGER REFERENCES profile_revisions(id) ON DELETE CASCADE,  -- the profile scored
    inputs      TEXT NOT NULL,      -- score.fingerprint: the posting's text and the score preferences
    status      TEXT NOT NULL,      -- running | ready | failed | cancelled
    provider    TEXT NOT NULL,
    model       TEXT,
    value       REAL,               -- 1.0-5.0, once ready
    decision    TEXT,               -- score.Decision, once ready
    result      TEXT,               -- JSON of score.Result, once ready
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_scores_url ON job_scores(url, id);
CREATE TABLE IF NOT EXISTS job_cvs (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    url         TEXT NOT NULL REFERENCES jobs(url) ON DELETE CASCADE,
    revision_id INTEGER REFERENCES profile_revisions(id) ON DELETE CASCADE,  -- the profile tailored
    inputs      TEXT NOT NULL,      -- tailor.fingerprint: the posting's text and the CV settings
    language    TEXT NOT NULL,      -- the CV's language (cv_render.CvLanguage)
    status      TEXT NOT NULL,      -- running | ready | failed | cancelled
    provider    TEXT NOT NULL,
    model       TEXT,
    result      TEXT,               -- JSON of tailor.Result, once ready
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS job_cvs_url ON job_cvs(url, id);
CREATE TABLE IF NOT EXISTS chat_messages (   -- v14: conversations about a posting
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    subject     TEXT NOT NULL,      -- a saved posting's url, or "application:<id>" for one without
    role        TEXT NOT NULL,      -- user | assistant | summary (what the AI keeps of the earlier messages)
    text        TEXT NOT NULL,      -- an assistant's: '' until ready
    status      TEXT NOT NULL,      -- user: ready; assistant: running | ready | failed | cancelled
    provider    TEXT,
    model       TEXT,
    raw         TEXT,               -- the AI's answer as it came, for debugging
    error       TEXT,
    created_at  TEXT NOT NULL,
    updated_at  TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_messages_subject ON chat_messages(subject, id);
CREATE TABLE IF NOT EXISTS applications (
    id               INTEGER PRIMARY KEY AUTOINCREMENT,
    key              TEXT,              -- applications.posting_key; NULL without a link
    url              TEXT NOT NULL,     -- the board's canonical address, a page, or ""
    site             TEXT NOT NULL,     -- linkedin | indeed | other
    title            TEXT NOT NULL,
    company          TEXT NOT NULL,
    location         TEXT NOT NULL,
    posting          TEXT,              -- the posting's text as it was when added
    posting_saved_at TEXT,
    notes            TEXT NOT NULL,     -- the user's own
    cv               TEXT,              -- the CV template sent, if known
    created_at       TEXT NOT NULL,
    updated_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS applications_key ON applications(key) WHERE key IS NOT NULL;
CREATE TABLE IF NOT EXISTS application_events (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    application_id INTEGER NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
    status         TEXT NOT NULL,       -- applications.Status
    at             TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS application_events_app ON application_events(application_id, id);
CREATE TABLE IF NOT EXISTS dismissed (   -- v13: postings the user hid from the results
    url           TEXT PRIMARY KEY,
    site          TEXT,
    title         TEXT,
    company       TEXT,
    dismissed_at  TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS profile_files (
    id          TEXT PRIMARY KEY,   -- random, used in the URL
    filename    TEXT,
    mime        TEXT NOT NULL,
    path        TEXT NOT NULL,      -- relative to the data directory
    created_at  TEXT NOT NULL
);
"""


def _to_v14(conn: sqlite3.Connection, path: Path, version: int) -> None:
    """Any version before 14 to 14, as db.init did it up to v14: tables created when missing,
    columns added when missing, then the steps that depend on the version. Not one
    transaction (v12 copies the file midway), as it always ran."""
    conn.execute("PRAGMA foreign_keys = ON")
    if version < 2:
        # v1 had an incompatible layout and only ever held throwaway test data.
        conn.executescript("DROP TABLE IF EXISTS hits; DROP TABLE IF EXISTS jobs;")
    conn.executescript(SCHEMA_V14)
    hit_columns = {r["name"] for r in conn.execute("PRAGMA table_info(hits)")}
    if hit_columns and "label" not in hit_columns:  # v2 -> v3 (gone since v12)
        conn.execute("ALTER TABLE hits ADD COLUMN label TEXT")
    job_columns = {r["name"] for r in conn.execute("PRAGMA table_info(jobs)")}
    if "job_type" not in job_columns:  # v3 -> v4
        conn.execute("ALTER TABLE jobs ADD COLUMN job_type TEXT")
    if "places" not in job_columns:  # v11 -> v12
        conn.execute("ALTER TABLE jobs ADD COLUMN places TEXT")
    if "by_hand" not in job_columns:  # v13 -> v14
        conn.execute("ALTER TABLE jobs ADD COLUMN by_hand INTEGER NOT NULL DEFAULT 0")
    pause_columns = {r["name"] for r in conn.execute("PRAGMA table_info(board_pauses)")}
    if "strikes" not in pause_columns:  # v10 -> v11
        conn.execute(
            "ALTER TABLE board_pauses ADD COLUMN strikes INTEGER NOT NULL DEFAULT 1"
        )
    if 2 <= version < 12:
        _keep_opened_jobs(conn, path)
    conn.execute("BEGIN IMMEDIATE")
    if version < 14:
        # Saved by adding their application before the flag: within the same request.
        # After the v12 copy, which can't be taken with this write pending.
        conn.execute(
            "UPDATE jobs SET by_hand = 1 WHERE EXISTS (SELECT 1 FROM applications a "
            "WHERE a.url = jobs.url AND abs(julianday(a.created_at) - "
            "julianday(jobs.first_seen)) * 86400 <= 2)"
        )
    conn.execute(f"PRAGMA user_version = {BASE_VERSION}")
    conn.execute("COMMIT")


def _keep_opened_jobs(conn: sqlite3.Connection, path: Path) -> None:
    """v11 -> v12: `jobs` held every posting a search found; now only those the user opened.

    Kept: postings opened from a link, scored, with a CV, or tracked as an application. The
    database is copied next to itself first (jobs.before-v12.db), since this deletes rows.
    """
    tables = {r["name"] for r in conn.execute("SELECT name FROM sqlite_master")}
    used = [
        "SELECT url FROM job_scores",
        "SELECT url FROM job_cvs",
        "SELECT url FROM applications",
    ]
    if "hits" in tables:
        used.append("SELECT url FROM hits WHERE place = 'link'")
    unused = f"FROM jobs WHERE url NOT IN ({' UNION '.join(used)})"
    gone = conn.execute(f"SELECT count(*) {unused}").fetchone()[0]
    if gone:
        backup = path.with_name(f"{path.stem}.before-v12{path.suffix}")
        copy = sqlite3.connect(backup)
        try:
            conn.backup(copy)
        finally:
            copy.close()
    conn.execute("BEGIN IMMEDIATE")
    if gone:
        conn.execute(f"DELETE {unused}")
        log.warning("removed %d postings never opened; a copy is in %s", gone, backup)
    if "hits" in tables:  # where the kept postings were found, before the table goes
        conn.execute(
            "UPDATE jobs SET places = (SELECT ',' || group_concat(DISTINCT place) || ',' "
            "FROM hits WHERE hits.url = jobs.url AND place != 'link')"
        )
    conn.execute("DROP TABLE IF EXISTS hits")
    conn.execute("DROP TABLE IF EXISTS board_searches")
    # With its deletions: stopped before v14, a start doesn't run it again without `hits`
    # (which would take postings opened from a link for unused ones).
    conn.execute("PRAGMA user_version = 12")
    conn.execute("COMMIT")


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
