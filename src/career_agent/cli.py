"""`career-agent api`: the JSON API from a terminal, for an AI agent working in the repo or by hand.

    career-agent api GET /api/applications
    career-agent api POST /api/jobs/score '{"url": "https://..."}' --wait
    career-agent api POST /api/jobs/cv/pdf @body.json --out cv.pdf
    career-agent api POST /api/profile/import --file cv.pdf --wait

It starts the server when nothing answers (in the background, logging to data/server.log), so
it must run from the directory the server keeps its data in: the repository root. `--wait`
follows a background job (search, import, review, score, CV) until it ends and prints its
final state. Only the standard library (and the data lock): it works wherever the app is
installed.
"""

import argparse
import json
import mimetypes
import os
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path

from . import datalock

# Exit codes an agent can branch on.
OK, HTTP_ERROR, USAGE, JOB_FAILED, TIMED_OUT, NO_SERVER = 0, 1, 2, 3, 4, 5

POLL_SECONDS = 2.0
START_SECONDS = 30.0  # how long a server we started gets to answer
DATA_DIR = Path("data")  # the server's, relative to where both run: the repository root


class Usage(Exception):
    """The command line can't be carried out as given."""


def base_url() -> str:
    host = os.environ.get("HOST", "127.0.0.1")
    # Listening everywhere: ask it locally ("::" may not take IPv4, so over IPv6).
    host = {"0.0.0.0": "127.0.0.1", "::": "::1"}.get(host, host)
    if ":" in host and not host.startswith("["):
        host = f"[{host}]"
    return f"http://{host}:{os.environ.get('PORT', '8000')}"


class Http:
    """One server; every request carries the language its messages and AI prose should use."""

    def __init__(self, base: str, lang: str | None):
        self.base = base
        self.lang = lang

    def request(
        self,
        method: str,
        path: str,
        body: bytes | None = None,
        content_type: str | None = None,
        timeout: float = 600,
    ) -> tuple[int, str, bytes]:
        """(status, content type, body); HTTP errors are returned, not raised."""
        headers = {"Accept": "application/json"}
        if self.lang:
            headers["Accept-Language"] = self.lang
        if content_type:
            headers["Content-Type"] = content_type
        req = urllib.request.Request(
            self.base + path, data=body, method=method, headers=headers
        )
        try:
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return res.status, res.headers.get("content-type", ""), res.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get("content-type", ""), e.read()

    def json(self, method: str, path: str) -> dict:
        status, _, data = self.request(method, path)
        if status >= 400:
            raise RuntimeError(
                f"{method} {path}: HTTP {status}: {data.decode(errors='replace')}"
            )
        return json.loads(data)

    def alive(self) -> bool:
        try:
            status, _, _ = self.request("GET", "/api/status", timeout=2)
        except (OSError, ValueError):  # ValueError: an address urllib can't parse
            return False
        return status == 200


def _answers_within(http: Http, seconds: float, proc=None) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if http.alive():
            return True
        if proc is not None and proc.poll() is not None:
            return False  # the server we started gave up
        time.sleep(0.5)
    return False


def ensure_server(http: Http, start: bool) -> str | None:
    """None once the server answers, starting it in the background if allowed; else why not."""
    if http.alive():
        return None
    absent = f"no career-agent server at {http.base}"
    if datalock.held(DATA_DIR):
        # One is running on this data: busy, or on another address. Never a second one: at
        # startup it would mark the first one's running jobs as interrupted.
        if _answers_within(http, START_SECONDS):
            return None
        return (
            f"a career-agent server is running on {DATA_DIR}/ but doesn't answer at "
            f"{http.base}: set HOST and PORT to its address"
        )
    if not start:
        return absent
    log_path = DATA_DIR / "server.log"
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("ab") as log:
        proc = subprocess.Popen(
            [sys.executable, "-c", "import career_agent; career_agent.serve()"],
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,  # outlives this command
        )
    print(f"started the server at {http.base} (log: {log_path})", file=sys.stderr)
    if _answers_within(http, START_SECONDS, proc):
        return None
    # Two commands may have started one each: the other's holds the data and answers.
    if proc.poll() is not None and _answers_within(http, 5):
        return None
    if proc.poll() is None:
        proc.terminate()  # never leave behind a server nothing can reach
    return f"{absent}: it didn't start (see {log_path})"


# --------------------------------------------------------------------------- waiting


SEARCH = "search"  # a waiter's key for the board run, which /api/status reports


def _url_of(body) -> str:
    url = body.get("url") if isinstance(body, dict) else None
    if not isinstance(url, str) or not url:
        raise Usage("--wait needs the posting's `url` in a JSON object body")
    return urllib.parse.quote(url, safe="")


def waiter(method: str, path: str, body) -> tuple[str, str] | None:
    """(path to poll, key of the job's row in its answer) for a request that starts a
    background job, or None when the request finishes by itself."""
    route = urllib.parse.urlsplit(path).path.rstrip("/")
    if method != "POST":
        return None
    if route == "/api/search" or (
        route.startswith("/api/saved/") and route.endswith("/run")
    ):
        return "/api/status", SEARCH
    if route == "/api/jobs/score":
        return f"/api/jobs/score?url={_url_of(body)}", "score"
    if route == "/api/jobs/cv":
        return f"/api/jobs/cv?url={_url_of(body)}", "cv"
    if route in ("/api/profile/import", "/api/profile/draft/retry"):
        return "/api/profile", "draft"
    if route == "/api/profile/review":
        return "/api/profile/review", "review"
    return None


def _job_status(state: dict, key: str, started) -> str:
    """The status of the job this command started. The server stops showing a cancelled row
    (the one before it comes back, or none): a row that isn't ours means ours was cancelled."""
    row = state.get(key)
    if not row or (started is not None and row.get("id") != started):
        return "cancelled"
    return row["status"]


def wait(
    http: Http, poll_path: str, key: str, first: dict, timeout: float
) -> tuple[int, dict]:
    """Follow the job `first` (the starting request's answer) describes. (exit code, what to
    print): its final state, and for a search the summary the run was started with."""
    if key == SEARCH:
        if not first.get("queries"):
            # Cached, on hold or over budget: no run started, /api/status is an older one's.
            return OK, {"summary": first, "run": None}
        status_of = lambda s: "running" if s.get("running") else "ready"
        shape = lambda s: {"summary": first, "run": s}
    else:
        started = (first.get(key) or {}).get("id")
        status_of = lambda s: _job_status(s, key, started)
        shape = lambda s: s
    deadline = time.monotonic() + timeout
    while True:
        state = http.json("GET", poll_path)
        status = status_of(state)
        if status != "running":
            if status == "cancelled":
                print("the job was cancelled", file=sys.stderr)
            # A draft waiting for review is the import's success.
            return (OK if status == "ready" else JOB_FAILED), shape(state)
        if time.monotonic() > deadline:
            return TIMED_OUT, shape(state)
        time.sleep(POLL_SECONDS)


# --------------------------------------------------------------------------- output


def pick(value, fields: list[str]) -> tuple[object, list[str]]:
    """Only `fields` of every object in the top-level list, or in each top-level list; and
    the fields no listed object has (a typo would otherwise print rows of nothing)."""
    seen: set[str] = set()
    listed = False

    def trim(items):
        nonlocal listed
        if (
            isinstance(items, list)
            and items
            and all(isinstance(x, dict) for x in items)
        ):
            listed = True
            for x in items:
                seen.update(x)
            return [{k: x[k] for k in fields if k in x} for x in items]
        return items

    if isinstance(value, list):
        value = trim(value)
    elif isinstance(value, dict):
        value = {k: trim(v) for k, v in value.items()}
    return value, [f for f in fields if f not in seen] if listed else []


def dump(value) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2)


def multipart(file: Path | None, text: str | None) -> tuple[bytes, str]:
    """The import form: `file`, or `text`."""
    boundary = uuid.uuid4().hex
    if file is not None:
        mime = mimetypes.guess_type(file.name)[0] or "application/octet-stream"
        head = (
            f'--{boundary}\r\nContent-Disposition: form-data; name="file"; '
            f'filename="{file.name}"\r\nContent-Type: {mime}\r\n\r\n'
        )
        payload = head.encode() + _read(file)
    else:
        head = f'--{boundary}\r\nContent-Disposition: form-data; name="text"\r\n\r\n'
        payload = head.encode() + (text or "").encode()
    payload += f"\r\n--{boundary}--\r\n".encode()
    return payload, f"multipart/form-data; boundary={boundary}"


def read_body(raw: str | None) -> str | None:
    """JSON as given, `@file`, or `-` for standard input."""
    if raw is None:
        return None
    if raw == "-":
        return sys.stdin.read()
    if raw.startswith("@"):
        return _read(Path(raw[1:])).decode("utf-8", errors="replace")
    return raw


def _read(path: Path) -> bytes:
    try:
        return path.read_bytes()
    except OSError as e:
        raise Usage(f"can't read {path}: {e.strerror or e}") from e


# --------------------------------------------------------------------------- command


def parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="career-agent api",
        description="Call the career-agent API: starts the server if needed, prints JSON.",
    )
    p.add_argument(
        "method", type=str.upper, choices=["GET", "POST", "PUT", "PATCH", "DELETE"]
    )
    p.add_argument(
        "path", help="e.g. /api/jobs/score?url=... (encode the query yourself)"
    )
    p.add_argument("body", nargs="?", help="JSON body, @file.json, or - for stdin")
    p.add_argument(
        "--wait", action="store_true", help="follow the job it starts until it ends"
    )
    p.add_argument("--timeout", type=float, default=900, help="seconds --wait may take")
    p.add_argument(
        "--out", type=Path, help="write the response body to this file (PDFs)"
    )
    p.add_argument(
        "--fields", help="keep only these comma-separated keys of listed objects"
    )
    p.add_argument(
        "--file", type=Path, help="multipart `file` field (profile import, photos)"
    )
    p.add_argument(
        "--text-file", type=Path, help="multipart `text` field, read from a file"
    )
    p.add_argument(
        "--lang",
        default=os.environ.get("CAREER_AGENT_LANG"),
        help="language of the server's messages and AI prose (it, en, ...); default: Italian",
    )
    p.add_argument(
        "--no-start", action="store_true", help="fail instead of starting the server"
    )
    return p


def run(argv: list[str]) -> int:
    args = parser().parse_args(argv)
    try:
        return _run(args)
    except Usage as e:
        print(e, file=sys.stderr)
        return USAGE
    except RuntimeError as e:  # an HTTP error while following a job
        print(e, file=sys.stderr)
        return HTTP_ERROR
    except TimeoutError:
        print("the server didn't answer in time", file=sys.stderr)
        return TIMED_OUT
    except OSError as e:  # refused, reset: the server went away
        print(f"lost the server at {base_url()}: {e}", file=sys.stderr)
        return NO_SERVER


def _run(args: argparse.Namespace) -> int:
    if not args.path.startswith("/"):
        args.path = "/" + args.path
    http = Http(base_url(), args.lang)
    if args.wait and (args.out or args.fields):
        # They'd apply to the job's final state: not a file to save, nor a listing to trim.
        raise Usage("--wait prints the job's state: use it without --out and --fields")

    raw = read_body(args.body)
    body_json = None
    content_type = None
    data = None
    if args.file or args.text_file:
        if raw is not None or (args.file and args.text_file):
            raise Usage("give one of: a JSON body, --file, --text-file")
        text = (
            _read(args.text_file).decode("utf-8", errors="replace")
            if args.text_file
            else None
        )
        data, content_type = multipart(args.file, text)
    elif raw is not None:
        try:
            body_json = json.loads(raw)
        except json.JSONDecodeError as e:
            raise Usage(f"the body isn't JSON: {e}") from e
        data, content_type = json.dumps(body_json).encode(), "application/json"

    follow = waiter(args.method, args.path, body_json) if args.wait else None
    fields = [f.strip() for f in (args.fields or "").split(",") if f.strip()]

    if problem := ensure_server(http, start=not args.no_start):
        print(problem, file=sys.stderr)
        return NO_SERVER

    status, ctype, payload = http.request(args.method, args.path, data, content_type)
    if status >= 400:
        print(f"HTTP {status}", file=sys.stderr)
        sys.stdout.write(payload.decode(errors="replace") + "\n")
        return HTTP_ERROR
    if args.out:
        try:
            args.out.parent.mkdir(parents=True, exist_ok=True)
            args.out.write_bytes(payload)
        except OSError as e:
            raise Usage(f"can't write {args.out}: {e.strerror or e}") from e
        print(dump({"saved": str(args.out), "bytes": len(payload), "type": ctype}))
        return OK
    if "json" in ctype:
        value = json.loads(payload) if payload else None
    elif ctype.startswith("text/"):
        value = payload.decode(errors="replace")
    else:
        raise Usage(
            f"the answer is a file ({ctype or 'no type'}): save it with --out FILE"
        )

    code = OK
    if follow and isinstance(value, dict):
        code, value = wait(http, *follow, value, args.timeout)
        if code == TIMED_OUT:
            print(f"still running after {args.timeout:.0f}s", file=sys.stderr)
    if fields:
        value, unknown = pick(value, fields)
        if unknown:
            print(f"no listed object has: {', '.join(unknown)}", file=sys.stderr)
    print(dump(value) if not isinstance(value, str) else value)
    return code
