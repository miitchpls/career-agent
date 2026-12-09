"""What a posting's link says, and nothing else: no database, no request. Shared by the code
that opens postings, the applications and the migrations."""

import re
from dataclasses import dataclass
from typing import Literal
from urllib.parse import parse_qs, urlparse

LinkSite = Literal["linkedin", "indeed"]

_LINKEDIN_ID = re.compile(r"(?:^|-)(\d{6,12})/?$")


@dataclass(frozen=True)
class Link:
    site: LinkSite
    key: str  # LinkedIn job id, or Indeed's "jk"
    url: str  # the canonical address the boards' rows use


def parse(raw: str) -> Link | None:
    """The posting a LinkedIn or Indeed link points at; None for anything else.

    LinkedIn: /jobs/view/<id>, /jobs/view/<slug>-<id>, or a list page with ?currentJobId=<id>,
    on any country subdomain. Indeed: any page with ?jk=<id> (viewjob, a search's side panel).
    """
    text = raw.strip()
    if not re.match(r"https?://", text, re.IGNORECASE):
        text = "https://" + text
    try:
        u = urlparse(text)
    except ValueError:
        return None
    host = (u.hostname or "").lower()
    query = parse_qs(u.query)
    if host == "linkedin.com" or host.endswith(".linkedin.com"):
        job_id = next(iter(query.get("currentJobId", [])), None)
        if not job_id:
            path = re.sub(r"^/comm", "", u.path)
            if path.startswith("/jobs/view/"):
                m = _LINKEDIN_ID.search(path.removeprefix("/jobs/view/"))
                job_id = m[1] if m else None
        if job_id and job_id.isdigit():
            return Link(
                "linkedin", job_id, f"https://www.linkedin.com/jobs/view/{job_id}"
            )
    if re.search(r"(^|\.)indeed\.[a-z.]+$", host):
        jk = next(iter(query.get("jk", [])), None) or next(
            iter(query.get("vjk", [])), None
        )
        if jk and re.fullmatch(r"[0-9a-f]{8,32}", jk):
            # The US site answers on both; JobSpy's rows say www.
            host = "www.indeed.com" if host == "indeed.com" else host
            return Link("indeed", jk, f"https://{host}/viewjob?jk={jk}")
    return None


def posting_key(url: str) -> str | None:
    """One key per posting (web/src/lib/job-link.ts postingKey is the same rule); None without a link."""
    url = url.strip()
    if not url:
        return None
    link = parse(url)
    if link:
        return f"{link.site}:{link.key}"
    u = urlparse(url if "://" in url else f"https://{url}")
    host = (u.hostname or "").lower().removeprefix("www.")
    return f"{host}{u.path.rstrip('/')}" if host else url
