"""`career-agent api`: the JSON API from a terminal, for an AI agent working in the repo or by hand.

    career-agent api GET /api/applications
    career-agent api POST /api/jobs/score '{"url": "https://..."}' --wait
    career-agent api POST /api/jobs/cv/pdf @body.json --out cv.pdf
    career-agent api POST /api/profile/import --file cv.pdf --wait

It starts the server when nothing answers (in the background, logging to data/server.log), so
it must run from the directory the server keeps its data in: the repository root. `--wait`
follows a background job (search, import, review, score, CV) until it ends and prints its
final state. Only the standard library: it works wherever the app is installed.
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

# Exit codes an agent can branch on.
OK, HTTP_ERROR, USAGE, JOB_FAILED, TIMED_OUT, NO_SERVER = 0, 1, 2, 3, 4, 5

POLL_SECONDS = 2.0
START_SECONDS = 30.0  # how long a server we started gets to answer


def base_url() -> str:
    host = os.environ.get("HOST", "127.0.0.1")
    if host in ("0.0.0.0", "::"):  # listening everywhere: ask it locally
        host = "127.0.0.1"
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
        except OSError:
            return False
        return status == 200


def ensure_server(http: Http, start: bool) -> bool:
    """True once the server answers, starting it in the background if allowed."""
    if http.alive():
        return True
    if not start:
        return False
    log_path = Path("data/server.log")
    log_path.parent.mkdir(parents=True, exist_ok=True)
    with log_path.open("ab") as log:
        subprocess.Popen(
            [sys.executable, "-c", "import career_agent; career_agent.serve()"],
            stdout=log,
            stderr=subprocess.STDOUT,
            stdin=subprocess.DEVNULL,
            start_new_session=True,  # outlives this command
        )
    print(f"started the server at {http.base} (log: {log_path})", file=sys.stderr)
    deadline = time.monotonic() + START_SECONDS
    while time.monotonic() < deadline:
        if http.alive():
            return True
        time.sleep(0.5)
    return False


# --------------------------------------------------------------------------- waiting


def _url_of(body: dict | None) -> str:
    url = (body or {}).get("url")
    if not url:
        raise ValueError("--wait needs the posting's `url` in the body")
    return urllib.parse.quote(url, safe="")


def _run_status(state: dict) -> str:
    """A search run, from /api/status: running, then done (a step's error isn't the run's)."""
    return "running" if state.get("running") else "ready"


def _job_status(key: str):
    """A row's status (running | ready | failed | cancelled ...) under `key` of the state."""

    def status(state: dict) -> str:
        row = state.get(key)
        return row["status"] if row else "missing"

    return status


def waiter(method: str, path: str, body: dict | None):
    """(path to poll, how to read its status) for a request that starts a background job, or
    None when the request finishes by itself."""
    route = urllib.parse.urlsplit(path).path.rstrip("/")
    if method != "POST":
        return None
    if route == "/api/search" or (
        route.startswith("/api/saved/") and route.endswith("/run")
    ):
        return "/api/status", _run_status
    if route == "/api/jobs/score":
        return f"/api/jobs/score?url={_url_of(body)}", _job_status("score")
    if route == "/api/jobs/cv":
        return f"/api/jobs/cv?url={_url_of(body)}", _job_status("cv")
    if route in ("/api/profile/import", "/api/profile/draft/retry"):
        return "/api/profile", _job_status("draft")
    if route == "/api/profile/review":
        return "/api/profile/review", _job_status("review")
    return None


def wait(http: Http, poll_path: str, status_of, timeout: float) -> tuple[int, dict]:
    deadline = time.monotonic() + timeout
    while True:
        state = http.json("GET", poll_path)
        status = status_of(state)
        if status != "running":
            # A draft waiting for review is the import's success.
            return (OK if status == "ready" else JOB_FAILED), state
        if time.monotonic() > deadline:
            return TIMED_OUT, state
        time.sleep(POLL_SECONDS)


# --------------------------------------------------------------------------- output


def pick(value, fields: list[str]):
    """Only `fields` of every object in the top-level list, or in each top-level list."""

    def trim(items):
        if isinstance(items, list) and all(isinstance(x, dict) for x in items):
            return [{k: x[k] for k in fields if k in x} for x in items]
        return items

    if isinstance(value, list):
        return trim(value)
    if isinstance(value, dict):
        return {k: trim(v) for k, v in value.items()}
    return value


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
        payload = head.encode() + file.read_bytes()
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
        return Path(raw[1:]).read_text(encoding="utf-8")
    return raw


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
    if not args.path.startswith("/"):
        args.path = "/" + args.path
    http = Http(base_url(), args.lang)

    raw = read_body(args.body)
    body_json = None
    content_type = None
    data = None
    if args.file or args.text_file:
        if raw is not None or (args.file and args.text_file):
            print("give one of: a JSON body, --file, --text-file", file=sys.stderr)
            return USAGE
        text = args.text_file.read_text(encoding="utf-8") if args.text_file else None
        data, content_type = multipart(args.file, text)
    elif raw is not None:
        try:
            body_json = json.loads(raw)
        except json.JSONDecodeError as e:
            print(f"the body isn't JSON: {e}", file=sys.stderr)
            return USAGE
        data, content_type = json.dumps(body_json).encode(), "application/json"

    try:
        follow = waiter(args.method, args.path, body_json) if args.wait else None
    except ValueError as e:
        print(e, file=sys.stderr)
        return USAGE

    if not ensure_server(http, start=not args.no_start):
        print(f"no career-agent server at {http.base}", file=sys.stderr)
        return NO_SERVER

    status, ctype, payload = http.request(args.method, args.path, data, content_type)
    if status >= 400:
        print(f"HTTP {status}", file=sys.stderr)
        sys.stdout.write(payload.decode(errors="replace") + "\n")
        return HTTP_ERROR
    if args.out:
        args.out.write_bytes(payload)
        print(dump({"saved": str(args.out), "bytes": len(payload), "type": ctype}))
        return OK

    value = json.loads(payload) if "json" in ctype and payload else payload.decode()
    code = OK
    if follow:
        code, value = wait(http, *follow, args.timeout)
        if code == TIMED_OUT:
            print(f"still running after {args.timeout:.0f}s", file=sys.stderr)
    if args.fields:
        value = pick(value, [f.strip() for f in args.fields.split(",") if f.strip()])
    print(dump(value) if not isinstance(value, str) else value)
    return code
