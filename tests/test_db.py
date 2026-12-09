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
