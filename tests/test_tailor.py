import base64
import time

import pytest
from fastapi.testclient import TestClient

from career_agent import ai, db, pdf, tailor
from career_agent.app import app, tailorer
from career_agent.profile import CvPrefs, Profile
from career_agent.routes.cv import _inline_photo, _pdf_name
from career_agent.tailor import classify, to_result

client = TestClient(app)

URL = "https://www.linkedin.com/jobs/view/4000000001"
JOB = {
    "url": URL,
    "site": "linkedin",
    "title": "Backend Engineer",
    "company": "Acme",
    "location": "Zürich, Switzerland",
    "work_mode": "hybrid",
    "description": (
        "We build event-driven services in Go and Kafka.\n"
        "Requirements: Kubernetes in production, REST APIs, Python.\n"
        "Nice to have: Terraform.\n"
        "Our platform runs on Kubernetes, managed with Terraform."
    ),
}
PROFILE = {
    "name": "Giulia Ferri",
    "headline": "Backend Engineer",
    "summary": "Backend engineer with 5 years on event-driven Python services.",
    "experiences": [
        {
            "id": "x1",
            "role": "Senior Backend Engineer",
            "company": "Lumen",
            "bullets": [
                "Built REST APIs in Python for 3M users.",
                "Ran the on-call rotation.",
                "Moved batch jobs to Kafka consumers.",
            ],
        },
        {
            "id": "x2",
            "role": "Developer",
            "company": "Borgo",
            "bullets": ["Wrote Go tools."],
        },
    ],
    "projects": [
        {"id": "q1", "name": "pgqueue", "description": "A job queue on PostgreSQL."},
        {"id": "q2", "name": "dotfiles", "description": "My shell setup."},
    ],
    "skills": [
        {"name": "Python", "category": "Languages"},
        {"name": "Go", "category": "Languages"},
        {"name": "Kafka"},
        {"name": "PostgreSQL"},
    ],
    "awards": [{"id": "w1", "title": "Hackathon winner"}],
}


@pytest.fixture(autouse=True)
def wait_for_cvs():
    """A test's background CV must end before the next test swaps the database."""
    yield
    for _ in range(500):
        if tailorer.idle():
            return
        time.sleep(0.01)
    raise AssertionError("a CV thread outlived its test")


def answer(**kw):
    base = {
        "keywords": [
            "Go",
            "Kafka",
            "Kubernetes",
            "REST APIs",
            "Python",
            "event-driven",
        ],
        "evidence": [],
        "headline": "Backend Engineer · Go, Kafka",
        "summary": "Backend engineer with 5 years on event-driven Python services. Ships fast.",
        "competencies": ["Event-driven services", "REST APIs"],
        "experiences": [
            {
                "id": "e1",
                "bullets": [
                    {"index": 2, "text": "Moved batch jobs to **Kafka** consumers."},
                    {"index": 0, "text": "Built REST APIs in Python for 3M users."},
                ],
            },
            {"id": "e2", "bullets": [{"index": 0, "text": "Wrote Go tools."}]},
        ],
        "projects": [{"id": "p1", "description": "A job queue on PostgreSQL."}],
        "awards": [],
        "skills": [
            {"category": "Backend", "names": ["Go", "Kafka"]},
            {"category": "Languages", "names": ["Python"]},
        ],
        "skill_labels": [],
        "languages": [],
        "changes": ["Moved the Kafka bullet first."],
    }
    out = base | kw
    # The AI writes a context for every role, "" for one without.
    for e in out["experiences"] if isinstance(out["experiences"], list) else []:
        e.setdefault("context", "")
    return out


def result(raw=None, prefs=None, language="en", profile=None):
    p = Profile.model_validate(profile or PROFILE)
    raw = answer() if raw is None else raw
    return to_result(raw, JOB, p, prefs or CvPrefs(), language)


def test_keywords_are_the_postings_own_and_classified_without_ai():
    r = result(answer(keywords=["Go", "Kubernetes", "event-driven", "Rust", "Go"]))
    kinds = {k.term: k.kind for k in r.keywords}
    # Rust isn't in the posting; duplicates go.
    assert kinds == {"Go": "listed", "Kubernetes": "gap", "event-driven": "supported"}
    p = Profile.model_validate(PROFILE)
    from career_agent.facts import Known

    # "Java" is not in "JavaScript"; a listed skill inside a longer phrase backs it in part.
    assert classify("Kafka consumers", p, Known(p)) == "supported"
    assert classify("Java", p, Known(p)) == "gap"


def test_bullets_stay_in_their_role_none_lost_and_moved_ones_marked():
    r = result()
    e1 = r.profile["experiences"][0]
    assert e1["bullets"] == [
        "Moved batch jobs to **Kafka** consumers.",
        "Built REST APIs in Python for 3M users.",
        "Ran the on-call rotation.",  # left out by the AI: kept, after
    ]
    # Titles, employers and the roles' order come from the profile.
    assert [e["role"] for e in r.profile["experiences"]] == [
        "Senior Backend Engineer",
        "Developer",
    ]
    # Moved up or rewritten; the bullet pushed down isn't.
    assert "Moved batch jobs to **Kafka** consumers." in r.marked
    assert "Built REST APIs in Python for 3M users." not in r.marked


def test_a_bullet_with_a_new_number_or_name_goes_back_to_the_profiles_wording():
    raw = answer(
        experiences=[
            {
                "id": "e1",
                "bullets": [
                    {"index": 0, "text": "Built REST APIs in Python for 5M users."},
                    {"index": 1, "text": "Ran on-call for services on Kubernetes."},
                    {"index": 2, "text": "Moved batch jobs to Kafka consumers on AWS."},
                ],
            }
        ]
    )
    r = result(raw)
    assert (
        r.profile["experiences"][0]["bullets"] == PROFILE["experiences"][0]["bullets"]
    )
    terms = {tuple(w.terms) for w in r.warnings if w.kind == "bullet_restored"}
    assert terms == {("5M",), ("Kubernetes",), ("AWS",)}


def test_a_gap_keyword_never_enters_a_text_that_lacked_it():
    # Lowercase, so not name-shaped: only the gap check catches it.
    raw = answer(
        experiences=[
            {
                "id": "e1",
                "bullets": [
                    {
                        "index": 1,
                        "text": "ran the on-call rotation, terraform included.",
                    }
                ],
            }
        ],
        keywords=["Terraform"],
    )
    r = result(raw)
    assert r.profile["experiences"][0]["bullets"][0] == "Ran the on-call rotation."
    assert r.warnings[0].terms == ["Terraform"]


def test_summary_loses_only_the_sentences_that_invent():
    raw = answer(
        summary="Backend engineer with 5 years on event-driven Python services. Led 12 engineers on GCP."
    )
    r = result(raw)
    assert (
        r.profile["summary"]
        == "Backend engineer with 5 years on event-driven Python services."
    )
    assert [w.kind for w in r.warnings] == ["summary_trimmed"]
    # Nothing left: the profile's own.
    r = result(answer(summary="Led 12 engineers on GCP."))
    assert r.profile["summary"] == PROFILE["summary"]


def test_headline_keeps_the_profiles_when_it_inflates():
    assert result().profile["headline"] == "Backend Engineer · Go, Kafka"
    # "Senior" is backed by a role's title.
    r = result(answer(headline="Senior Backend Engineer"))
    assert r.profile["headline"] == "Senior Backend Engineer"
    for inflated in (
        "Principal Backend Engineer",
        "Backend Engineer · Kubernetes",
        "x" * 81,
    ):
        r = result(answer(headline=inflated))
        assert r.profile["headline"] == "Backend Engineer"
        assert r.warnings[-1].kind == "headline_kept"


def test_competencies_drop_what_the_profile_cant_back():
    r = result(
        answer(competencies=["REST APIs", "Kubernetes operations", "Kafka", "Kafka"])
    )
    assert r.competencies == ["REST APIs", "Kafka"]
    assert [w.text for w in r.warnings] == ["Kubernetes operations"]


def test_projects_awards_and_skills():
    r = result(
        answer(
            projects=[
                {"id": "p2", "description": "My shell setup."},
                {"id": "p9", "description": "?"},
                {"id": "p1", "description": "A job queue on PostgreSQL with 1k stars."},
            ],
            awards=["a1", "a1", "a7"],
        )
    )
    assert [x["name"] for x in r.profile["projects"]] == ["dotfiles", "pgqueue"]
    assert r.profile["projects"][1]["description"] == "A job queue on PostgreSQL."
    assert [a["title"] for a in r.profile["awards"]] == ["Hackathon winner"]
    # Every skill once: the AI's lines, then the one it forgot.
    assert [(s["name"], s["category"]) for s in r.profile["skills"]] == [
        ("Go", "Backend"),
        ("Kafka", "Backend"),
        ("Python", "Languages"),
        ("PostgreSQL", ""),
    ]
    # No lines at all: the profile's.
    r = result(answer(skills=[]))
    assert [s["name"] for s in r.profile["skills"]] == [
        "Python",
        "Go",
        "Kafka",
        "PostgreSQL",
    ]


def test_locked_sections_are_copied_as_they_are():
    prefs = CvPrefs(locked=["headline", "summary", "experience", "projects", "skills"])
    r = result(prefs=prefs)
    p = Profile.model_validate(PROFILE).dump()
    for key in ("headline", "summary", "experiences", "projects", "skills"):
        assert r.profile[key] == p[key]
    assert r.marked == []


def test_coverage_counts_the_keywords_the_cv_holds():
    r = result()
    missing = [k.term for k in r.keywords if not k.in_cv]
    assert missing == ["Kubernetes"]
    assert r.coverage == round(100 * 5 / 6)


def test_wrong_shape_is_an_error():
    for bad in ({}, answer(keywords="Go"), answer(experiences=None)):
        with pytest.raises(ValueError):
            result(bad)


def test_evaluation_only_from_this_profile_revisions_finished_score():
    score = {
        "status": "ready",
        "revision_id": 3,
        "result": {
            "requirements": [
                {
                    "requirement": "Go",
                    "importance": "critical",
                    "match": "strong",
                    "profileEvidence": "Wrote Go tools.",
                }
            ],
            "gaps": [{"requirement": "Kubernetes", "risk": "r", "mitigation": "m"}],
        },
    }
    ev = tailor.evaluation_for(score, 3)
    assert ev["requirements"][0]["profile_evidence"] == "Wrote Go tools."
    assert ev["gaps"] == [{"requirement": "Kubernetes", "mitigation": "m"}]
    assert tailor.evaluation_for(score, 4) is None
    assert tailor.evaluation_for({**score, "status": "failed"}, 3) is None


# --- Through the API -----------------------------------------------------------------------------


def _engine(monkeypatch, raw=None, error=None, delay=0.0):
    fake = ai.Provider(
        id="claude",
        name="Claude Code",
        command="claude",
        install_url="",
        login="claude",
        installed=True,
        connected=True,
        path="/bin/claude",
    )
    monkeypatch.setattr(ai, "detect", lambda: [fake])
    calls = []

    def run(provider, model, system, prompt, schema, on_start=None):
        calls.append({"system": system, "prompt": prompt})
        time.sleep(delay)
        if error:
            raise ai.AiError(error)
        return raw

    monkeypatch.setattr(ai, "run", run)
    return calls


def _settled():
    for _ in range(300):
        c = client.get("/api/jobs/cv", params={"url": URL}).json()["cv"]
        if c and c["status"] != "running":
            return c
        time.sleep(0.01)
    raise AssertionError("CV never finished")


def test_generate_a_cv_and_see_it_go_stale(monkeypatch):
    assert (
        client.post("/api/jobs/cv", json={"url": URL, "language": "en"}).status_code
        == 404
    )
    db.save_job(JOB)
    r = client.post("/api/jobs/cv", json={"url": URL, "language": "en"})
    assert r.status_code == 400  # no profile yet
    client.put("/api/profile", json={"profile": PROFILE})
    calls = _engine(monkeypatch, answer())
    r = client.post("/api/jobs/cv", json={"url": URL, "language": "it"})
    assert r.status_code == 202
    c = _settled()
    assert c["status"] == "ready" and c["version"] == 1 and not c["stale"]
    assert c["language"] == "it" and "Italian" in calls[0]["system"]
    assert "<posting>" in calls[0]["prompt"] and "Giulia" not in calls[0]["prompt"]
    assert c["result"]["coverage"] == 83
    # The list knows which postings have one.
    assert db.opened([URL], "CHF", {})[URL]["has_cv"] is True
    # A new revision of the profile makes it stale; the CV settings that steer it too.
    client.put("/api/profile", json={"profile": {**PROFILE, "summary": "Changed."}})
    assert client.get("/api/jobs/cv", params={"url": URL}).json()["cv"]["stale"]
    # A second one is version 2.
    client.post("/api/jobs/cv", json={"url": URL, "language": "it"})
    assert _settled()["version"] == 2


def test_a_failed_run_keeps_the_last_cv(monkeypatch):
    db.save_job(JOB)
    client.put("/api/profile", json={"profile": PROFILE})
    _engine(monkeypatch, answer())
    client.post("/api/jobs/cv", json={"url": URL, "language": "en"})
    _settled()
    _engine(monkeypatch, {"keywords": "nope"})
    client.post("/api/jobs/cv", json={"url": URL, "language": "en"})
    c = _settled()
    assert c["status"] == "failed" and c["error"]
    state = client.get("/api/jobs/cv", params={"url": URL}).json()
    assert state["earlier"]["status"] == "ready"


def test_the_score_steers_the_cv_only_for_this_profile(monkeypatch):
    db.save_job(JOB)
    saved = client.put("/api/profile", json={"profile": PROFILE}).json()
    rev = db.latest_profile()["id"]
    sid = db.create_score(URL, rev, "x", "claude", None)
    db.update_score(
        sid,
        status="ready",
        value=4.0,
        decision="apply",
        result='{"requirements": [], "gaps": [{"requirement": "Kubernetes", "risk": "", "mitigation": "Say so."}]}',
    )
    calls = _engine(monkeypatch, answer())
    client.post("/api/jobs/cv", json={"url": URL, "language": "en"})
    _settled()
    assert "<evaluation>" in calls[0]["prompt"] and "Say so." in calls[0]["prompt"]
    assert saved


def test_pdf_of_the_last_cv(monkeypatch):
    db.save_job(JOB)
    client.put("/api/profile", json={"profile": PROFILE})
    body = {"url": URL, "template": "standard", "format": "a4"}
    assert client.post("/api/jobs/cv/pdf", json=body).status_code == 404
    _engine(monkeypatch, answer())
    client.post("/api/jobs/cv", json={"url": URL, "language": "en"})
    _settled()
    seen = {}

    def fake(html, browser=None):
        seen["html"] = html
        return b"%PDF-1.7 fake"

    monkeypatch.setattr(pdf, "html_to_pdf", fake)
    r = client.post("/api/jobs/cv/pdf", json={**body, "footer": "GDPR consent."})
    assert r.status_code == 200 and r.content.startswith(b"%PDF")
    assert 'filename="Giulia-Ferri-CV-Acme.pdf"' in r.headers["content-disposition"]
    assert "Event-driven services" in seen["html"]  # the competencies
    assert "<strong>Kafka</strong>" in seen["html"]
    assert "GDPR" in seen["html"]

    def none(html, browser=None):
        raise pdf.PdfError("no browser")

    monkeypatch.setattr(pdf, "html_to_pdf", none)
    assert client.post("/api/jobs/cv/pdf", json=body).status_code == 503


def _two_pages() -> bytes:
    """A two-page A4 PDF with a line of text on each page, built by hand."""
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>",
    ]
    for n, text in ((4, b"Giulia Ferri"), (6, b"Lumen Analytics")):
        stream = b"BT /F1 24 Tf 72 750 Td (" + text + b") Tj ET"
        objects += [
            b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents %d 0 R "
            b"/Resources << /Font << /F1 7 0 R >> >> >>" % n,
            b"<< /Length %d >>\nstream\n" % len(stream) + stream + b"\nendstream",
        ]
    objects.append(b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>")
    out, offsets = b"%PDF-1.4\n", []
    for i, body in enumerate(objects, 1):
        offsets.append(len(out))
        out += b"%d 0 obj\n" % i + body + b"\nendobj\n"
    xref = len(out)
    out += b"xref\n0 %d\n0000000000 65535 f \n" % (len(objects) + 1)
    out += b"".join(b"%010d 00000 n \n" % o for o in offsets)
    out += b"trailer\n<< /Size %d /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % (
        len(objects) + 1,
        xref,
    )
    return out


def _png_width(png: bytes) -> int:
    return int.from_bytes(png[16:20], "big")


def test_pdf_pages_as_images():
    data = _two_pages()
    assert pdf.page_count(data) == 2
    images = pdf.pdf_to_images(data)
    assert len(images) == 2
    assert all(x.startswith(b"\x89PNG") for x in images)
    assert [_png_width(x) for x in images] == [pdf.PAGE_PX, pdf.PAGE_PX]
    assert _png_width(pdf.pdf_to_images(data, width=400)[0]) == 400
    with pytest.raises(pdf.PdfError):
        pdf.pdf_to_images(b"%PDF-1.7 not a pdf")
    with pytest.raises(pdf.PdfError):
        pdf.page_count(b"garbage")


def test_pdf_pages_stop_at_the_limit(monkeypatch):
    monkeypatch.setattr(pdf, "MAX_PAGES", 1)
    assert len(pdf.pdf_to_images(_two_pages())) == 1
    assert pdf.page_count(_two_pages()) == 2


def test_pages_of_the_last_cv(monkeypatch):
    db.save_job(JOB)
    client.put("/api/profile", json={"profile": PROFILE})
    body = {"url": URL, "template": "standard", "format": "a4"}
    assert client.post("/api/jobs/cv/pages", json=body).status_code == 404
    _engine(monkeypatch, answer())
    client.post("/api/jobs/cv", json={"url": URL, "language": "en"})
    _settled()
    seen = {}

    def fake(html, browser=None):
        seen["html"] = html
        return _two_pages()

    monkeypatch.setattr(pdf, "html_to_pdf", fake)
    r = client.post("/api/jobs/cv/pages", json={**body, "footer": "GDPR consent."})
    assert r.status_code == 200
    got = r.json()
    assert got["count"] == 2 and len(got["pages"]) == 2
    assert (
        got["width"] == pdf.PAGE_PX and abs(got["height"] - pdf.PAGE_PX * 842 / 595) < 2
    )
    for url in got["pages"]:
        head, data = url.split(",", 1)
        assert head == "data:image/png;base64"
        assert base64.b64decode(data).startswith(b"\x89PNG")
    assert "GDPR" in seen["html"]

    r = client.post("/api/jobs/cv/pages", json={**body, "images": False})
    assert r.json() == {"count": 2, "width": 0, "height": 0, "pages": []}

    monkeypatch.setattr(
        pdf, "html_to_pdf", lambda html, browser=None: b"%PDF-1.7 broken"
    )
    r = client.post("/api/jobs/cv/pages", json=body)
    assert r.status_code == 503 and r.json()["detail"]

    def none(html, browser=None):
        raise pdf.PdfError("no browser")

    monkeypatch.setattr(pdf, "html_to_pdf", none)
    r = client.post("/api/jobs/cv/pages", json=body)
    assert r.status_code == 503 and r.json()["detail"] == "no browser"


def test_pdf_names():
    assert _pdf_name("Josè Müller", "Acme S.p.A.") == "Jose-Muller-CV-Acme-S-p-A.pdf"
    assert _pdf_name("", None) == "CV.pdf"


def test_no_browser_is_a_clear_error(monkeypatch):
    monkeypatch.setattr(pdf, "find_browser", lambda: None)
    with pytest.raises(pdf.PdfError):
        pdf.html_to_pdf("<p>x</p>")


def test_acronyms_spelled_by_another_language_are_not_new():
    profile = {**PROFILE, "summary": "Worked on EU rules and AI tools."}
    raw = answer(summary="Ha lavorato su norme UE e strumenti di IA. Usa KI.")
    r = result(raw, profile=profile, language="it")
    assert r.profile["summary"] == "Ha lavorato su norme UE e strumenti di IA. Usa KI."
    # Not an acronym the profile has in any language.
    r = result(answer(summary="Lavora con la NASA."), profile=profile, language="it")
    assert r.profile["summary"] == profile["summary"]


def test_keyword_phrases_found_in_one_text_with_stems_and_compounds():
    from career_agent.facts import Corpus

    c = Corpus(
        [
            "Frontend developer (Vue) on a booking platform.",
            "End-to-end test automation (Cypress, TypeScript)",
            "Cloud & DevOps",
            "Event-driven architecture",
        ]
    )
    assert c.holds("front-end development")
    assert c.holds("end-to-end testing")
    # Every word in one same text, not scattered.
    assert not c.holds("cloud-native architectures")
    assert not c.holds("Java")


def test_a_translated_cv_keeps_translated_places_and_titles():
    """Profile in Italian, CV in English: "Milan" and "Developer" are translations, not
    facts; a product name the posting uses and the profile lacks still is."""
    profile = {
        **PROFILE,
        "headline": "Sviluppatore backend",
        "summary": "Sviluppatore con 5 anni di esperienza su servizi Python per il mercato. Mi occupo delle API e della qualità del codice nel lavoro di squadra.",
        "experiences": [
            {
                "id": "x1",
                "role": "Sviluppatore",
                "company": "Lumen",
                "bullets": ["Ho costruito API in Python per clienti a Milano."],
            }
        ],
    }
    raw = answer(
        headline="Backend Developer",
        experiences=[
            {
                "id": "e1",
                "bullets": [
                    {
                        "index": 0,
                        "text": "Built Python APIs for clients in Milan, Italy.",
                    }
                ],
            }
        ],
        competencies=["Kubernetes operations", "Python services"],
    )
    r = result(raw, profile=profile, language="en")
    assert r.profile["headline"] == "Backend Developer"
    assert r.profile["experiences"][0]["bullets"] == [
        "Built Python APIs for clients in Milan, Italy."
    ]
    # The posting names Kubernetes; the profile doesn't: still caught when translating.
    assert r.competencies == ["Python services"]


def test_a_tags_first_word_and_inflected_names():
    # Not among the keywords, so only the name check can catch it, on the first word too.
    r = result(answer(keywords=["Go"], competencies=["Terraform modules", "Python"]))
    assert r.competencies == ["Python"]
    # "APIs" is "API" in the plural: not a new fact.
    profile = {
        **PROFILE,
        "experiences": [
            {
                **PROFILE["experiences"][0],
                "bullets": ["Designed a REST API for billing."],
            }
        ],
    }
    raw = answer(
        experiences=[
            {
                "id": "e1",
                "bullets": [{"index": 0, "text": "Designed REST APIs for billing."}],
            }
        ]
    )
    r = result(raw, profile=profile)
    assert r.profile["experiences"][0]["bullets"] == ["Designed REST APIs for billing."]


def test_the_pdf_leaves_out_a_photo_no_longer_stored():

    p = Profile.model_validate({**PROFILE, "photo": "/api/profile/files/" + "a" * 32})
    assert _inline_photo(p).photo is None


def test_newest_playwright_build_by_number(monkeypatch, tmp_path):
    for n in ("999", "1105"):
        exe = tmp_path / f"chromium-{n}" / "chrome-linux" / "chrome"
        exe.parent.mkdir(parents=True)
        exe.write_text("")
    monkeypatch.setattr(pdf, "_NAMES", ())
    monkeypatch.setattr(pdf, "_APPS", ())
    monkeypatch.setattr(
        pdf, "_PLAYWRIGHT", (str(tmp_path / "chromium-*/chrome-linux*/chrome"),)
    )
    assert "chromium-1105" in pdf.find_browser()


def test_a_postings_own_cv_settings_change_only_its_cv(monkeypatch):
    db.save_job(JOB)
    client.put("/api/profile", json={"profile": PROFILE})
    client.put(
        "/api/cv/preferences", json={"guidance": "Never 'Senior'.", "style": "jake"}
    )
    assert (
        client.get("/api/jobs/cv/settings", params={"url": URL}).json()["style"] is None
    )
    body = {
        "url": URL,
        "settings": {
            "style": "ats",
            "locked": ["summary", "headline"],
            "notes": " Stress Go. ",
        },
    }
    saved = client.put("/api/jobs/cv/settings", json=body).json()
    assert (
        saved["style"] == "ats"
        and saved["locked"] == ["headline", "summary"]
        and saved["notes"] == "Stress Go."
    )
    # The defaults don't move.
    assert client.get("/api/cv/preferences").json()["style"] == "jake"
    from career_agent.profile import effective_cv_prefs

    p = effective_cv_prefs(URL)
    assert p.style == "ats" and p.locked == ["headline", "summary"]
    assert p.guidance == "Never 'Senior'.\n\nFor this posting only:\nStress Go."
    # The generation reads them: locked sections, the notes in the prompt.
    calls = _engine(monkeypatch, answer())
    client.post("/api/jobs/cv", json={"url": URL, "language": "en"})
    c = _settled()
    assert "Stress Go." in calls[0]["prompt"]
    assert c["result"]["profile"]["summary"] == PROFILE["summary"]
    # Changing them makes that CV stale; clearing them removes the row.
    client.put("/api/jobs/cv/settings", json={"url": URL, "settings": {}})
    assert db.get_setting(f"cv_overrides:{URL}") is None
    assert client.get("/api/jobs/cv", params={"url": URL}).json()["cv"]["stale"]


def test_a_postings_footer_setting_overrides_the_countries():
    from career_agent.profile import CvOverrides

    prefs = CvPrefs(footer="Consent.", footer_countries=["it"])
    assert CvOverrides(footer=True).apply(prefs).footer_countries == []  # here too
    assert CvOverrides(footer=False).apply(prefs).footer == ""
    assert CvOverrides().apply(prefs) == prefs


def test_a_postings_length_replaces_the_default_for_that_posting():
    from career_agent.profile import CvOverrides

    assert CvPrefs().length == "focused"
    assert CvOverrides(length="full").apply(CvPrefs()).length == "full"
    assert CvOverrides().apply(CvPrefs(length="compact")).length == "compact"


# --- Length, evidence, labels ------------------------------------------------------------------

LONG = {
    **PROFILE,
    "experiences": [
        {
            "id": "x1",
            "role": "Senior Backend Engineer",
            "company": "Lumen",
            "context": "A payments scale-up.",
            "bullets": [f"Did thing number {i}." for i in range(8)],
        },
        {
            "id": "x2",
            "role": "Developer",
            "company": "Borgo",
            "bullets": [f"Made piece {i}." for i in range(5)],
        },
        {
            "id": "x3",
            "role": "Intern",
            "company": "Corte",
            "bullets": [f"Helped with task {i}." for i in range(4)],
        },
    ],
    "projects": [
        {"id": f"q{i}", "name": f"proj{i}", "description": f"Project {i}."}
        for i in range(5)
    ],
}


def _ranked(**kw):
    """The AI ranks the first role's bullets backwards and lists five projects."""
    return answer(
        experiences=[
            {
                "id": "e1",
                "context": "A payments scale-up.",
                "bullets": [
                    {"index": i, "text": f"Did thing number {i}."}
                    for i in reversed(range(8))
                ],
            }
        ],
        projects=[
            {"id": f"p{i}", "description": f"Project {i - 1}."} for i in range(1, 6)
        ],
        **kw,
    )


def test_a_focused_cv_prints_the_best_bullets_of_each_role_and_lists_the_rest():
    r = result(_ranked(), profile=LONG)
    e1, e2, e3 = r.profile["experiences"]
    # The AI's first six of the latest role, the profile's first four and three of the others.
    assert e1["bullets"] == [f"Did thing number {i}." for i in (7, 6, 5, 4, 3, 2)]
    assert e2["bullets"] == [f"Made piece {i}." for i in range(4)]
    assert e3["bullets"] == [f"Helped with task {i}." for i in range(3)]
    assert [(b.company, b.text) for b in r.omitted.bullets] == [
        ("Lumen", "Did thing number 1."),
        ("Lumen", "Did thing number 0."),
        ("Borgo", "Made piece 4."),
        ("Corte", "Helped with task 3."),
    ]
    # Three projects, the others named.
    assert [x["name"] for x in r.profile["projects"]] == ["proj0", "proj1", "proj2"]
    assert r.omitted.projects == ["proj3", "proj4"]
    # A bullet that isn't printed isn't highlighted either.
    assert "Did thing number 0." not in r.marked


def test_compact_prints_fewer_and_full_prints_everything():
    r = result(_ranked(), CvPrefs(length="compact"), profile=LONG)
    assert [len(e["bullets"]) for e in r.profile["experiences"]] == [4, 3, 2]
    assert len(r.profile["projects"]) == 2
    r = result(_ranked(), CvPrefs(length="full"), profile=LONG)
    assert [len(e["bullets"]) for e in r.profile["experiences"]] == [8, 5, 4]
    assert len(r.profile["projects"]) == 4 and r.omitted.bullets == []
    # A locked experience is copied whole, whatever the length.
    r = result(_ranked(), CvPrefs(locked=["experience"]), profile=LONG)
    assert [len(e["bullets"]) for e in r.profile["experiences"]] == [8, 5, 4]
    assert r.omitted.bullets == []


def test_the_ai_is_told_how_many_bullets_each_role_prints():
    p = Profile.model_validate(LONG)
    prompt = tailor.user_prompt(JOB, p, CvPrefs(), "en", None)
    assert '"print": 6' in prompt and '"print": 4' in prompt and '"print": 3' in prompt
    assert '"length": "focused"' in prompt
    assert '"print"' not in tailor.user_prompt(
        JOB, p, CvPrefs(length="full"), "en", None
    )
    # A role with no more bullets than it prints says nothing.
    short = Profile.model_validate(PROFILE)
    assert '"print"' not in tailor.user_prompt(JOB, short, CvPrefs(), "en", None)
    assert "up to 3 projects" in tailor.system_prompt("en", "en", "focused")
    assert "up to 4 projects" in tailor.system_prompt("en", "en", "full")
    assert "every skill of the profile" in tailor.system_prompt("en", "en", "full")


def test_a_long_project_description_loses_its_last_sentences_never_half_of_one():
    long = "Built the booking flow. " + "It also does a lot of other things. " * 12
    profile = {
        **PROFILE,
        "projects": [{"id": "q1", "name": "pgqueue", "description": long.strip()}],
    }
    r = result(
        answer(projects=[{"id": "p1", "description": long.strip()}]), profile=profile
    )
    text = r.profile["projects"][0]["description"]
    assert (
        len(text) <= 300 and text.endswith(".") and text.startswith("Built the booking")
    )
    assert text in r.marked
    # One sentence longer than the limit stays whole.
    one = "Built " + "a very long thing and " * 20 + "more."
    profile["projects"][0]["description"] = one
    r = result(answer(projects=[{"id": "p1", "description": one}]), profile=profile)
    assert r.profile["projects"][0]["description"] == one
    # Full keeps the text as it is.
    profile["projects"][0]["description"] = long.strip()
    r = result(
        answer(projects=[{"id": "p1", "description": long.strip()}]),
        CvPrefs(length="full"),
        profile=profile,
    )
    assert r.profile["projects"][0]["description"] == long.strip()


SKILLED = {
    **PROFILE,
    "skills": [
        {"name": n}
        for n in [
            "Python",
            "Go",
            "Kafka",
            "PostgreSQL",
            "Bash",
            "Shell",
            "Jira",
            "Figma",
            "REST APIs",
        ]
    ],
}


def test_skills_the_ai_leaves_out_are_left_out_unless_the_posting_wants_them():
    raw = answer(
        keywords=["Go", "Kafka", "Python", "REST APIs"],
        skills=[
            {
                "category": "Backend",
                "names": ["Go", "Kafka", "PostgreSQL", "Bash", "Jira", "Figma"],
            }
        ],
    )
    r = result(raw, profile=SKILLED)
    names = [x["name"] for x in r.profile["skills"]]
    # Python and REST APIs are in the posting: back in. Shell isn't: left out and listed.
    assert set(names) == {
        "Go",
        "Kafka",
        "PostgreSQL",
        "Bash",
        "Jira",
        "Figma",
        "Python",
        "REST APIs",
    }
    assert r.omitted.skills == ["Shell"]
    # Full: none is lost.
    r = result(raw, CvPrefs(length="full"), profile=SKILLED)
    assert len(r.profile["skills"]) == 9 and r.omitted.skills == []
    # An answer that keeps almost nothing didn't go through them: all stay.
    few = answer(skills=[{"category": "Backend", "names": ["Go", "Kafka"]}])
    r = result(few, profile=SKILLED)
    assert len(r.profile["skills"]) == 9 and r.omitted.skills == []


EVIDENCE_JOB = {
    **JOB,
    "description": JOB["description"]
    + "\nYou write unit tests and know relational databases. Kotlin is a plus.",
}


def _evidenced(evidence, **kw):
    p = Profile.model_validate(
        {
            **PROFILE,
            "skills": [*PROFILE["skills"], {"name": "Test-driven development (TDD)"}],
        }
    )
    raw = answer(
        keywords=["unit tests", "relational databases", "Kotlin", "Go"],
        evidence=evidence,
        **kw,
    )
    return to_result(raw, EVIDENCE_JOB, p, CvPrefs(), "en")


def test_a_keyword_of_common_words_is_backed_by_a_quote_of_the_profile():
    r = _evidenced(
        [
            {"keyword": "unit tests", "quote": "Test-driven development (TDD)"},
            # Not what the profile says: no evidence.
            {"keyword": "relational databases", "quote": "Ten years of Oracle and DB2"},
            # A name is held or it isn't, whatever is quoted.
            {"keyword": "Kotlin", "quote": "Wrote Go tools."},
            # Already a skill: nothing to back.
            {"keyword": "Go", "quote": "Wrote Go tools."},
        ],
        competencies=["Unit tests and TDD", "Relational databases", "Kotlin services"],
    )
    by = {k.term: k for k in r.keywords}
    assert by["unit tests"].kind == "supported"
    assert by["unit tests"].evidence == "Test-driven development (TDD)"
    assert (
        by["relational databases"].kind == "gap"
        and by["relational databases"].evidence is None
    )
    assert (
        by["Kotlin"].kind == "gap"
        and by["Go"].kind == "listed"
        and by["Go"].evidence is None
    )
    # The backed keyword may enter the CV; the others still can't.
    assert r.competencies == ["Unit tests and TDD"]
    assert by["unit tests"].in_cv


def test_a_word_the_posting_never_writes_in_lowercase_is_a_name():
    from career_agent.facts import Known
    from career_agent.tailor import _common_words, _concept

    common = _common_words(EVIDENCE_JOB)
    known = Known(Profile.model_validate(PROFILE))

    def concept(term, words=common):
        return _concept(term, words, known)

    assert concept("unit tests") and concept("relational databases")
    assert not concept("Kotlin") and not concept("Kubernetes")
    assert not concept("REST APIs")  # an acronym is a name
    # One word is a name of something even in lowercase: "tests" here, "pandas" elsewhere.
    assert not concept("tests") and not concept("the tests")
    # German capitalises nouns: nothing there counts as a common word.
    german = {
        "title": "Entwickler",
        "description": "Sie schreiben Unit Tests und kennen Datenbanken.",
    }
    assert not concept("Datenbanken", _common_words(german))


def test_a_phrase_may_hold_a_name_the_profile_holds():
    """The quote brings in no name the profile lacks: "AI-assisted" is its own word."""
    from career_agent.facts import Known
    from career_agent.tailor import _common_words, _concept

    p = Profile.model_validate(
        {
            **PROFILE,
            "skills": [
                *PROFILE["skills"],
                {"name": "AI-assisted development (Claude Code, Codex)"},
            ],
        }
    )
    job = {
        **JOB,
        "description": "You know AI-assisted engineering and write unit tests. "
        "Kotlin services, Azure DevOps.",
    }
    common, known = _common_words(job), Known(p)
    assert _concept("AI-assisted engineering", common, known)
    # A name the profile lacks still can't come in through a quote.
    assert not _concept("Kotlin services", common, known)
    # Names alone are a product's name, whatever the profile holds of them.
    assert not _concept("Python Kafka", common, known)
    assert not _concept("Azure DevOps", common, known)

    raw = answer(
        keywords=["AI-assisted engineering", "Kotlin services"],
        evidence=[
            {
                "keyword": "AI-assisted engineering",
                "quote": "AI-assisted development (Claude Code, Codex)",
            },
            {"keyword": "Kotlin services", "quote": "Wrote Go tools."},
        ],
        competencies=["AI-assisted engineering", "Kotlin services"],
    )
    r = to_result(raw, job, p, CvPrefs(), "en")
    by = {k.term: k for k in r.keywords}
    assert by["AI-assisted engineering"].kind == "supported"
    assert by["AI-assisted engineering"].evidence == (
        "AI-assisted development (Claude Code, Codex)"
    )
    assert by["Kotlin services"].kind == "gap"
    assert r.competencies == ["AI-assisted engineering"]


def test_two_spellings_of_one_word_are_the_same_word():
    job = {
        **JOB,
        "description": JOB["description"].replace("REST APIs", "RESTful APIs"),
    }
    p = Profile.model_validate(
        {**PROFILE, "skills": [*PROFILE["skills"], {"name": "REST APIs"}]}
    )
    raw = answer(keywords=["RESTful APIs"], competencies=["RESTful APIs"])
    r = to_result(raw, job, p, CvPrefs(), "en")
    assert [(k.term, k.kind) for k in r.keywords] == [("RESTful APIs", "listed")]
    assert r.competencies == ["RESTful APIs"] and r.warnings == []


ITALIAN = {
    **PROFILE,
    "headline": "Sviluppatore backend",
    "summary": "Sviluppatore con 5 anni di esperienza su servizi Python per il mercato. Mi occupo delle API e della qualità del codice nel lavoro di squadra.",
    "experiences": [
        {
            "id": "x1",
            "role": "Sviluppatore",
            "company": "Lumen",
            "context": "Una scale-up dei pagamenti con sede a Milano.",
            "bullets": ["Ho costruito API in Python per clienti a Milano."],
        }
    ],
    "skills": [
        {"name": "Python"},
        {"name": "Raccolta dei requisiti"},
        {"name": "Kafka"},
    ],
    "languages": [
        {"id": "l1", "name": "Italiano", "level": "native"},
        {"id": "l2", "name": "Inglese", "level": "full"},
    ],
}


def _translated(**kw):
    raw = answer(
        headline="Backend Developer",
        experiences=[
            {
                "id": "e1",
                "context": kw.pop("context", "A payments scale-up based in Milan."),
                "bullets": [
                    {"index": 0, "text": "Built Python APIs for clients in Milan."}
                ],
            }
        ],
        skills=[
            {
                "category": "Skills",
                "names": ["Python", "Raccolta dei requisiti", "Kafka"],
            }
        ],
        **kw,
    )
    return result(raw, profile=ITALIAN, language="en")


def test_a_translated_cv_translates_the_context_the_skill_phrases_and_the_languages():
    r = _translated(
        skill_labels=[
            {"name": "Raccolta dei requisiti", "label": "Requirements gathering"},
            # A tool keeps its name; a label that names something new is not used.
            {"name": "Kafka", "label": "Kafka and Kubernetes"},
            {"name": "Not a skill", "label": "Whatever"},
        ],
        languages=[
            {"name": "Italiano", "label": "Italian"},
            {"name": "Inglese", "label": "English, C2 certified 2024"},
        ],
    )
    assert (
        r.profile["experiences"][0]["context"] == "A payments scale-up based in Milan."
    )
    assert [x["name"] for x in r.profile["skills"]] == [
        "Python",
        "Requirements gathering",
        "Kafka",
    ]
    # A language's name is a word or a few: nothing more rides on it.
    assert [x["name"] for x in r.profile["languages"]] == ["Italian", "Inglese"]


def test_a_context_that_says_more_goes_back_and_the_same_language_changes_nothing():
    r = _translated(
        context="A payments scale-up with 300 people, running on Kubernetes."
    )
    assert (
        r.profile["experiences"][0]["context"]
        == "Una scale-up dei pagamenti con sede a Milano."
    )
    (undone,) = [w for w in r.warnings if w.kind == "context_restored"]
    assert undone.terms == ["300", "Kubernetes"]
    # The CV in the profile's language: skills and languages keep their names.
    raw = answer(
        skill_labels=[{"name": "Kafka", "label": "Apache Kafka streams"}],
        languages=[{"name": "English", "label": "Anglais"}],
    )
    profile = {
        **PROFILE,
        "languages": [{"id": "l1", "name": "English", "level": "full"}],
    }
    r = result(raw, profile=profile, language="en")
    assert "Kafka" in [x["name"] for x in r.profile["skills"]]
    assert [x["name"] for x in r.profile["languages"]] == ["English"]


def test_the_length_is_part_of_what_a_cv_depends_on():
    assert tailor.fingerprint(JOB, CvPrefs(), "en") != tailor.fingerprint(
        JOB, CvPrefs(length="full"), "en"
    )
    assert tailor.fingerprint(JOB, CvPrefs(), "en") != tailor.fingerprint(
        JOB, CvPrefs(length="compact"), "en"
    )


def test_a_cv_from_before_the_length_matches_the_full_one():
    """It printed everything, as "full" does: what it was fingerprinted with then."""
    import hashlib
    import json

    prefs = CvPrefs(length="full")
    before = json.dumps(
        [JOB["title"], JOB["description"], "en", prefs.locked, prefs.guidance],
        ensure_ascii=False,
        sort_keys=True,
    )
    old = hashlib.sha256(before.encode()).hexdigest()[:16]
    assert tailor.fingerprint(JOB, prefs, "en") == old


def test_a_singular_of_the_profiles_plural_is_no_new_name():
    """Italian writes "le API": the profile's "REST APIs", not a new tool."""
    profile = {
        **ITALIAN,
        "experiences": [
            {
                "id": "x1",
                "role": "Developer",
                "company": "Lumen",
                "bullets": ["Built Python services and REST APIs for banks."],
            }
        ],
        "summary": "Developer with 5 years on Python services and REST APIs for banks.",
        "headline": "Backend Developer",
    }
    raw = answer(
        experiences=[
            {
                "id": "e1",
                "bullets": [
                    {
                        "index": 0,
                        "text": "Sviluppo di servizi Python e REST API per banche.",
                    }
                ],
            }
        ],
    )
    r = result(raw, profile=profile, language="it")
    assert r.profile["experiences"][0]["bullets"] == [
        "Sviluppo di servizi Python e REST API per banche."
    ]
    assert not [w for w in r.warnings if w.kind == "bullet_restored"]


def test_a_word_the_profile_writes_in_the_plural_is_no_tool_of_that_name():
    """ "Excel" isn't the profile's "excels": only a name shaped like one has a plural."""
    profile = {**PROFILE, "summary": "Backend engineer who excels at Python services."}
    raw = answer(
        experiences=[
            {
                "id": "e1",
                "bullets": [{"index": 1, "text": "Ran the on-call rotation in Excel."}],
            }
        ]
    )
    r = result(raw, profile=profile)
    assert r.profile["experiences"][0]["bullets"][0] == "Ran the on-call rotation."
    (undone,) = [w for w in r.warnings if w.kind == "bullet_restored"]
    assert undone.terms == ["Excel"]


def test_a_long_quote_of_the_profile_still_backs_its_keyword():
    bullet = "Wrote the checks first, " + "then the code, " * 25 + "for every service."
    assert len(bullet) > tailor.MAX_QUOTE
    p = Profile.model_validate(
        {
            **PROFILE,
            "experiences": [
                {
                    "id": "x1",
                    "role": "Developer",
                    "company": "Lumen",
                    "bullets": [bullet],
                }
            ],
        }
    )
    raw = answer(
        keywords=["unit tests"], evidence=[{"keyword": "unit tests", "quote": bullet}]
    )
    (k,) = to_result(raw, EVIDENCE_JOB, p, CvPrefs(), "en").keywords
    assert k.kind == "supported" and k.evidence == bullet[: tailor.MAX_QUOTE]


def test_a_skill_quoted_for_a_keyword_is_printed_even_when_the_ai_leaves_it_out():
    p = Profile.model_validate(
        {**SKILLED, "skills": [*SKILLED["skills"], {"name": "Oracle DB"}]}
    )
    raw = answer(
        keywords=["relational databases"],
        evidence=[{"keyword": "relational databases", "quote": "Oracle DB"}],
        skills=[
            {
                "category": "Backend",
                "names": ["Go", "Kafka", "PostgreSQL", "Bash", "Jira", "Figma"],
            }
        ],
    )
    r = to_result(raw, EVIDENCE_JOB, p, CvPrefs(), "en")
    assert "Oracle DB" in [x["name"] for x in r.profile["skills"]]
    assert "Oracle DB" not in r.omitted.skills and "Shell" in r.omitted.skills


def test_a_description_is_not_cut_after_an_abbreviation():
    from career_agent.tailor import _fit

    text = (
        "A job queue on PostgreSQL. It retries what fails, e.g. "
        "Emails and reports, and approx. ten other kinds of work. " + "More. " * 60
    )
    # "e.g." would fit, the sentence it's in doesn't: the cut is before the sentence.
    assert _fit(text.strip(), 60) == "A job queue on PostgreSQL."
    assert _fit(text.strip(), 115) == (
        "A job queue on PostgreSQL. It retries what fails, e.g. "
        "Emails and reports, and approx. ten other kinds of work."
    )


def test_a_single_word_is_never_backed_by_a_quote():
    """A tool the posting writes in lowercase is still a tool: the profile holds it or not."""
    job = {
        **JOB,
        "description": JOB["description"] + "\nPipelines with pandas and dbt.",
    }
    raw = answer(
        keywords=["pandas", "Python"],
        evidence=[
            {"keyword": "pandas", "quote": "Built REST APIs in Python for 3M users."}
        ],
        experiences=[
            {
                "id": "e1",
                "bullets": [
                    {
                        "index": 0,
                        "text": "Built REST APIs in Python with pandas for 3M users.",
                    }
                ],
            }
        ],
    )
    r = to_result(raw, job, Profile.model_validate(PROFILE), CvPrefs(), "en")
    by = {k.term: k for k in r.keywords}
    assert by["pandas"].kind == "gap" and by["pandas"].evidence is None
    assert (
        "Built REST APIs in Python for 3M users."
        in r.profile["experiences"][0]["bullets"]
    )
    (undone,) = [w for w in r.warnings if w.kind == "bullet_restored"]
    assert undone.terms == ["pandas"]


def test_a_reworded_context_is_shown_as_a_change():
    first, *rest = PROFILE["experiences"]
    profile = {
        **PROFILE,
        "experiences": [{**first, "context": "A payments scale-up."}, *rest],
    }
    raw = answer()
    raw["experiences"][0]["context"] = "A scale-up in payments."
    r = result(raw, profile=profile)
    assert r.profile["experiences"][0]["context"] == "A scale-up in payments."
    assert "A scale-up in payments." in r.marked
    # Left as it was: nothing to show.
    raw["experiences"][0]["context"] = "A payments scale-up."
    assert "A payments scale-up." not in result(raw, profile=profile).marked


def test_a_shortened_description_keeps_its_line_breaks():
    from career_agent.tailor import _fit

    text = "Built the queue.\nLed the migration.\nShipped it to " + "x" * 80 + "."
    assert _fit(text, 40) == "Built the queue.\nLed the migration."
    # One sentence too long for the limit stays whole; a text that fits is untouched.
    assert _fit("A queue " + "y" * 80 + ". More.", 20) == "A queue " + "y" * 80 + "."
    assert _fit(text, 500) == text


def test_a_cv_in_the_postings_language_is_resolved_by_the_server(monkeypatch):
    german = (
        "Wir suchen eine Person mit Erfahrung für das Team: Go, Kafka und Kubernetes."
    )
    db.save_job(JOB | {"description": german})
    client.put("/api/profile", json={"profile": PROFILE})
    calls = _engine(monkeypatch, answer())
    r = client.post("/api/jobs/cv", json={"url": URL, "language": "job"})
    assert r.status_code == 202
    assert _settled()["language"] == "de"
    assert "German" in calls[0]["system"] or "Deutsch" in calls[0]["system"]
    bad = client.post("/api/jobs/cv", json={"url": URL, "language": "xx"})
    assert bad.status_code == 422
