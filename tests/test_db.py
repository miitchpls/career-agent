import threading

import pytest

from career_agent import db
from career_agent.query import Query


def job(url: str, **kw) -> dict:
    return {
        "url": url,
        "site": "linkedin",
        "title": "Python developer",
        "work_mode": "remote",
        **kw,
    }


def test_an_opened_posting_is_stored_once():
    assert db.save_job(job("a")) is True
    assert db.save_job(job("a", title="Changed")) is False
    assert db.get_job("a")["title"] == "Python developer"
    assert db.job_places("a") == []
    db.save_job(job("a"), ["geo:1", "*"])
    assert db.job_places("a") == ["*", "geo:1"]
    assert db.count_opened(["a", "b"]) == 1
    item = db.opened(["a", "b"], "CHF", {})["a"]
    assert item["opened"] and item["score"] is None and item["has_cv"] is False


def test_saved_search_names_are_case_insensitive():
    q = Query.model_validate({"title_any": ["python"]})
    first, created = db.save_search("Milano python", q)
    again, created_again = db.save_search("milano python", q)
    assert created and not created_again and first["id"] == again["id"]
    assert [s["name"] for s in db.list_saved()] == ["milano python"]


def _at_once(n: int, fn) -> list:
    """`fn()` in n threads released together; their results."""
    gate = threading.Barrier(n)
    results: list = [None] * n

    def run(i):
        gate.wait()
        results[i] = fn()

    threads = [threading.Thread(target=run, args=(i,)) for i in range(n)]
    for t in threads:
        t.start()
    for t in threads:
        t.join(10)
    return results


def test_one_posting_saved_twice_at_once_is_inserted_once():
    assert sorted(_at_once(4, lambda: db.save_job(job("same")))) == [
        False,
        False,
        False,
        True,
    ]


def test_the_same_status_set_twice_at_once_is_one_event():
    from career_agent import applications

    app, _ = applications.add(
        applications.NewApplication(
            url="https://careers.example.org/jobs/1", title="Dev"
        )
    )
    patch = applications.ApplicationPatch(status="interview")
    _at_once(4, lambda: applications.update(app["id"], patch))
    statuses = [e["status"] for e in applications.get(app["id"])["events"]]
    assert statuses == ["applied", "interview"]


def test_one_posting_tracked_twice_at_once_is_one_application():
    from career_agent import applications

    body = applications.NewApplication(
        url="https://careers.example.org/jobs/2", title="Dev"
    )
    results = _at_once(4, lambda: applications.add(body))
    assert len({a["id"] for a, _ in results}) == 1
    assert sorted(created for _, created in results) == [False, False, False, True]


def test_a_write_is_all_or_nothing_and_takes_no_second_connection():
    with pytest.raises(ValueError), db.write() as conn:
        conn.execute("INSERT INTO settings (key, value) VALUES ('k', '1')")
        raise ValueError
    assert db.get_setting("k") is None
    with pytest.raises(RuntimeError, match="second connection"), db.write():
        db.get_setting("k")
    db.set_setting("k", "2")  # the thread can connect again afterwards
    assert db.get_setting("k") == "2"
