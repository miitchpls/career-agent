"""`career-agent api`, against the app in process: no server is started, nothing leaves."""

import json

import pytest
from fastapi.testclient import TestClient
from test_score import PROFILE, URL, _engine, _seed, answer, wait_for_scores  # noqa: F401

from career_agent import cli
from career_agent.app import app
from career_agent.i18n import t

client = TestClient(app)


@pytest.fixture(autouse=True)
def in_process(monkeypatch):
    """Every request goes to the app through the test client; polling doesn't sleep."""

    def request(self, method, path, body=None, content_type=None, timeout=600):
        headers = {"content-type": content_type} if content_type else {}
        if self.lang:
            headers["accept-language"] = self.lang
        r = client.request(method, path, content=body, headers=headers)
        return r.status_code, r.headers.get("content-type", ""), r.content

    monkeypatch.setattr(cli.Http, "request", request)
    monkeypatch.setattr(cli, "POLL_SECONDS", 0.01)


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
    assert status({"cv": None}) == "missing"
    assert cli.waiter("POST", "/api/profile/import", None)[0] == "/api/profile"
    assert cli.waiter("GET", "/api/jobs/cv?url=x", None) is None
    assert cli.waiter("POST", "/api/applications", {}) is None


def test_no_server_and_not_allowed_to_start_one(monkeypatch, capsys):
    monkeypatch.setattr(cli.Http, "alive", lambda self: False)
    code, _, err = call(capsys, "GET", "/api/status")
    assert code == cli.NO_SERVER and "no career-agent server" in err
