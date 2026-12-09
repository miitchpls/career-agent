"""The server's answers the UI reads, kept as examples in tests/contract/*.json.

Each test makes one answer from invented data, with the clock fixed, and compares it with its
file: a field renamed, removed or of another type fails here. web/src/lib/contract.test.ts
assigns the same files to the UI's types, so `tsc -b` fails until the UI follows. After a
change on purpose, `uv run pytest tests/test_contract.py --update-contract` writes the files
again; the diff shows what the UI now gets.
"""

import json
import time
from datetime import UTC, datetime
from pathlib import Path

import pytest
import test_score as scoring
import test_tailor as tailoring
from fastapi.testclient import TestClient

from career_agent import applications, db, feed
from career_agent.app import app, scorer, tailorer
from career_agent.links import posting_key
from career_agent.query import Query, plan

client = TestClient(app)
CONTRACT = Path(__file__).parent / "contract"
NOW = "2026-11-20T09:00:00+00:00"


class FixedDatetime(datetime):
    @classmethod
    def now(cls, tz=None):
        return datetime.fromisoformat(NOW).astimezone(tz or UTC)


@pytest.fixture(autouse=True)
def fixed_clock(monkeypatch):
    """Every date the server writes is NOW; dates in the past are given."""
    monkeypatch.setattr(db, "_now", lambda: NOW)
    monkeypatch.setattr(applications, "_now", lambda: NOW)
    monkeypatch.setattr(feed, "datetime", FixedDatetime)  # when the search was read


@pytest.fixture(autouse=True)
def runs_end():
    """A background run must end before the next test swaps the database."""
    yield
    for _ in range(500):
        if scorer.idle() and tailorer.idle():
            return
        time.sleep(0.01)
    raise AssertionError("a run outlived its test")


def same_as_file(name: str, answer, request) -> None:
    path = CONTRACT / f"{name}.json"
    text = json.dumps(answer, indent=2, ensure_ascii=False) + "\n"
    if request.config.getoption("--update-contract"):
        CONTRACT.mkdir(exist_ok=True)
        path.write_text(text, encoding="utf-8")
        return
    assert path.exists(), f"{path.name} is missing: run with --update-contract"
    assert json.loads(path.read_text(encoding="utf-8")) == answer, (
        f"the server's answer changed: if on purpose, run with --update-contract and "
        f"update the UI's types (web/src/lib/contract.test.ts) - {path.name}"
    )


def ok(r):
    assert r.status_code < 300, r.text
    return r.json()


def _applications():
    """Three applications: one from a posting opened and scored in the app, one by hand from
    another site's page, one without a link; and a posting opened and never tracked."""
    opened = "https://www.linkedin.com/jobs/view/4300000001"
    db.save_job(
        {
            "url": opened,
            "site": "linkedin",
            "title": "Backend Engineer",
            "company": "Northwind Labs",
            "location": "Zurich, Switzerland",
            "work_mode": "hybrid",
            "description": "Python services.",
        }
    )
    db.mark_opened(opened)
    s = db.create_score(opened, None, "x", "claude", None)
    db.update_score(s, status="ready", value=4.2, decision="apply")
    left = "https://www.linkedin.com/jobs/view/4300000002"
    db.save_job(
        {
            "url": left,
            "site": "linkedin",
            "title": "Data Engineer",
            "company": "Tailspin Analytics",
            "location": "Basel, Switzerland",
            "work_mode": "onsite",
            "description": "Spark pipelines.",
        }
    )
    db.mark_opened(left)
    a = ok(
        client.post(
            "/api/applications", json={"url": opened, "title": "Backend Engineer"}
        )
    )
    ok(
        client.patch(
            f"/api/applications/{a['application']['id']}", json={"status": "interview"}
        )
    )
    ok(
        client.post(
            "/api/applications",
            json={
                "url": "https://careers.example.org/jobs/77",
                "title": "Site Reliability Engineer",
                "company": "Contoso Systems",
                "location": "Bern",
                "description": "On-call rotations.",
                "at": "2026-11-10T08:00:00+00:00",
            },
        )
    )
    ok(
        client.post(
            "/api/applications",
            json={"title": "Python Developer", "company": "Wingtip", "status": "saved"},
        )
    )


def test_applications(request):
    _applications()
    same_as_file("applications", ok(client.get("/api/applications")), request)


def test_selection(request):
    _applications()
    same_as_file("selection", ok(client.get("/api/applications/selection")), request)


def test_export_preview(request):
    _applications()
    body = {
        "columns": ["sent", "company", "title", "status", "score"],
        "format": "xlsx",
        "tz": "Europe/Zurich",
        "statuses": ["applied", "interview"],
    }
    r = client.post(
        "/api/applications/export/preview", json=body, headers={"Accept-Language": "en"}
    )
    same_as_file("export_preview", ok(r), request)


def test_chat(request):
    url = "https://www.linkedin.com/jobs/view/4300000001"
    db.save_job(
        {
            "url": url,
            "site": "linkedin",
            "title": "Backend Engineer",
            "work_mode": "remote",
        }
    )
    key = f"posting:{posting_key(url)}"
    answer = db.create_chat_turn(key, "Is the salary negotiable?", "claude", "sonnet")
    db.update_chat(answer, status="ready", text="The posting doesn't say.")
    failed = db.create_chat_turn(key, "And the team size?", "claude", None)
    db.update_chat(failed, status="failed", error="The answer didn't come.")
    same_as_file("chat", ok(client.get("/api/chat", params={"url": url})), request)


def test_score(request, monkeypatch):
    scoring._engine(monkeypatch, scoring.answer())
    db.save_job(scoring.JOB)
    ok(client.put("/api/profile", json={"profile": scoring.PROFILE}))
    ok(client.post("/api/jobs/score", json={"url": scoring.URL}))
    scoring._settled()
    state = ok(client.get("/api/jobs/score", params={"url": scoring.URL}))
    assert state["score"]["status"] == "ready"
    same_as_file("score", state, request)


def test_cv(request, monkeypatch):
    tailoring._engine(monkeypatch, tailoring.answer())
    db.save_job(tailoring.JOB)
    ok(client.put("/api/profile", json={"profile": tailoring.PROFILE}))
    ok(client.post("/api/jobs/cv", json={"url": tailoring.URL, "language": "en"}))
    tailoring._settled()
    state = ok(client.get("/api/jobs/cv", params={"url": tailoring.URL}))
    assert state["cv"]["status"] == "ready"
    same_as_file("cv", state, request)


def test_feed(request):
    q = Query.model_validate(
        {
            "scopes": [{"places": [{"city": "Zurigo", "country": "ch"}]}],
            "title_any": ["python"],
            "sites": ["linkedin"],
        }
    )
    (pq,), _, _ = plan(q)
    row = {
        "site": "linkedin",
        "company": "Northwind Labs",
        "location": "Zurich, Switzerland",
        "work_mode": "hybrid",
        "job_type": ",fulltime,",
        "date_posted": "2026-11-18",
        "min_amount": 100000.0,
        "max_amount": 120000.0,
        "currency": "CHF",
        "description": None,
    }
    seen = {
        **row,
        "url": "https://www.linkedin.com/jobs/view/4300000003",
        "title": "Python Developer",
    }
    fresh = {
        **row,
        "url": "https://www.linkedin.com/jobs/view/4300000004",
        "title": "Python Engineer",
    }
    db.save_job({**seen, "description": "Django and PostgreSQL."})
    db.mark_opened(seen["url"])
    feed.add_page(
        feed.key(pq, q, "relevant"), pq, "relevant", [seen, fresh], set(), 25, True
    )
    body = {"query": q.model_dump(mode="json"), "order": "relevant"}
    same_as_file("feed", ok(client.post("/api/feed", json=body)), request)
