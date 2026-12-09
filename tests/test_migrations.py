"""Migrations, from databases frozen at a version (tests/fixtures/db_v<N>.sql, invented rows).

Generic checks run on every fixture: the version reached, no row lost, the migrated schema
the same as a new database's, a second start changing nothing. Each migration adds its own
test of the values it writes.
"""

import sqlite3
from pathlib import Path

import pytest

from career_agent import datalock, db, migrations

FIXTURES = sorted(
    (Path(__file__).parent / "fixtures").glob("db_v*.sql"),
    key=lambda f: int(f.stem[4:]),
)
V14 = FIXTURES[0]
REPO = Path(__file__).resolve().parent.parent

# Row counts a migration changes on purpose, by the version it writes: {table: (before, after)}.
EXPECTED_CHANGES: dict[int, dict[str, tuple[int, int]]] = {}
# Columns an old database keeps that a new one doesn't have (never dropped: user data).
LEFT_ON_PURPOSE: set[tuple[str, str]] = set()


def load(fixture: Path, path: Path) -> Path:
    path.unlink(missing_ok=True)
    conn = sqlite3.connect(path)
    conn.executescript(fixture.read_text())
    conn.close()
    return path


def version_of(fixture: Path) -> int:
    return int(fixture.stem.removeprefix("db_v"))


def counts(path: Path) -> dict[str, int]:
    conn = sqlite3.connect(path)
    try:
        return {
            t: conn.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0]
            for t in migrations._tables(conn)
        }
    finally:
        conn.close()


def rows(path: Path) -> dict[str, list[tuple]]:
    conn = sqlite3.connect(path)
    try:
        return {
            t: sorted(map(tuple, conn.execute(f'SELECT * FROM "{t}"')), key=repr)
            for t in migrations._tables(conn)
        }
    finally:
        conn.close()


def schema(path: Path) -> dict:
    """Per table its columns (name, type, not null, default, pk) and its indexes."""
    conn = sqlite3.connect(path)
    try:
        out = {}
        for t in migrations._tables(conn):
            columns = {
                (r[1], r[2], r[3], r[4], r[5])
                for r in conn.execute(f'PRAGMA table_info("{t}")')
                if (t, r[1]) not in LEFT_ON_PURPOSE
            }
            indexes = {
                (r[1], r[2], r[4])  # name, unique, partial
                for r in conn.execute(f'PRAGMA index_list("{t}")')
                if r[3] == "c"  # created by CREATE INDEX, not by a constraint
            }
            out[t] = (columns, indexes)
        return out
    finally:
        conn.close()


def copies(folder: Path) -> list[Path]:
    return sorted(folder.glob("jobs.before-v*"))


def new_database(folder: Path) -> Path:
    fresh = folder / "fresh" / "jobs.db"
    migrations.migrate(fresh)
    return fresh


@pytest.mark.parametrize("fixture", FIXTURES, ids=lambda f: f.stem)
def test_a_fixture_reaches_this_version_with_every_row(fixture, tmp_db):
    load(fixture, tmp_db)
    before = counts(tmp_db)
    db.init()
    conn = sqlite3.connect(tmp_db)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == db.SCHEMA_VERSION
    assert migrations._integrity(conn) is None
    assert list(conn.execute("PRAGMA foreign_key_check")) == []
    conn.close()
    expected = dict(before)
    for step in range(version_of(fixture) + 1, db.SCHEMA_VERSION + 1):
        for table, (was, now) in EXPECTED_CHANGES.get(step, {}).items():
            assert expected[table] == was
            expected[table] = now
    assert counts(tmp_db) == expected


@pytest.mark.parametrize("fixture", FIXTURES, ids=lambda f: f.stem)
def test_a_migrated_schema_is_a_new_ones(fixture, tmp_db, tmp_path):
    load(fixture, tmp_db)
    db.init()
    assert schema(tmp_db) == schema(new_database(tmp_path))


@pytest.mark.parametrize("fixture", FIXTURES, ids=lambda f: f.stem)
def test_starting_again_changes_nothing(fixture, tmp_db):
    load(fixture, tmp_db)
    db.init()
    first, made = rows(tmp_db), copies(tmp_db.parent)
    assert db.init() is None
    assert rows(tmp_db) == first
    assert copies(tmp_db.parent) == made  # nothing to do: no copy either


def test_an_old_database_through_the_frozen_base_has_the_new_schema(tmp_db, tmp_path):
    """v13 (no by_hand) through _to_v14, then every step: the v14 frozen in migrations.py is
    db.SCHEMA's ancestor."""
    load(V14, tmp_db)
    _as_v13(tmp_db)
    db.init()
    assert schema(tmp_db) == schema(new_database(tmp_path))
    assert [p.name.split("-")[1] for p in copies(tmp_db.parent)] == ["v14"]


def test_a_newer_database_stops_the_start_untouched(tmp_db):
    conn = sqlite3.connect(tmp_db)
    conn.execute("PRAGMA user_version = 99")
    conn.close()
    before = tmp_db.read_bytes()
    with pytest.raises(migrations.MigrationError, match=r"v99, newer than this code's"):
        db.init()
    assert tmp_db.read_bytes() == before
    assert copies(tmp_db.parent) == []


def test_a_failing_step_changes_nothing(tmp_db, monkeypatch):
    load(FIXTURES[0], tmp_db)
    db.init()
    before = rows(tmp_db), schema(tmp_db), copies(tmp_db.parent)
    goal = db.SCHEMA_VERSION + 1

    def half_done(conn):
        conn.execute("ALTER TABLE jobs ADD COLUMN half TEXT")
        conn.execute("UPDATE jobs SET title = 'changed'")
        raise ValueError("halfway")

    monkeypatch.setattr(db, "SCHEMA_VERSION", goal)
    monkeypatch.setattr(migrations, "MIGRATIONS", {goal: half_done})
    with pytest.raises(migrations.MigrationError, match=f"to v{goal} failed"):
        db.init()
    conn = sqlite3.connect(tmp_db)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == goal - 1
    conn.close()
    assert (rows(tmp_db), schema(tmp_db)) == before[:2]
    assert len(copies(tmp_db.parent)) == len(before[2]) + 1  # taken before the step


def test_a_step_leaving_dangling_references_is_undone(tmp_db, monkeypatch):
    load(FIXTURES[0], tmp_db)
    db.init()
    goal = db.SCHEMA_VERSION + 1
    monkeypatch.setattr(db, "SCHEMA_VERSION", goal)
    monkeypatch.setattr(
        migrations,
        "MIGRATIONS",
        {goal: lambda conn: conn.execute("DELETE FROM applications WHERE id = 1")},
    )
    with pytest.raises(migrations.MigrationError, match="missing rows"):
        db.init()
    assert counts(tmp_db)["applications"] == 5


def test_steps_run_in_order_each_with_its_version(tmp_db, monkeypatch):
    load(FIXTURES[0], tmp_db)
    db.init()
    start = db.SCHEMA_VERSION
    seen = []

    def step(n):
        def run(conn):
            seen.append((n, conn.execute("PRAGMA user_version").fetchone()[0]))

        return run

    monkeypatch.setattr(db, "SCHEMA_VERSION", start + 2)
    monkeypatch.setattr(
        migrations,
        "MIGRATIONS",
        {start + 2: step(start + 2), start + 1: step(start + 1)},
    )
    assert migrations.migrate(tmp_db) == [start + 1, start + 2]
    assert seen == [(start + 1, start), (start + 2, start + 1)]


def test_a_new_database_gets_no_copy(tmp_path):
    fresh = new_database(tmp_path)
    assert copies(fresh.parent) == []
    conn = sqlite3.connect(fresh)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == db.SCHEMA_VERSION


def test_only_the_last_three_copies_stay(tmp_db):
    legacy = tmp_db.with_name("jobs.before-v12.db")
    legacy.write_bytes(b"")
    conn = sqlite3.connect(tmp_db)
    made = []
    for _ in range(5):
        before = set(copies(tmp_db.parent))
        made.append(migrations._backup(conn, tmp_db, 15))
        assert made[-1] not in before  # never over another copy
    conn.close()
    kept = set(copies(tmp_db.parent))
    assert legacy in kept and made[-1] in kept and len(kept) == 4


def test_tests_never_touch_the_real_data():
    assert not db.DB_PATH.resolve().is_relative_to(REPO / "data")


def test_the_data_folder_can_be_another(monkeypatch, tmp_path):
    monkeypatch.setenv(datalock.DATA_ENV, str(tmp_path))
    assert datalock.data_root() == tmp_path
    monkeypatch.delenv(datalock.DATA_ENV)
    assert datalock.data_root() == Path("data")


def test_the_check_migrates_a_copy_and_reports_it(tmp_path, monkeypatch, capsys):
    monkeypatch.delenv(datalock.DATA_ENV, raising=False)
    assert migrations.check() == 2  # never the default folder
    assert "CAREER_AGENT_DATA" in capsys.readouterr().err
    copy = tmp_path / "copy"
    copy.mkdir()
    load(FIXTURES[0], copy / "jobs.db")
    monkeypatch.setenv(datalock.DATA_ENV, str(copy))
    assert migrations.check() == 0
    out = capsys.readouterr().out
    assert f"v{db.SCHEMA_VERSION}" in out and "integrity: ok" in out
    assert "applications" in out and "chat_messages" in out


def test_migration_keeps_only_the_postings_the_user_opened(tmp_db):
    """v12 drops what searches stored but the user never opened, after copying the file."""
    tmp_db.unlink()
    c = sqlite3.connect(tmp_db)
    c.executescript(
        """
        CREATE TABLE jobs (url TEXT PRIMARY KEY, site TEXT NOT NULL, title TEXT NOT NULL, company TEXT,
          location TEXT, work_mode TEXT NOT NULL, date_posted TEXT, min_amount REAL, max_amount REAL,
          currency TEXT, description TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL);
        CREATE TABLE hits (url TEXT NOT NULL, place TEXT NOT NULL, keyword TEXT NOT NULL, seen_at TEXT NOT NULL,
          PRIMARY KEY (url, place, keyword));
        INSERT INTO jobs VALUES ('found', 'linkedin', 'Dev', NULL, NULL, 'hybrid', NULL, NULL, NULL, NULL, '', 't', 't');
        INSERT INTO jobs VALUES ('pasted', 'linkedin', 'Dev', NULL, NULL, 'hybrid', NULL, NULL, NULL, NULL, 'x', 't', 't');
        INSERT INTO hits VALUES ('found', 'zurigo|ch', 'dev', 't');
        INSERT INTO hits VALUES ('pasted', 'link', '', 't');
        INSERT INTO hits VALUES ('pasted', 'geo:7', 'dev', 't');
        PRAGMA user_version = 2;
        """
    )
    c.close()
    db.init()
    assert db.get_job("found") is None and db.get_job("pasted") is not None
    assert db.job_places("pasted") == ["geo:7"]  # where it was found outlives `hits`
    conn = sqlite3.connect(tmp_db)
    tables = {r[0] for r in conn.execute("SELECT name FROM sqlite_master")}
    assert "hits" not in tables and "board_searches" not in tables
    assert conn.execute("PRAGMA user_version").fetchone()[0] == db.SCHEMA_VERSION
    backup = sqlite3.connect(tmp_db.with_name("jobs.before-v12.db"))
    assert backup.execute("SELECT count(*) FROM jobs").fetchone()[0] == 2
    db.init()  # running again changes nothing
    assert db.get_job("pasted") is not None


def test_stopped_after_v12_a_start_keeps_the_postings_opened_from_a_link(
    tmp_db, monkeypatch
):
    tmp_db.unlink()
    c = sqlite3.connect(tmp_db)
    c.executescript(
        """
        CREATE TABLE jobs (url TEXT PRIMARY KEY, site TEXT NOT NULL, title TEXT NOT NULL, company TEXT,
          location TEXT, work_mode TEXT NOT NULL, date_posted TEXT, min_amount REAL, max_amount REAL,
          currency TEXT, description TEXT, first_seen TEXT NOT NULL, last_seen TEXT NOT NULL);
        CREATE TABLE hits (url TEXT NOT NULL, place TEXT NOT NULL, keyword TEXT NOT NULL, seen_at TEXT NOT NULL,
          PRIMARY KEY (url, place, keyword));
        INSERT INTO jobs VALUES ('found', 'linkedin', 'Dev', NULL, NULL, 'hybrid', NULL, NULL, NULL, NULL, '', 't', 't');
        INSERT INTO jobs VALUES ('pasted', 'linkedin', 'Dev', NULL, NULL, 'hybrid', NULL, NULL, NULL, NULL, 'x', 't', 't');
        INSERT INTO hits VALUES ('found', 'zurigo|ch', 'dev', 't');
        INSERT INTO hits VALUES ('pasted', 'link', '', 't');
        PRAGMA user_version = 11;
        """
    )
    c.close()
    keep = migrations._keep_opened_jobs

    def then_stopped(conn, path):
        keep(conn, path)
        raise KeyboardInterrupt  # the process ends right after v12's commit

    monkeypatch.setattr(migrations, "_keep_opened_jobs", then_stopped)
    with pytest.raises(KeyboardInterrupt):
        db.init()
    monkeypatch.setattr(migrations, "_keep_opened_jobs", keep)
    db.init()  # the next start
    assert db.get_job("found") is None and db.get_job("pasted") is not None


# --- v15: when a posting was opened -------------------------------------------------------

LINKEDIN = "https://www.linkedin.com/jobs/view/"
INDEED = "https://ch.indeed.com/viewjob?jk=0123456789abcdef"


def _as_v13(path: Path) -> None:
    """The v14 fixture as v13 had it: no by_hand. The posting saved by its application's add
    was saved within 2 seconds of it, which is how _to_v14 tells."""
    conn = sqlite3.connect(path)
    conn.execute("ALTER TABLE jobs DROP COLUMN by_hand")
    conn.execute("PRAGMA user_version = 13")
    conn.close()


@pytest.mark.parametrize("start", [14, 13])
def test_v15_opened_at_is_first_seen_unless_saved_by_an_add(tmp_db, start):
    load(V14, tmp_db)
    if start == 13:
        _as_v13(tmp_db)
    conn = sqlite3.connect(tmp_db)
    saved = dict(conn.execute("SELECT url, first_seen FROM jobs"))
    conn.close()
    db.init()
    conn = sqlite3.connect(tmp_db)
    after = {
        url: (first_seen, opened_at)
        for url, first_seen, opened_at in conn.execute(
            "SELECT url, first_seen, opened_at FROM jobs"
        )
    }
    conn.close()
    assert {url: first for url, (first, _) in after.items()} == saved  # untouched
    assert {url: opened for url, (_, opened) in after.items()} == {
        f"{LINKEDIN}4100000001": "2026-11-02T09:00:00+00:00",
        f"{LINKEDIN}4100000002": None,  # saved by its application's add
        INDEED: "2026-11-06T08:00:00+00:00",  # added for an application, opened later
        f"{LINKEDIN}4100000004": "2026-11-04T15:30:00+00:00",
        f"{LINKEDIN}4100000005": "2026-11-05T11:00:00+00:00",
    }


def test_v15_paths_from_the_fixture(tmp_db):
    from career_agent import applications

    load(V14, tmp_db)
    db.init()
    origin = {a["id"]: a["origin"] for a in applications.all_()}
    assert origin == {
        1: {"opened": True, "scored": True},  # opened, scored, then sent
        2: {"opened": False, "scored": False},  # saved by the add
        3: {"opened": False, "scored": False},  # opened after it was sent
        4: {"opened": False, "scored": False},  # no link
        5: {"opened": False, "scored": False},  # not a board's
    }
    assert applications.selection() == [
        {
            "url": f"{LINKEDIN}4100000004",
            "site": "linkedin",
            "title": "Data Engineer",
            "company": "Tailspin Analytics",
            "location": "Lausanne, Switzerland",
            "score": 2.1,
            "decision": "skip",
            "exit": "undecided",
            "scored": True,
            "at": "2026-11-04T15:40:00+00:00",
        },
        {
            "url": f"{LINKEDIN}4100000005",
            "site": "linkedin",
            "title": "Python Developer",
            "company": "Wingtip Software",
            "location": "Geneva, Switzerland",
            "score": None,
            "decision": None,
            "exit": "unscored",
            "scored": False,
            "at": "2026-11-05T11:00:00+00:00",
        },
    ]


# --- v16: one key per conversation --------------------------------------------------------


def test_v16_a_conversation_is_keyed_by_its_posting(tmp_db):
    load(V14, tmp_db)
    db.init()
    conn = sqlite3.connect(tmp_db)
    subjects = dict(conn.execute("SELECT id, subject FROM chat_messages"))
    conn.close()
    assert subjects == {
        1: "posting:linkedin:4100000001",  # a saved posting's url
        2: "posting:linkedin:4100000001",
        3: "posting:careers.example.org/jobs/77",  # an application with a link
        4: "posting:careers.example.org/jobs/77",
        5: "application:4",  # one without a link keeps its own
        6: "application:4",
        7: "posting:indeed:0123456789abcdef",  # both of one posting: one, in order
        8: "posting:indeed:0123456789abcdef",
        9: "posting:indeed:0123456789abcdef",
        10: "posting:indeed:0123456789abcdef",
        11: "application:9",  # its application removed: left as it was
    }
    # Either sheet shows the one conversation, oldest first.
    from career_agent import chat

    for s in (chat.resolve(url=INDEED), chat.resolve(application=3)):
        assert s.key == "posting:indeed:0123456789abcdef"
        assert [m["id"] for m in db.chat_messages(s.key)] == [7, 8, 9, 10]


# --- v17: a saved posting's key -------------------------------------------------------------


def test_v17_each_saved_posting_gets_its_key_and_none_is_merged(tmp_db):
    load(next(f for f in FIXTURES if version_of(f) == 16), tmp_db)
    conn = sqlite3.connect(tmp_db)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == 16
    cols = "url, site, title, work_mode, first_seen, last_seen"
    with conn:
        # The fixture's Indeed posting again, under another country's domain and saved
        # earlier; and a saved address that isn't a board's posting.
        conn.execute(
            f"INSERT INTO jobs ({cols}) VALUES (?, 'indeed', 'SRE', 'remote', ?, ?)",
            (
                "https://de.indeed.com/viewjob?jk=0123456789abcdef",
                "2026-10-30T08:00:00+00:00",
                "2026-10-30T08:00:00+00:00",
            ),
        )
        conn.execute(
            f"INSERT INTO jobs ({cols}) VALUES (?, 'linkedin', 'Dev', 'unknown', 't', 't')",
            ("https://www.linkedin.com/jobs/search/?currentJobId=",),
        )
    before = rows(tmp_db)["jobs"]
    conn.close()
    db.init()
    conn = sqlite3.connect(tmp_db)
    keys = dict(conn.execute("SELECT url, key FROM jobs"))
    conn.close()
    assert keys == {
        f"{LINKEDIN}4100000001": "linkedin:4100000001",
        f"{LINKEDIN}4100000002": "linkedin:4100000002",
        INDEED: "indeed:0123456789abcdef",
        "https://de.indeed.com/viewjob?jk=0123456789abcdef": "indeed:0123456789abcdef",
        f"{LINKEDIN}4100000004": "linkedin:4100000004",
        f"{LINKEDIN}4100000005": "linkedin:4100000005",
        # Not a posting's address: the same fallback an application's key takes.
        "https://www.linkedin.com/jobs/search/?currentJobId=": "linkedin.com/jobs/search",
    }
    after = rows(tmp_db)["jobs"]
    assert [r[:-1] for r in after] == before  # every row as it was, with its key
    # Found by its key, the first saved of the two; a LinkedIn one too.
    assert db.find_job("indeed", "0123456789abcdef", "CHF")["url"] == (
        "https://de.indeed.com/viewjob?jk=0123456789abcdef"
    )
    assert db.find_job("linkedin", "4100000004", "CHF")["title"] == "Data Engineer"
    assert db.find_job("linkedin", "4199999999", "CHF") is None


def test_a_posting_saved_from_now_on_has_its_key(tmp_db):
    db.init()
    db.save_job(
        {
            "url": "https://it.indeed.com/viewjob?jk=00000000000000aa",
            "site": "indeed",
            "title": "Backend",
            "work_mode": "remote",
        }
    )
    assert db.find_job("indeed", "00000000000000aa", "EUR")["title"] == "Backend"


def test_back_from_code_that_set_the_version_to_13(tmp_db):
    """Code from before these migrations (main until they're merged) writes v13 on a v17
    database and keeps its columns; a posting it saves meanwhile has no key nor opened_at."""
    load(next(f for f in FIXTURES if version_of(f) == 17), tmp_db)
    conn = sqlite3.connect(tmp_db)
    with conn:
        opened = dict(conn.execute("SELECT url, opened_at FROM jobs"))
        subjects = dict(conn.execute("SELECT id, subject FROM chat_messages"))
        conn.execute(
            "INSERT INTO jobs (url, site, title, work_mode, first_seen, last_seen) "
            "VALUES (?, 'linkedin', 'Dev', 'remote', 't1', 't1')",
            (f"{LINKEDIN}4100000099",),
        )
        conn.execute("PRAGMA user_version = 13")
    conn.close()
    db.init()
    conn = sqlite3.connect(tmp_db)
    assert conn.execute("PRAGMA user_version").fetchone()[0] == db.SCHEMA_VERSION
    after = dict(conn.execute("SELECT url, opened_at FROM jobs"))
    assert after == {**opened, f"{LINKEDIN}4100000099": "t1"}  # opened, as v14 read it
    assert dict(conn.execute("SELECT id, subject FROM chat_messages")) == subjects
    conn.close()
    assert db.find_job("linkedin", "4100000099", "CHF")["title"] == "Dev"
