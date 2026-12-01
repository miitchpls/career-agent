"""`career-agent api`, against the app in process: no server is started, nothing leaves."""

import json
import os

import pytest
from fastapi.testclient import TestClient
from test_score import PROFILE, URL, _engine, _seed, answer, wait_for_scores  # noqa: F401

from career_agent import cli, datalock, db
from career_agent.app import app
from career_agent.i18n import t

client = TestClient(app)


@pytest.fixture(autouse=True)
def in_process(monkeypatch, tmp_path):
    """Every request goes to the app through the test client; polling doesn't sleep."""

    def request(self, method, path, body=None, content_type=None, timeout=600):
        headers = {"content-type": content_type} if content_type else {}
        if self.lang:
            headers["accept-language"] = self.lang
        r = client.request(method, path, content=body, headers=headers)
        return r.status_code, r.headers.get("content-type", ""), r.content

    monkeypatch.setattr(cli.Http, "request", request)
    monkeypatch.setattr(cli, "POLL_SECONDS", 0.01)
    monkeypatch.setattr(
        cli, "DATA_DIR", tmp_path / "data"
    )  # never the real data's lock


def call(capsys, *argv):
    code = cli.run(["--no-start", *argv])
    out = capsys.readouterr()
    return code, out.out, out.err


def test_prints_json_and_keeps_only_the_fields_asked(capsys):
    client.post("/api/applications", json={"title": "Data Engineer", "company": "Acme"})
    code, out, _ = call(capsys, "get", "api/applications", "--fields", "title,company")
    assert code == cli.OK
    assert json.loads(out) == [{"title": "Data Engineer", "company": "Acme"}]


def test_an_http_error_exits_with_its_body(capsys):
    code, out, err = call(capsys, "DELETE", "/api/applications/999", "--lang", "en")
    assert code == cli.HTTP_ERROR and "HTTP 404" in err
    assert json.loads(out)["detail"] == "This application no longer exists."


def test_waits_for_a_score_to_finish(monkeypatch, capsys):
    _engine(monkeypatch, answer(), delay=0.05)
    _seed()
    client.put("/api/profile", json={"profile": PROFILE})
    body = json.dumps({"url": URL})
    code, out, _ = call(capsys, "POST", "/api/jobs/score", body, "--wait")
    assert code == cli.OK
    assert json.loads(out)["score"]["status"] == "ready"


def test_a_failed_job_has_its_own_exit_code(monkeypatch, capsys):
    _engine(monkeypatch, error="signed out")
    _seed()
    client.put("/api/profile", json={"profile": PROFILE})
    code, out, _ = call(
        capsys, "POST", "/api/jobs/score", json.dumps({"url": URL}), "--wait"
    )
    assert code == cli.JOB_FAILED
    assert json.loads(out)["score"]["status"] == "failed"


def test_waiting_needs_the_postings_url(capsys):
    code, _, err = call(capsys, "POST", "/api/jobs/cv", "{}", "--wait")
    assert code == cli.USAGE and "url" in err


def test_a_body_from_a_file(tmp_path, capsys):
    path = tmp_path / "app.json"
    path.write_text(json.dumps({"title": "SRE", "status": "saved"}))
    code, out, _ = call(capsys, "POST", "/api/applications", f"@{path}")
    assert (
        code == cli.OK
        and json.loads(out)["application"]["events"][-1]["status"] == "saved"
    )


def test_writes_a_binary_answer_to_a_file(tmp_path, capsys):
    target = tmp_path / "pdf"
    code, out, _ = call(capsys, "GET", "/api/jobs/cv/count", "--out", str(target))
    assert code == cli.OK and json.loads(out)["bytes"] == target.stat().st_size > 0


def test_the_import_form_reaches_the_server(tmp_path, monkeypatch, capsys):
    """The text arrives (it's stored and the import starts), whatever the AI then does."""
    starts = []
    monkeypatch.setattr(cli, "waiter", lambda *a: None)
    from career_agent.app import importer

    monkeypatch.setattr(importer, "start", lambda doc_id: starts.append(doc_id))
    cv = tmp_path / "cv.md"
    cv.write_text("Jane Roe\nBackend Engineer at Lumen, 2020-2024.")
    code, out, _ = call(capsys, "POST", "/api/profile/import", "--text-file", str(cv))
    assert code == cli.OK and len(starts) == 1
    assert t("import_nothing") not in out


def test_waiters_follow_the_job_each_request_starts():
    assert cli.waiter("POST", "/api/search?order=recent", {})[0] == "/api/status"
    assert cli.waiter("POST", "/api/saved/3/run", None)[0] == "/api/status"
    path, status = cli.waiter("POST", "/api/jobs/cv", {"url": "https://x.y/a?b=1"})
    assert path == "/api/jobs/cv?url=https%3A%2F%2Fx.y%2Fa%3Fb%3D1"
    assert status == "cv"
    assert cli.waiter("POST", "/api/profile/import", None)[0] == "/api/profile"
    assert cli.waiter("GET", "/api/jobs/cv?url=x", None) is None
    assert cli.waiter("POST", "/api/applications", {}) is None


def test_no_server_and_not_allowed_to_start_one(monkeypatch, capsys):
    monkeypatch.setattr(cli.Http, "alive", lambda self: False)
    code, _, err = call(capsys, "GET", "/api/status")
    assert code == cli.NO_SERVER and "no career-agent server" in err


def test_a_cancelled_job_isnt_the_score_before_it(monkeypatch, capsys):
    """The server stops showing a cancelled run and shows the last finished one again."""
    _engine(monkeypatch, answer())
    _seed()
    client.put("/api/profile", json={"profile": PROFILE})
    body = json.dumps({"url": URL})
    assert call(capsys, "POST", "/api/jobs/score", body, "--wait")[0] == cli.OK

    _engine(monkeypatch, answer(), delay=0.3)
    polls = []
    real = cli.Http.json

    def cancel_once(self, method, path):
        if not polls:
            client.delete("/api/jobs/score", params={"url": URL})
        polls.append(path)
        return real(self, method, path)

    monkeypatch.setattr(cli.Http, "json", cancel_once)
    code, out, err = call(capsys, "POST", "/api/jobs/score", body, "--wait")
    assert code == cli.JOB_FAILED and "cancelled" in err
    assert (
        json.loads(out)["score"]["status"] == "ready"
    )  # the earlier one, shown as such


def test_a_search_that_starts_nothing_keeps_its_summary(monkeypatch, capsys):
    """Everything cached or on hold: the reasons are in the answer, and no older run's steps."""
    from career_agent.app import runner

    summary = {
        "queries": 0,
        "held": 2,
        "held_reasons": ["LinkedIn is paused until 18:40"],
    }
    monkeypatch.setattr(runner, "start", lambda *a, **k: summary)
    code, out, _ = call(capsys, "POST", "/api/search", "{}", "--wait")
    assert code == cli.OK and json.loads(out) == {"summary": summary, "run": None}


def test_a_search_that_runs_prints_its_summary_and_its_steps(monkeypatch, capsys):
    from career_agent.app import runner

    monkeypatch.setattr(runner, "start", lambda *a, **k: {"queries": 1, "held": 0})
    code, out, _ = call(capsys, "POST", "/api/saved/1/run", "--wait")
    assert code == cli.HTTP_ERROR  # no such saved search: nothing to follow
    code, out, _ = call(capsys, "POST", "/api/search", "{}", "--wait")
    shown = json.loads(out)
    assert code == cli.OK and shown["summary"]["queries"] == 1
    assert shown["run"]["running"] is False and "steps" in shown["run"]


@pytest.mark.parametrize(
    "argv, said",
    [
        (["POST", "/api/jobs/score", '["https://x.y"]', "--wait"], "url"),
        (["POST", "/api/jobs/score", '"https://x.y"', "--wait"], "url"),
        (
            ["POST", "/api/jobs/cv", '{"url": "u"}', "--wait", "--out", "x.json"],
            "--out",
        ),
        (["POST", "/api/search", "{}", "--wait", "--fields", "url"], "--fields"),
        (["POST", "/api/applications", "@/nowhere/body.json"], "can't read"),
        (["POST", "/api/profile/import", "--file", "/nowhere/cv.pdf"], "can't read"),
        (["POST", "/api/applications", "{not json"], "JSON"),
    ],
)
def test_what_cant_be_done_as_asked_is_a_usage_error(capsys, argv, said):
    code, out, err = call(capsys, *argv)
    assert code == cli.USAGE and said in err and not out


def test_a_file_in_answer_asks_for_out(monkeypatch, capsys, tmp_path):
    pdf = b"%PDF-1.7\n\xff\xfe binary"
    real = cli.Http.request

    def request(self, method, path, *a, **k):
        if path == "/api/jobs/cv/pdf":
            return 200, "application/pdf", pdf
        return real(self, method, path, *a, **k)

    monkeypatch.setattr(cli.Http, "request", request)
    code, out, err = call(capsys, "POST", "/api/jobs/cv/pdf", "{}")
    assert code == cli.USAGE and "--out" in err and not out
    target = tmp_path / "new" / "dir" / "cv.pdf"  # its directories are made
    code, out, _ = call(capsys, "POST", "/api/jobs/cv/pdf", "{}", "--out", str(target))
    assert code == cli.OK and target.read_bytes() == pdf


def test_a_field_no_object_has_is_said(capsys):
    client.post("/api/applications", json={"title": "Data Engineer", "company": "Acme"})
    code, out, err = call(
        capsys, "GET", "/api/applications", "--fields", "title,compny"
    )
    assert code == cli.OK and json.loads(out) == [{"title": "Data Engineer"}]
    assert "compny" in err and "title" not in err


def test_losing_the_server_while_following_a_job(monkeypatch, capsys):
    _engine(monkeypatch, answer(), delay=0.05)
    _seed()
    client.put("/api/profile", json={"profile": PROFILE})

    def gone(self, method, path):
        raise ConnectionRefusedError(111, "Connection refused")

    monkeypatch.setattr(cli.Http, "json", gone)
    code, out, err = call(
        capsys, "POST", "/api/jobs/score", json.dumps({"url": URL}), "--wait"
    )
    assert code == cli.NO_SERVER and "lost the server" in err and not out


def test_never_a_second_server_on_the_same_data(monkeypatch, capsys):
    """One holds the data but doesn't answer here (busy, or on another port): none is started,
    since at startup it would mark the first one's running jobs as interrupted."""
    lock = datalock.acquire(cli.DATA_DIR)
    monkeypatch.setattr(cli.Http, "alive", lambda self: False)
    monkeypatch.setattr(cli, "START_SECONDS", 0.05)
    monkeypatch.setattr(
        cli.subprocess, "Popen", lambda *a, **k: pytest.fail("started a server")
    )
    assert cli.run(["GET", "/api/status"]) == cli.NO_SERVER
    assert "HOST and PORT" in capsys.readouterr().err
    assert datalock.acquire(cli.DATA_DIR, patience=0) is None  # still the first one's
    os.close(lock)
    assert not datalock.held(cli.DATA_DIR)


def test_the_app_refuses_to_start_on_data_a_server_holds(tmp_path):
    lock = datalock.acquire(db.data_dir())
    _seed()
    client.put("/api/profile", json={"profile": PROFILE})
    db.create_score(URL, db.latest_profile()["id"], "x", "claude", None)
    with pytest.raises(RuntimeError, match="already running"), TestClient(app):
        pass
    assert (
        db.latest_score(URL)["status"] == "running"
    )  # the first server's job is untouched
    os.close(lock)
    with TestClient(
        app
    ):  # free again: this one starts, and fails what was left running
        assert db.latest_score(URL)["status"] == "failed"


@pytest.mark.parametrize(
    "host, base",
    [
        (None, "http://127.0.0.1:8000"),
        ("0.0.0.0", "http://127.0.0.1:8000"),
        ("::", "http://[::1]:8000"),
        ("::1", "http://[::1]:8000"),
        ("192.168.1.20", "http://192.168.1.20:8000"),
    ],
)
def test_the_servers_address(monkeypatch, host, base):
    monkeypatch.delenv("PORT", raising=False)
    monkeypatch.delenv("HOST", raising=False)
    if host:
        monkeypatch.setenv("HOST", host)
    assert cli.base_url() == base
