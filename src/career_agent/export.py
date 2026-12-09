"""The applications as a file: Excel or CSV, the columns and the order the user picks.

Which applications: those sent within the dates (the day it was sent, in the user's time zone;
one not sent yet counts from when it was added), whose current status is among those asked, and,
with a search, whose position, company or place has every word of it. The dialog's count and
preview come from here too (`preview`), written by the code that writes the file.
"""

import csv
import io
import re
import unicodedata
from collections import Counter
from datetime import UTC, date, datetime
from typing import Literal, get_args
from urllib.parse import quote, urlparse
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from openpyxl import Workbook
from openpyxl.cell.cell import ILLEGAL_CHARACTERS_RE
from openpyxl.styles import Alignment, Font
from openpyxl.utils import get_column_letter
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from . import applications
from .i18n import LOCALE, t

Column = Literal[
    "sent", "company", "title", "location", "site", "url", "status", "status_at", "score", "cv", "notes",
    "posting",
]  # fmt: skip
COLUMNS: tuple[Column, ...] = get_args(Column)
DATES: set[Column] = {"sent", "status_at"}

# Applications not sent yet are left out unless asked for.
SENT: list[applications.Status] = [
    s for s in get_args(applications.Status) if s != "saved"
]

# Excel holds at most this many characters in a cell, counted in UTF-16 units.
_CELL_MAX = 32_767
# The list separator Excel expects from a CSV where the decimal separator is a comma.
_COMMA_DECIMALS = {"it", "de", "es", "fr", "pt", "nl", "ru", "tr", "id"}
# How a date shows in Excel, per language (its own cells, not the system's).
_DATE_FORMATS = {
    "en": "dd/mm/yyyy",
    "it": "dd/mm/yyyy",
    "es": "dd/mm/yyyy",
    "fr": "dd/mm/yyyy",
    "pt": "dd/mm/yyyy",
    "id": "dd/mm/yyyy",
    "de": "dd.mm.yyyy",
    "ru": "dd.mm.yyyy",
    "tr": "dd.mm.yyyy",
    "nl": "dd-mm-yyyy",
}
_WIDTH = {"notes": 50, "posting": 60, "url": 40}
PREVIEW_ROWS = 3  # the first rows the dialog shows


class ExportRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    columns: list[Column] = Field(min_length=1, max_length=len(COLUMNS))
    format: Literal["xlsx", "csv"] = "xlsx"
    since: date | None = Field(
        None, alias="from"
    )  # first day, included; none: since ever
    until: date | None = Field(
        None, alias="to"
    )  # last day, included; none: up to today
    tz: str = "UTC"  # the user's time zone (IANA), for which day a date falls on
    statuses: list[applications.Status] = Field(default_factory=lambda: list(SENT))
    q: str = ""  # as long as the list's search, which has no limit
    history: bool = False  # Excel only: a second sheet with every status, one row each

    @field_validator("columns")
    @classmethod
    def _unique(cls, v: list[Column]) -> list[Column]:
        if len(set(v)) != len(v):
            raise ValueError("a column is repeated")
        return v

    @field_validator("tz")
    @classmethod
    def _zone(cls, v: str) -> str:
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError) as e:
            raise ValueError("unknown time zone") from e
        return v

    @model_validator(mode="after")
    def _order(self) -> "ExportRequest":
        if self.since and self.until and self.since > self.until:
            raise ValueError("'from' is after 'to'")
        return self


class PreviewRequest(ExportRequest):
    """The dialog's request, which may have no column yet: it still counts the applications."""

    columns: list[Column] = Field(default_factory=list, max_length=len(COLUMNS))


class EmptyExport(Exception):
    """No application matches."""


def _fold(s: str) -> str:
    """Without accents or any other mark (Unicode M*), as the page's search folds it."""
    return "".join(
        c
        for c in unicodedata.normalize("NFD", s)
        if not unicodedata.category(c).startswith("M")
    ).lower()


def matches(app: dict, q: str) -> bool:
    """Every word of the search in the title, company or place (any order, accents aside)."""
    hay = _fold(f"{app['title']} {app['company']} {app['location']}")
    return all(w in hay for w in _fold(q).split())


def _local(iso: str, zone: ZoneInfo) -> datetime:
    at = datetime.fromisoformat(iso)
    return (at if at.tzinfo else at.replace(tzinfo=UTC)).astimezone(zone)


def _within(req: ExportRequest) -> list[dict]:
    """The applications sent within the days and matching the search, whatever the status."""
    zone = ZoneInfo(req.tz)
    out = []
    for a in applications.all_():
        day = _local(a["sentAt"], zone).date()
        if (req.since and day < req.since) or (req.until and day > req.until):
            continue
        if matches(a, req.q):
            out.append(a)
    return out


def _of_statuses(req: ExportRequest, apps: list[dict]) -> list[dict]:
    """Those whose current status is asked for, oldest sent first."""
    wanted = set(req.statuses)
    return sorted(
        (a for a in apps if a["events"][-1]["status"] in wanted),
        key=lambda a: (a["sentAt"], a["id"]),
    )


def select(req: ExportRequest) -> list[dict]:
    """The applications asked for, oldest sent first."""
    return _of_statuses(req, _within(req))


def _site(app: dict) -> str:
    return {"linkedin": "LinkedIn", "indeed": "Indeed"}.get(
        app["site"], t("export_site_other")
    )


def _value(app: dict, col: Column, zone: ZoneInfo):
    """A cell: a date for the dates, a number for the score, text otherwise."""
    last = app["events"][-1]
    match col:
        case "sent":
            return _local(app["sentAt"], zone).date()
        case "status_at":
            return _local(last["at"], zone).date()
        case "status":
            return t(f"export_status_{last['status']}")
        case "site":
            return _site(app)
        case "score":
            return app["score"]["value"] if app["score"] else None
        case "posting":
            return app["posting"]["description"] if app["posting"] else ""
        case "cv":
            return app["cv"] or ""
        case _:
            return app[col] or ""


def _clip(v: str) -> str:
    """Text cut to what an Excel cell holds (an emoji counts twice there)."""
    units = v.encode("utf-16-le")
    if len(units) <= 2 * _CELL_MAX:
        return v
    return units[: 2 * _CELL_MAX].decode("utf-16-le", "ignore")


def _number(v: float, comma: bool) -> str:
    """A number as the spreadsheet reads it: "4.5", or "4,5" where decimals take a comma;
    every digit it has."""
    text = str(int(v)) if float(v).is_integer() else repr(float(v))
    return text.replace(".", ",") if comma else text


def _text_cell(v: str) -> str:
    """Text as the spreadsheet must show it, never as a formula it would run."""
    if v[:1] in ("=", "+", "-", "@", "\t", "\r"):
        v = "'" + v
    return _clip(v)


def _csv_cell(v, comma: bool) -> str:
    """A value as a CSV cell holds it."""
    if v is None:
        return ""
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, str):
        return _text_cell(v)
    return _number(v, comma)


def _xlsx_text(v: str) -> str:
    """A text as an Excel cell holds it: no control characters, cut to what fits."""
    return _clip(ILLEGAL_CHARACTERS_RE.sub("", v))


def _shown(v, fmt: Literal["xlsx", "csv"], comma: bool) -> str:
    """A value as the file shows it, as text: a CSV's cell, or an Excel cell as Excel
    displays it (a date in the language's format, a number with its decimal comma)."""
    if fmt == "csv":
        return _csv_cell(v, comma)
    if v is None:
        return ""
    if isinstance(v, date):
        pattern = _DATE_FORMATS.get(LOCALE.get(), "yyyy-mm-dd")
        return v.strftime(
            pattern.replace("dd", "%d").replace("mm", "%m").replace("yyyy", "%Y")
        )
    if isinstance(v, str):
        return _xlsx_text(v)
    return _number(v, comma)


def _csv(req: ExportRequest, apps: list[dict]) -> bytes:
    zone = ZoneInfo(req.tz)
    buf = io.StringIO()
    comma = LOCALE.get() in _COMMA_DECIMALS
    sep = ";" if comma else ","
    w = csv.writer(buf, delimiter=sep, lineterminator="\r\n")
    w.writerow([t(f"export_col_{c}") for c in req.columns])
    for a in apps:
        w.writerow([_csv_cell(_value(a, c, zone), comma) for c in req.columns])
    # The byte order mark tells Excel the file is UTF-8, accents and all.
    return ("﻿" + buf.getvalue()).encode("utf-8")


def _sheet_title(text: str) -> str:
    return re.sub(r"[\[\]:*?/\\]", " ", text)[:31] or "Sheet"


def _write(
    ws, header: list[str], rows: list[list], widths: list[int], fmt: str
) -> None:
    ws.append(header)
    for cell in ws[1]:
        cell.font = Font(bold=True)
    for r in rows:
        ws.append([None] * len(header))
        for i, v in enumerate(r, start=1):
            cell = ws.cell(row=ws.max_row, column=i)
            if isinstance(v, str):
                # Control characters (a form feed in a pasted posting) aren't allowed in a cell.
                cell.value = _xlsx_text(v)
                cell.data_type = "s"  # "=..." stays text, never a formula
            else:
                cell.value = v
                if isinstance(v, date):
                    cell.number_format = fmt
    for i, width in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = width
    ws.freeze_panes = "A2"
    if rows:
        ws.auto_filter.ref = ws.dimensions


def _xlsx(req: ExportRequest, apps: list[dict]) -> bytes:
    zone = ZoneInfo(req.tz)
    fmt = _DATE_FORMATS.get(LOCALE.get(), "yyyy-mm-dd")
    wb = Workbook()
    ws = wb.active
    ws.title = _sheet_title(t("export_sheet_applications"))
    header = [t(f"export_col_{c}") for c in req.columns]
    rows = [[_value(a, c, zone) for c in req.columns] for a in apps]

    def width(i: int, c: Column) -> int:
        if c in DATES:
            return 12
        longest = max([len(header[i])] + [len(str(r[i] or "")) for r in rows])
        return min(max(longest + 2, 8), _WIDTH.get(c, 36))

    _write(ws, header, rows, [width(i, c) for i, c in enumerate(req.columns)], fmt)
    for r, a in enumerate(apps, start=2):
        # A link only to a web page: a hand-added one may hold any text.
        if "url" in req.columns and urlparse(a["url"]).scheme in ("http", "https"):
            ws.cell(row=r, column=req.columns.index("url") + 1).hyperlink = a["url"]
        for c in ("notes", "posting"):
            if c in req.columns:
                cell = ws.cell(row=r, column=req.columns.index(c) + 1)
                cell.alignment = Alignment(wrap_text=True, vertical="top")

    if req.history:
        hs = wb.create_sheet(_sheet_title(t("export_sheet_history")))
        cols = [
            t("export_col_date"),
            t("export_col_company"),
            t("export_col_title"),
            t("export_col_status"),
        ]
        events = [
            [_local(e["at"], zone).date(), a["company"], a["title"], t(f"export_status_{e['status']}")]
            for a in apps
            for e in a["events"]
        ]  # fmt: skip
        _write(hs, cols, events, [12, 28, 36, 20], fmt)

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


def filename(req: ExportRequest, today: date) -> str:
    """ "candidature_2026-11-07_2026-12-07.xlsx": the dates asked, up to today when open."""
    stem = t("export_filename")
    until = req.until or today
    days = (
        f"{req.since.isoformat()}_{until.isoformat()}"
        if req.since
        else until.isoformat()
    )
    return f"{stem}_{days}.{req.format}"


def content_disposition(name: str) -> str:
    """The file's name for any browser: plain ASCII, and the exact one in UTF-8 (RFC 6266)."""
    ascii_name = (
        name.encode("ascii", "ignore").decode() or f"export.{name.rsplit('.', 1)[-1]}"
    )
    if ascii_name.startswith("_"):
        ascii_name = "export" + ascii_name
    return f"attachment; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name)}"


def preview(req: PreviewRequest) -> dict:
    """What the dialog shows before the file is made: how many it holds, how many of each
    status are within the days and the search (for the status choices), the header and the
    first rows, each cell as the file shows it."""
    zone = ZoneInfo(req.tz)
    comma = LOCALE.get() in _COMMA_DECIMALS
    within = _within(req)
    apps = _of_statuses(req, within)
    return {
        "count": len(apps),
        "statuses": dict(Counter(a["events"][-1]["status"] for a in within)),
        "header": [t(f"export_col_{c}") for c in req.columns],
        "rows": [
            [_shown(_value(a, c, zone), req.format, comma) for c in req.columns]
            for a in apps[:PREVIEW_ROWS]
        ],
    }


def build(req: ExportRequest) -> tuple[bytes, str, str]:
    """The file, its name and its media type."""
    apps = select(req)
    if not apps:
        raise EmptyExport
    today = datetime.now(ZoneInfo(req.tz)).date()
    if req.format == "csv":
        return _csv(req, apps), filename(req, today), "text/csv; charset=utf-8"
    return (
        _xlsx(req, apps),
        filename(req, today),
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    )
