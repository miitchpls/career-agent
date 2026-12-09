import csv
import io
from datetime import date

import pytest
from fastapi.testclient import TestClient
from openpyxl import load_workbook

from career_agent import boards, db
from career_agent.app import app

client = TestClient(app)


@pytest.fixture(autouse=True)
def no_board(monkeypatch):
    monkeypatch.setattr(
        boards, "open_linkedin", lambda *_: pytest.fail("asked LinkedIn")
    )
    monkeypatch.setattr(boards, "open_indeed", lambda *_: pytest.fail("asked Indeed"))


def add(title, at, status="applied", **kw):
    r = client.post(
        "/api/applications",
        json={"title": title, "status": status, "at": at} | kw,
    )
    assert r.status_code == 200, r.text
    return r.json()["application"]


def export(lang="it", **body):
    return client.post(
        "/api/applications/export",
        json={"columns": ["sent", "company", "title", "status"]} | body,
        headers={"Accept-Language": lang},
    )


def sheet(r, name=None):
    wb = load_workbook(io.BytesIO(r.content))
    ws = wb[name] if name else wb.active
    return [list(row) for row in ws.iter_rows(values_only=True)], wb


@pytest.fixture
def three():
    """Sent on 10 and 30 November (late evening in UTC: 1 December in Rome), one to send."""
    a = add(
        "Backend Engineer",
        "2026-11-10T09:00:00+00:00",
        company="Northwind",
        location="Milano",
        url="https://careers.northwind.example/jobs/1",
    )
    client.patch(f"/api/applications/{a['id']}", json={"notes": '=HYPERLINK("x")'})
    b = add("Data Engineer", "2026-11-30T23:30:00+00:00", company="Globex")
    c = add(
        "Python Developer", "2026-11-20T09:00:00+00:00", "saved", company="Acmè Srl"
    )
    return a, b, c


def test_the_excel_file_has_the_columns_in_the_order_asked(three):
    r = export(columns=["company", "sent", "status"], tz="Europe/Rome")
    assert r.status_code == 200
    assert r.headers["content-type"].startswith(
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    rows, wb = sheet(r)
    assert wb.active.title == "Candidature"
    assert rows[0] == ["Azienda", "Data di invio", "Stato"]
    # Oldest first; the one to send is left out by default; the dates are the user's days.
    assert [r[0] for r in rows[1:]] == ["Northwind", "Globex"]
    assert rows[2][1].date() == date(2026, 12, 1)
    assert rows[1][2] == "Inviata"
    assert wb.active["B2"].number_format == "dd/mm/yyyy"


def test_dates_statuses_and_search_choose_the_applications(three):
    def titles(**body):
        rows, _ = sheet(export(columns=["title"], **body))
        return [r[0] for r in rows[1:]]

    # The last day is included, in the user's time zone.
    assert titles(**{"from": "2026-11-01", "to": "2026-11-30"}, tz="Europe/Rome") == [
        "Backend Engineer"
    ]
    assert titles(**{"from": "2026-11-01", "to": "2026-11-30"}) == [
        "Backend Engineer",
        "Data Engineer",
    ]
    assert titles(statuses=["saved"]) == ["Python Developer"]
    assert titles(statuses=["saved", "applied"], q="acme") == ["Python Developer"]


def test_text_stays_text_and_links_are_links(three):
    rows, wb = sheet(export(columns=["notes", "url", "site"]))
    ws = wb.active
    assert ws["A2"].data_type != "f" and ws["A2"].value == '=HYPERLINK("x")'
    assert ws["B2"].hyperlink.target == "https://careers.northwind.example/jobs/1"
    assert rows[1][2] == "Altro sito"


def test_the_history_sheet_lists_every_status(three):
    a = three[0]
    client.patch(f"/api/applications/{a['id']}", json={"status": "interview"})
    r = export(lang="en", history=True)
    rows, _ = sheet(r, "Status history")
    assert rows[0] == ["Date", "Company", "Position", "Status"]
    assert [r[3] for r in rows[1:]] == ["Sent", "Interview", "Sent"]


def test_csv_follows_the_language_separator_and_never_runs_formulas(three):
    r = export(format="csv", columns=["sent", "company", "notes"])
    assert r.headers["content-type"].startswith("text/csv")
    text = r.content.decode("utf-8")
    assert text.startswith("﻿")
    rows = list(csv.reader(io.StringIO(text[1:]), delimiter=";"))
    assert rows[0] == ["Data di invio", "Azienda", "Note"]
    assert rows[1] == ["2026-11-10", "Northwind", '\'=HYPERLINK("x")']
    en = export("en", format="csv", columns=["company"]).content.decode("utf-8")
    assert en.splitlines()[0] == "﻿Company"


def test_scores_take_the_languages_decimal_separator(three):
    url = three[0]["url"]
    db.save_job(
        {
            "url": url,
            "site": "other",
            "title": "Backend Engineer",
            "company": "Northwind",
            "work_mode": "remote",
            "description": "",
        }
    )
    sid = db.create_score(url, None, "x", "claude", None)
    db.update_score(sid, status="ready", value=4.5, decision="apply")
    it = export(format="csv", columns=["company", "score"]).content.decode("utf-8")
    assert it.splitlines()[1] == "Northwind;4,5"
    en = export("en", format="csv", columns=["company", "score"]).content.decode()
    assert en.splitlines()[1] == "Northwind,4.5"
    rows, _ = sheet(export(columns=["score"]))
    assert rows[1] == [4.5]
    # Every digit, as the dialog's preview shows it; a whole number without decimals.
    db.update_score(sid, status="ready", value=4.1234567, decision="apply")
    it = export(format="csv", columns=["company", "score"]).content.decode("utf-8")
    assert it.splitlines()[1] == "Northwind;4,1234567"
    db.update_score(sid, status="ready", value=4.0, decision="apply")
    en = export("en", format="csv", columns=["company", "score"]).content.decode()
    assert en.splitlines()[1] == "Northwind,4"


def test_control_characters_and_long_texts_fit_in_a_cell(three):
    a = three[0]
    client.patch(
        f"/api/applications/{a['id']}",
        json={"notes": "first\x0cpage", "posting": "😀" * 20_000},
    )
    r = export(columns=["notes", "posting"])
    assert r.status_code == 200
    rows, _ = sheet(r)
    assert rows[1][0] == "firstpage"
    assert len(rows[1][1].encode("utf-16-le")) <= 2 * 32_767


def test_the_file_name_says_the_dates(three):
    r = export(**{"from": "2026-11-01", "to": "2026-11-30"})
    assert (
        'filename="candidature_2026-11-01_2026-11-30.xlsx"'
        in r.headers["content-disposition"]
    )
    r = export("de", format="csv", to="2026-11-30")
    assert 'filename="bewerbungen_2026-11-30.csv"' in r.headers["content-disposition"]


def test_nothing_to_export_says_so(three):
    r = export(**{"from": "2025-01-01", "to": "2025-01-31"})
    assert r.status_code == 404
    assert r.json()["detail"] == "Nessuna candidatura con queste date e questi stati."


@pytest.mark.parametrize(
    "body",
    [
        {"columns": []},
        {"columns": ["company", "company"]},
        {"columns": ["salary"]},
        {"tz": "Mars/Olympus"},
        {"format": "pdf"},
        {"from": "2026-12-01", "to": "2026-11-01"},
    ],
)
def test_a_bad_request_is_refused(body):
    assert export(**body).status_code == 422


def test_the_search_folds_every_mark_as_the_page_does(three):
    from career_agent.export import matches

    # A spacing mark (Devanagari visarga, Mc) goes too, as with the page's \p{M}.
    assert matches({"title": "कः Engineer", "company": "", "location": ""}, "क")
    assert matches({"title": "Ingénieur", "company": "", "location": ""}, "ingenieur")


def test_a_long_search_is_not_refused(three):
    r = export(q="python " * 100)
    assert r.status_code == 404  # nothing matches, but the request is fine


def test_only_web_addresses_become_links(three):
    add("Go Developer", "2026-11-25T09:00:00+00:00", url="acme careers page")
    rows, wb = sheet(export(columns=["title", "url"]))
    links = {
        r[0]: wb.active.cell(row=i, column=2).hyperlink for i, r in enumerate(rows, 1)
    }
    assert links["Backend Engineer"].target.startswith("https://")
    assert links["Go Developer"] is None


ALL = [
    "sent", "company", "title", "location", "site", "url", "status", "status_at", "score",
    "cv", "notes", "posting",
]  # fmt: skip


def preview(lang="it", **body):
    r = client.post(
        "/api/applications/export/preview",
        json={"columns": ["sent", "company", "title", "status"]} | body,
        headers={"Accept-Language": lang},
    )
    assert r.status_code == 200, r.text
    return r.json()


def _scored(url: str, value: float) -> None:
    db.save_job({"url": url, "site": "linkedin", "title": "t", "work_mode": "remote"})
    s = db.create_score(url, None, "x", "claude", None)
    db.update_score(s, status="ready", value=value, decision="apply")


@pytest.mark.parametrize("lang", ["it", "en"])
def test_the_csv_preview_is_the_files_first_rows(three, lang):
    url = "https://www.linkedin.com/jobs/view/4400000321"
    add("SRE", "2026-11-25T09:00:00+00:00", company="Initech", url=url)
    _scored(url, 4.25)
    body = {"columns": ALL, "format": "csv", "tz": "Europe/Rome"}
    shown = preview(lang, **body)
    text = export(lang, **body).content.decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(text), delimiter=";" if lang == "it" else ","))
    assert shown["header"] == rows[0]
    assert shown["rows"] == rows[1 : 1 + len(shown["rows"])]
    assert shown["count"] == len(rows) - 1 == 3
    assert ("4,25" if lang == "it" else "4.25") in shown["rows"][1]  # the score
    assert '\'=HYPERLINK("x")' in shown["rows"][0]  # never a formula


@pytest.mark.parametrize("lang", ["it", "nl", "ja"])
def test_the_excel_preview_shows_each_cell_as_excel_does(three, lang):
    body = {"columns": ["sent", "company", "notes", "score"], "tz": "Europe/Rome"}
    shown = preview(lang, **body)
    rows, wb = sheet(export(lang, **body))
    assert shown["header"] == rows[0]
    assert shown["count"] == len(rows) - 1
    fmt = wb.active["A2"].number_format
    day = {"dd/mm/yyyy": "10/11/2026", "dd-mm-yyyy": "10-11-2026"}.get(
        fmt, "2026-11-10"
    )
    assert shown["rows"][0] == [day, "Northwind", '=HYPERLINK("x")', ""]
    for got, row in zip(shown["rows"], rows[1:], strict=False):
        assert got[1:3] == [row[1], row[2] or ""]


def test_the_preview_counts_each_status_within_the_days_and_the_search(three):
    shown = preview(statuses=["saved"], **{"from": "2026-11-01", "to": "2026-11-30"})
    assert shown["count"] == 1
    assert shown["statuses"] == {"applied": 2, "saved": 1}
    assert preview(q="globex")["statuses"] == {"applied": 1}


def test_a_preview_of_nothing_is_empty_not_missing():
    shown = preview()
    assert shown == {
        "count": 0,
        "statuses": {},
        "header": ["Data di invio", "Azienda", "Posizione", "Stato"],
        "rows": [],
    }


def test_a_preview_without_columns_still_counts_but_the_file_needs_one(three):
    shown = preview(columns=[])  # the ones sent: the saved one is left out
    assert shown["count"] == 2
    assert shown["header"] == []
    assert shown["rows"] == [[], []]
    assert export(columns=[]).status_code == 422
