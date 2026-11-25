import os
import sys


def serve() -> None:
    import uvicorn

    # HOST=0.0.0.0 to expose the UI on the local network (no auth: trusted networks only).
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8000"))
    uvicorn.run("career_agent.app:app", host=host, port=port)


def main() -> None:
    """`career-agent` (or `career-agent serve`): the app. `career-agent api ...`: its API from
    a terminal (see cli.py)."""
    args = sys.argv[1:]
    if args[:1] == ["api"]:
        from .cli import run

        sys.exit(run(args[1:]))
    if args and args != ["serve"]:
        sys.exit(
            "usage: career-agent [serve] | career-agent api METHOD PATH [BODY] [options]"
        )
    serve()
