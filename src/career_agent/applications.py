"""Applications: the postings the user follows or applied to, and how each one is going.

Each keeps its own copy of the posting's text, taken when it's added, so its history survives
the posting being taken down or the saved postings being cleared. A posting is tracked once:
its key is the board's id for a LinkedIn or Indeed link (whatever form the link takes), host
and path for any other site; one added without a link has no key.
"""

from datetime import UTC, datetime, timedelta
from typing import Literal
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator

from . import db, job_link

Status = Literal[
    "saved",
    "applied",
    "screening",
    "interview",
    "offer",
    "rejected",
    "ghosted",
    "withdrawn",
]


class NewApplication(BaseModel):
    url: str = Field("", max_length=2000)
    title: str = Field(min_length=1, max_length=300)
    company: str = Field("", max_length=300)
    location: str = Field("", max_length=300)
    description: str = Field("", max_length=50_000)
    status: Status = "applied"
    cv: str | None = Field(
        None, max_length=100
    )  # the CV template sent, if one was generated
    at: datetime | None = None  # when the status was reached, if not now (a past date)

    @field_validator("title")
    @classmethod
    def _title(cls, v: str) -> str:
        v = " ".join(v.split())
        if not v:
            raise ValueError("title is empty")
        return v


class ApplicationPatch(BaseModel):
    status: Status | None = None
    notes: str | None = Field(None, max_length=20_000)
    posting: str | None = Field(None, max_length=50_000)
    cv: str | None = Field(None, max_length=100)  # the CV template sent, once it is


class EventPatch(BaseModel):
    at: datetime  # the new date of a status in the history


class DateError(ValueError):
    """A change the history can't take (a date, a removal); `key` names its message (i18n)."""

    def __init__(self, key: str):
        super().__init__(key)
        self.key = key


# A clock a little ahead of the server's still dates things "now", not in the future.
_SKEW = timedelta(minutes=5)


def _now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


def _stamp(at: datetime) -> str:
    """A date as stored, in UTC; one without a zone is taken as UTC. Never in the future."""
    at = (at if at.tzinfo else at.replace(tzinfo=UTC)).astimezone(UTC)
    now = datetime.now(UTC)
    if at > now + _SKEW:
        raise DateError("date_in_future")
    return min(at, now).isoformat(timespec="seconds")


def posting_key(url: str) -> str | None:
    """One key per posting (mirrors web/src/lib/job-link.ts postingKey); None without a link."""
    url = url.strip()
    if not url:
        return None
    link = job_link.parse(url)
    if link:
        return f"{link.site}:{link.key}"
    u = urlparse(url if "://" in url else f"https://{url}")
    host = (u.hostname or "").lower().removeprefix("www.")
    return f"{host}{u.path.rstrip('/')}" if host else url


def add(body: NewApplication, currency: str = "CHF") -> tuple[dict, bool]:
    """Track a posting; the one already tracked, and False, when it is.

    A LinkedIn or Indeed link is stored as the board's canonical address. Its text comes from
    what was pasted, else from the saved posting (never from the board: reading it is the
    caller's choice). Pasted text for a board posting not saved yet is saved as one too, so it
    can be scored like any other.
    """
    url = body.url.strip()
    key = posting_key(url)
    if key and (known := _by_key(key)):
        return known, False
    since = _stamp(body.at) if body.at else None
    link = job_link.parse(url) if url else None
    title, company, location = (
        " ".join(x.split()) for x in (body.title, body.company, body.location)
    )
    text = body.description.strip()
    if link:
        saved = job_link.saved_job(url, currency)
        # Pasted text saves the posting, or fills one the board left without text.
        # Saved this way, it isn't opened (opened_at stays NULL): the application counts as
        # added by hand.
        if text and not (saved and (saved.get("description") or "").strip()):
            saved, _ = job_link.paste_job(url, title, company, location, text, currency)
        if saved:
            url = saved["url"]
            company = company or (saved.get("company") or "")
            location = location or (saved.get("location") or "")
            text = text or (saved.get("description") or "").strip()
        else:
            url = link.url
    site = link.site if link else "other"
    now = _now()
    with db.write() as conn:
        # Checked again in the transaction: one added meanwhile by another request stands.
        row = (
            conn.execute("SELECT id FROM applications WHERE key = ?", (key,)).fetchone()
            if key
            else None
        )
        app_id = (
            row["id"]
            if row
            else _insert(
                conn,
                key,
                url,
                site,
                title,
                company,
                location,
                text,
                body.status,
                body.cv,
                now,
                since or now,
            )
        )
    return get(app_id), row is None


def _insert(
    conn, key, url, site, title, company, location, text, status, cv, now, since
) -> int:
    cur = conn.execute(
        "INSERT INTO applications (key, url, site, title, company, location, posting, "
        "posting_saved_at, notes, cv, created_at, updated_at) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?)",
        (
            key,
            url,
            site,
            title,
            company,
            location,
            text or None,
            now if text else None,
            cv,
            now,
            now,
        ),
    )
    app_id = cur.lastrowid
    conn.execute(
        "INSERT INTO application_events (application_id, status, at) VALUES (?, ?, ?)",
        (app_id, status, since),
    )
    return app_id


def update(app_id: int, patch: ApplicationPatch) -> dict | None:
    """A new status (dated now; the same one again changes nothing), notes, a posting copy, or
    the CV sent (kept once known: a later one doesn't replace it)."""
    now = _now()
    with db.write() as conn:
        app = conn.execute(
            "SELECT cv, (SELECT status FROM application_events WHERE application_id = a.id "
            "ORDER BY id DESC LIMIT 1) AS status FROM applications a WHERE id = ?",
            (app_id,),
        ).fetchone()
        if app is None:
            return None
        if patch.status and patch.status != app["status"]:
            conn.execute(
                "INSERT INTO application_events (application_id, status, at) VALUES (?, ?, ?)",
                (app_id, patch.status, now),
            )
        if patch.notes is not None:
            conn.execute(
                "UPDATE applications SET notes = ? WHERE id = ?", (patch.notes, app_id)
            )
        if patch.cv and not app["cv"]:
            conn.execute(
                "UPDATE applications SET cv = ? WHERE id = ?", (patch.cv, app_id)
            )
        if patch.posting is not None:
            text = patch.posting.strip()
            conn.execute(
                "UPDATE applications SET posting = ?, posting_saved_at = ? WHERE id = ?",
                (text or None, now if text else None, app_id),
            )
        conn.execute(
            "UPDATE applications SET updated_at = ? WHERE id = ?", (now, app_id)
        )
    return get(app_id)


def move_event(app_id: int, event_id: int, at: datetime) -> dict | None:
    """Date a status of the history again: not in the future, and between the statuses before
    and after it, so the history keeps its order. None when the application or the status is gone.
    """
    with db.write() as conn:
        rows = conn.execute(
            "SELECT id, at FROM application_events WHERE application_id = ? ORDER BY id",
            (app_id,),
        ).fetchall()
        ids = [r["id"] for r in rows]
        if event_id not in ids:
            return None  # checked first: a missing status is no wrong date
        stamp = _stamp(at)
        i = ids.index(event_id)
        before = rows[i - 1]["at"] if i > 0 else None
        after = rows[i + 1]["at"] if i + 1 < len(rows) else None
        if (before and _instant(stamp) < _instant(before)) or (
            after and _instant(stamp) > _instant(after)
        ):
            raise DateError("date_out_of_order")
        conn.execute(
            "UPDATE application_events SET at = ? WHERE id = ?", (stamp, event_id)
        )
        conn.execute(
            "UPDATE applications SET updated_at = ? WHERE id = ?", (_now(), app_id)
        )
    return get(app_id)


def remove_event(app_id: int, event_id: int) -> dict | None:
    """Take a status out of the history, as if it was never reached (one set by mistake).
    Two statuses left next to each other that are the same become one, with the earlier date:
    the history never holds a status twice in a row. None when the application or the status
    is gone; DateError when it's the only one (an application always has a status)."""
    with db.write() as conn:
        rows = conn.execute(
            "SELECT id, status FROM application_events WHERE application_id = ? ORDER BY id",
            (app_id,),
        ).fetchall()
        ids = [r["id"] for r in rows]
        if event_id not in ids:
            return None
        if len(rows) == 1:
            raise DateError("event_only")
        i = ids.index(event_id)
        gone = [event_id]
        if 0 < i < len(rows) - 1 and rows[i - 1]["status"] == rows[i + 1]["status"]:
            gone.append(rows[i + 1]["id"])
        conn.executemany(
            "DELETE FROM application_events WHERE id = ?", [(x,) for x in gone]
        )
        conn.execute(
            "UPDATE applications SET updated_at = ? WHERE id = ?", (_now(), app_id)
        )
    return get(app_id)


def _instant(iso: str) -> datetime:
    at = datetime.fromisoformat(iso)
    return at if at.tzinfo else at.replace(tzinfo=UTC)


def delete(app_id: int) -> bool:
    """Remove an application with its history, notes and its own conversation (one about a
    saved posting stays with the posting)."""
    with db.connect() as conn:
        gone = (
            conn.execute("DELETE FROM applications WHERE id = ?", (app_id,)).rowcount
            > 0
        )
    if gone:
        db.clear_chat(f"application:{app_id}")
    return gone


def ids_for(url: str) -> list[int]:
    """The applications tracking a posting by its (canonical) link."""
    with db.connect() as conn:
        return [
            r["id"]
            for r in conn.execute("SELECT id FROM applications WHERE url = ?", (url,))
        ]


def get(app_id: int) -> dict | None:
    rows = _rows("WHERE a.id = ?", (app_id,))
    return rows[0] if rows else None


def all_() -> list[dict]:
    return _rows("", ())


def _by_key(key: str) -> dict | None:
    rows = _rows("WHERE a.key = ?", (key,))
    return rows[0] if rows else None


def sent_at(app: dict) -> str:
    """When it was sent; for one not sent yet, when it was added. The one definition: the
    export, the chart and the list read it (`sentAt`)."""
    events = app["events"]
    return next((e["at"] for e in events if e["status"] == "applied"), events[0]["at"])


def _origin(posting: dict | None, sent: str) -> dict:
    """Where an application came from, for the chart: its posting opened in the app before it
    was sent (or added), and scored before too; else it was added by hand. Same instant
    counts as before."""

    def before(iso: str | None) -> bool:
        return iso is not None and _instant(iso) <= _instant(sent)

    opened = posting is not None and before(posting["opened"])
    return {"opened": opened, "scored": opened and before(posting["scored"])}


def _opened_by_key() -> dict[str, dict]:
    """The postings opened in the app, by posting key (the first opened, for two with one)."""
    out: dict[str, dict] = {}
    for p in db.opened_postings():
        if key := posting_key(p["url"]):
            out.setdefault(key, p)
    return out


Exit = Literal["dismissed", "undecided", "unscored"]


def selection() -> list[dict]:
    """The postings opened in the app and never tracked, each with where it stopped (hidden,
    scored and left, never scored) and the date that puts it in a period: when hidden, else
    when last scored, else when opened."""
    with db.connect() as conn:
        tracked = {
            r["key"]
            for r in conn.execute("SELECT key FROM applications WHERE key IS NOT NULL")
        }
    hidden: dict[str, str] = {}
    for h in db.hidden_postings():
        if key := posting_key(h["url"]):
            hidden.setdefault(key, h["at"])
    out = []
    for key, p in _opened_by_key().items():
        if key in tracked:
            continue
        hid = hidden.get(key)
        exit: Exit = "dismissed" if hid else "undecided" if p["scored"] else "unscored"
        out.append(
            {
                "url": p["url"],
                "site": p["site"],
                "title": p["title"],
                "company": p["company"],
                "location": p["location"],
                "score": p["score"],
                "decision": p["decision"],
                "exit": exit,
                "scored": p["scored"] is not None,
                "at": hid or p["lastScored"] or p["opened"],
            }
        )
    return out


def _rows(where: str, params: tuple) -> list[dict]:
    """Applications with their events (oldest first), their posting's last finished score,
    when sent and where they came from."""
    with db.connect() as conn:
        rows = conn.execute(
            f"SELECT a.*, s.value AS score_value, s.decision AS score_decision "
            f"FROM applications a LEFT JOIN job_scores s ON s.id = ("
            f"  SELECT max(id) FROM job_scores WHERE url = a.url AND status = 'ready') "
            f"{where} ORDER BY a.id DESC",
            params,
        ).fetchall()
        ids = [r["id"] for r in rows]
        events: dict[int, list[dict]] = {i: [] for i in ids}
        if ids:
            for e in conn.execute(
                f"SELECT id, application_id, status, at FROM application_events "
                f"WHERE application_id IN ({', '.join('?' * len(ids))}) ORDER BY id",
                ids,
            ):
                events[e["application_id"]].append(
                    {"id": e["id"], "status": e["status"], "at": e["at"]}
                )
    out = [
        {
            "id": r["id"],
            "url": r["url"],
            "site": r["site"],
            "title": r["title"],
            "company": r["company"],
            "location": r["location"],
            "score": {"value": r["score_value"], "decision": r["score_decision"]}
            if r["score_value"] is not None
            else None,
            "cv": r["cv"],
            "posting": {"description": r["posting"], "savedAt": r["posting_saved_at"]}
            if r["posting"]
            else None,
            "notes": r["notes"],
            "events": events[r["id"]],
        }
        for r in rows
    ]
    opened = _opened_by_key() if out else {}
    for a, r in zip(out, rows, strict=True):
        a["sentAt"] = sent_at(a)
        a["origin"] = _origin(opened.get(r["key"]) if r["key"] else None, a["sentAt"])
    return out
