import pytest
from fastapi.testclient import TestClient

from career_agent import boards, db
from career_agent.app import app
from career_agent.applications import posting_key
from career_agent.workers import chatter

client = TestClient(app)

JOB_ID = "4458087343"
CANONICAL = f"https://www.linkedin.com/jobs/view/{JOB_ID}"


@pytest.fixture(autouse=True)
def no_board(monkeypatch):
    """Adding an application never reads a board."""
    monkeypatch.setattr(
        boards, "open_linkedin", lambda *_: pytest.fail("asked LinkedIn")
    )
    monkeypatch.setattr(boards, "open_indeed", lambda *_: pytest.fail("asked Indeed"))


def add(**kw):
    return client.post("/api/applications", json={"title": "Backend Engineer"} | kw)


def test_posting_keys_follow_the_posting_not_the_link():
    assert (
        posting_key(f"https://it.linkedin.com/jobs/view/backend-{JOB_ID}?trk=x")
        == f"linkedin:{JOB_ID}"
    )
    assert (
        posting_key(f"linkedin.com/jobs/search?currentJobId={JOB_ID}")
        == f"linkedin:{JOB_ID}"
    )
    assert (
        posting_key("https://it.indeed.com/jobs?vjk=0123456789abcdef")
        == "indeed:0123456789abcdef"
    )
    assert (
        posting_key("https://www.careers.acme.ch/jobs/42/") == "careers.acme.ch/jobs/42"
    )
    assert posting_key("  ") is None


def test_an_application_from_another_site_keeps_its_text():
    r = add(
        url="https://careers.acme.ch/jobs/42",
        company=" Acme ",
        description="We build Go services.",
        status="saved",
    )
    assert r.status_code == 200 and r.json()["created"] is True
    a = r.json()["application"]
    assert (a["site"], a["company"], a["posting"]["description"]) == (
        "other",
        "Acme",
        "We build Go services.",
    )
    assert [e["status"] for e in a["events"]] == ["saved"]
    # The same posting again: the one tracked comes back.
    again = add(url="careers.acme.ch/jobs/42?utm=x")
    assert (
        again.json()["created"] is False
        and again.json()["application"]["id"] == a["id"]
    )
    # Without a link, nothing to match: each is its own.
    assert add().json()["created"] and add().json()["created"]


def test_a_board_posting_takes_the_saved_text_and_score():
    db.save_job(
        {
            "url": CANONICAL,
            "site": "linkedin",
            "title": "Platform Engineer",
            "company": "Helvetia",
            "location": "Basel",
            "work_mode": "hybrid",
            "description": "Kubernetes at scale.",
        }
    )
    sid = db.create_score(CANONICAL, None, "x", "claude", None)
    db.update_score(sid, status="ready", value=4.2, decision="apply")
    a = add(url=f"https://it.linkedin.com/jobs/view/platform-{JOB_ID}").json()[
        "application"
    ]
    assert a["url"] == CANONICAL and a["site"] == "linkedin"
    assert (a["company"], a["location"]) == ("Helvetia", "Basel")
    assert a["posting"]["description"] == "Kubernetes at scale."
    assert a["score"] == {"value": 4.2, "decision": "apply"}


def test_pasted_text_for_an_unsaved_board_posting_is_saved_as_a_posting():
    a = add(url=CANONICAL, company="Acme", description="Go and Kubernetes.").json()[
        "application"
    ]
    assert a["posting"]["description"] == "Go and Kubernetes."
    assert db.find_job("linkedin", JOB_ID, "CHF")["description"] == "Go and Kubernetes."


def test_status_notes_posting_and_removal():
    a = add(status="applied").json()["application"]
    patch = lambda **kw: client.patch(f"/api/applications/{a['id']}", json=kw)
    patch(status="interview")
    patch(status="interview")  # the same again: no new event
    b = patch(notes="Call with Anna", posting="  Pasted later.  ").json()
    assert [e["status"] for e in b["events"]] == ["applied", "interview"]
    assert (
        b["notes"] == "Call with Anna"
        and b["posting"]["description"] == "Pasted later."
    )
    assert client.patch("/api/applications/999", json={"notes": "x"}).status_code == 404
    assert (
        client.patch(
            f"/api/applications/{a['id']}", json={"status": "nope"}
        ).status_code
        == 422
    )
    assert client.delete(f"/api/applications/{a['id']}").json() == {"ok": True}
    assert client.get("/api/applications").json() == []
    assert client.delete(f"/api/applications/{a['id']}").status_code == 404


def test_the_list_is_newest_first():
    add(title="First")
    add(title="Second")
    assert [a["title"] for a in client.get("/api/applications").json()] == [
        "Second",
        "First",
    ]


def test_a_blank_title_is_refused():
    assert add(title="   ").status_code == 422


def test_pasted_text_fills_a_saved_posting_the_board_left_empty():
    db.save_job(
        {
            "url": CANONICAL,
            "site": "linkedin",
            "title": "Platform Engineer",
            "company": "Helvetia",
            "location": "Basel",
            "work_mode": "unknown",
            "description": None,
        }
    )
    add(url=CANONICAL, description="Kubernetes, hybrid in Basel.")
    assert (
        db.find_job("linkedin", JOB_ID, "CHF")["description"]
        == "Kubernetes, hybrid in Basel."
    )


def test_two_adds_of_one_posting_at_once_give_one_application(monkeypatch):
    from career_agent import applications

    first = add(url="https://careers.acme.ch/jobs/42").json()["application"]
    # The second request checked for a duplicate before the first one's insert landed:
    # its own insert then hits the unique key.
    real, calls = applications._by_key, []

    def late(key):
        calls.append(key)
        return None if len(calls) == 1 else real(key)

    monkeypatch.setattr(applications, "_by_key", late)
    r = add(url="careers.acme.ch/jobs/42")
    assert r.status_code == 200
    assert r.json()["created"] is False and r.json()["application"]["id"] == first["id"]


def test_the_cv_sent_is_kept():
    assert add(cv="modern").json()["application"]["cv"] == "modern"
    saved = add(status="saved").json()["application"]
    assert saved["cv"] is None
    # Sent later, with the CV generated meanwhile; a later one doesn't replace it.
    url = f"/api/applications/{saved['id']}"
    assert (
        client.patch(url, json={"status": "applied", "cv": "standard"}).json()["cv"]
        == "standard"
    )
    assert client.patch(url, json={"cv": "modern"}).json()["cv"] == "standard"


def test_an_application_added_later_keeps_the_date_it_was_sent():
    a = add(status="applied", at="2026-03-02T09:30:00+01:00").json()["application"]
    assert a["events"][0]["at"] == "2026-03-02T08:30:00+00:00"
    # Without a zone: UTC.
    b = add(title="Other", at="2026-03-05T10:00:00").json()["application"]
    assert b["events"][0]["at"] == "2026-03-05T10:00:00+00:00"
    r = add(title="Later", at="2999-01-01T00:00:00Z")
    assert r.status_code == 422 and "futuro" in r.json()["detail"]


def test_a_status_can_be_dated_again_within_its_neighbours():
    a = add(status="applied", at="2026-03-02T09:00:00Z").json()["application"]
    a = client.patch(
        f"/api/applications/{a['id']}", json={"status": "interview"}
    ).json()
    sent, interview = a["events"]
    move = lambda e, at: client.patch(
        f"/api/applications/{a['id']}/events/{e['id']}", json={"at": at}
    )

    r = move(interview, "2026-03-10T15:00:00Z")
    assert r.status_code == 200
    assert [e["at"] for e in r.json()["events"]] == [
        "2026-03-02T09:00:00+00:00",
        "2026-03-10T15:00:00+00:00",
    ]
    # Not before the status before it, nor after the one after it, nor ahead of now.
    assert move(interview, "2026-03-01T00:00:00Z").status_code == 422
    assert move(sent, "2026-03-11T00:00:00Z").status_code == 422
    assert move(interview, "2999-01-01T00:00:00Z").status_code == 422
    assert (
        move(sent, "2026-03-10T15:00:00Z").status_code == 200
    )  # the same moment is fine

    other = add(title="Other").json()["application"]
    assert (
        client.patch(
            f"/api/applications/{other['id']}/events/{sent['id']}",
            json={"at": "2026-03-01T00:00:00Z"},
        ).status_code
        == 404
    )
    # A status that isn't there is not found, whatever the date.
    r = client.patch(
        f"/api/applications/{a['id']}/events/999", json={"at": "2999-01-01T00:00:00Z"}
    )
    assert r.status_code == 404


def test_a_status_set_by_mistake_can_be_taken_out_of_the_history():
    a = add(status="applied", at="2026-03-02T09:00:00Z").json()["application"]
    for status in ("offer", "applied", "interview"):
        a = client.patch(f"/api/applications/{a['id']}", json={"status": status}).json()
    sent, offer, _again, interview = a["events"]
    remove = lambda e, app=a: client.delete(
        f"/api/applications/{app['id']}/events/{e['id']}"
    )

    # Without the offer, the two "applied" around it are one: the earlier.
    r = remove(offer)
    assert r.status_code == 200
    assert [(e["id"], e["status"]) for e in r.json()["events"]] == [
        (sent["id"], "applied"),
        (interview["id"], "interview"),
    ]
    assert r.json()["events"][0]["at"] == "2026-03-02T09:00:00+00:00"
    assert remove(offer).status_code == 404  # gone already
    # The latest one: the application is back at the status before it.
    r = remove(interview)
    assert [e["status"] for e in r.json()["events"]] == ["applied"]
    # An application always has a status.
    r = remove(sent)
    assert r.status_code == 422 and "unico stato" in r.json()["detail"]
    assert len(client.get("/api/applications").json()[0]["events"]) == 1

    other = add(title="Other").json()["application"]
    assert remove(sent, other).status_code == 404  # another application's status
    assert client.delete("/api/applications/999/events/1").status_code == 404


def test_removing_the_first_or_last_status_merges_nothing():
    a = add(status="saved").json()["application"]
    for status in ("applied", "saved", "applied"):
        a = client.patch(f"/api/applications/{a['id']}", json={"status": status}).json()
    first, *_rest, last = a["events"]
    r = client.delete(f"/api/applications/{a['id']}/events/{first['id']}")
    assert [e["status"] for e in r.json()["events"]] == ["applied", "saved", "applied"]
    r = client.delete(f"/api/applications/{a['id']}/events/{last['id']}")
    assert [e["status"] for e in r.json()["events"]] == ["applied", "saved"]


def test_an_application_that_isn_t_there_can_t_be_deleted(monkeypatch):
    stopped = []
    monkeypatch.setattr(chatter, "stop", stopped.append)
    assert client.delete("/api/applications/999").status_code == 404
    assert stopped == []
    a = add().json()["application"]
    assert client.delete(f"/api/applications/{a['id']}").status_code == 200
    assert stopped == [f"application:{a['id']}"]


def test_the_selection_lists_the_postings_opened_scored_and_hidden():
    other = "https://www.linkedin.com/jobs/view/4400000001"
    for url in (CANONICAL, other):
        db.save_job(
            {
                "url": url,
                "site": "linkedin",
                "title": "Platform Engineer",
                "work_mode": "hybrid",
                "description": "Kubernetes at scale.",
            }
        )
    first = db.create_score(CANONICAL, None, "x", "claude", None)
    db.update_score(first, status="ready", value=3.0, decision="consider")
    again = db.create_score(CANONICAL, None, "y", "claude", None)
    db.update_score(again, status="ready", value=4.2, decision="apply")
    db.create_score(other, None, "x", "claude", None)  # still running: not scored
    db.dismiss(other, "linkedin", "Platform Engineer", None)

    s = client.get("/api/applications/selection").json()
    by = {p["url"]: p for p in s["postings"]}
    assert by[CANONICAL]["opened"] and by[CANONICAL]["decision"] == "apply"
    # What the list shows of it, and the latest score.
    assert (
        by[CANONICAL]["title"] == "Platform Engineer"
        and by[CANONICAL]["site"] == "linkedin"
    )
    assert by[CANONICAL]["score"] == 4.2
    assert by[other]["score"] is None
    # The latest score's date and decision.
    assert by[CANONICAL]["scored"] is not None
    assert by[other]["scored"] is None and by[other]["decision"] is None
    assert [d["url"] for d in s["dismissed"]] == [other]


def test_a_posting_saved_by_adding_its_application_is_not_in_the_selection(
    monkeypatch,
):
    # Pasted with the link when adding: never opened before applying, even once the
    # application is removed.
    a = add(
        url=CANONICAL, description="Go and Kubernetes.", at="2026-11-03T09:00:00Z"
    ).json()["application"]
    assert client.get("/api/applications/selection").json()["postings"] == []
    client.delete(f"/api/applications/{a['id']}")
    assert client.get("/api/applications/selection").json()["postings"] == []
    # One opened before its application stays, with when it was opened.
    other = "https://www.linkedin.com/jobs/view/4400000001"
    monkeypatch.setattr(db, "_now", lambda: "2026-12-02T08:00:00+00:00")
    db.save_job(
        {"url": other, "site": "linkedin", "title": "SRE", "work_mode": "remote"}
    )
    add(url=other, title="SRE")
    postings = client.get("/api/applications/selection").json()["postings"]
    assert [(p["url"], p["opened"]) for p in postings] == [
        (other, "2026-12-02T08:00:00+00:00")
    ]


def test_a_posting_already_tracked_comes_back_whatever_the_date():
    first = add(url=CANONICAL).json()["application"]
    r = add(url=CANONICAL, at="2999-01-01T00:00:00Z")
    assert r.status_code == 200 and r.json() == {"application": first, "created": False}


def test_opening_a_posting_saved_by_an_add_makes_it_the_selections():
    add(url=CANONICAL, description="Go and Kubernetes.")
    assert client.get("/api/applications/selection").json()["postings"] == []
    client.post("/api/jobs/open", json={"url": CANONICAL, "currency": "CHF"})
    urls = [
        p["url"] for p in client.get("/api/applications/selection").json()["postings"]
    ]
    assert urls == [CANONICAL]


def test_the_upgrade_flags_the_postings_an_add_saved_before(tmp_path, monkeypatch):
    # A v13 database: a posting saved with its application, in the same request.
    monkeypatch.setattr(db, "DB_PATH", tmp_path / "v13.db")
    db.init()
    other = "https://www.linkedin.com/jobs/view/4400000002"
    db.save_job(
        {"url": CANONICAL, "site": "linkedin", "title": "A", "work_mode": "remote"}
    )
    db.save_job({"url": other, "site": "linkedin", "title": "B", "work_mode": "remote"})
    with db.connect() as conn:
        conn.execute("ALTER TABLE jobs DROP COLUMN by_hand")
        conn.execute("UPDATE jobs SET first_seen = '2026-11-01T10:00:00+00:00'")
        for url, created in (
            (CANONICAL, "2026-11-01T10:00:01+00:00"),  # saved by the add
            (other, "2026-11-03T09:00:00+00:00"),  # opened two days before
        ):
            conn.execute(
                "INSERT INTO applications (key, url, site, title, company, location, "
                "notes, created_at, updated_at) VALUES (?, ?, 'linkedin', 't', '', '', '', ?, ?)",
                (url, url, created, created),
            )
        conn.execute("PRAGMA user_version = 13")
    db.init()
    assert [p["url"] for p in db.selection()["postings"]] == [other]
