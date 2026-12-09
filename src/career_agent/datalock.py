"""One server per data directory: a lock file the running server holds.

A second server on the same `data/` would, at startup, mark the first one's running scores,
CVs, imports and reviews as interrupted, and pace the boards from its own memory. The lock is
advisory (flock), so it goes away with the process, however it ends. Where flock doesn't
exist (Windows), nothing is locked.
"""

import os
import time
from pathlib import Path

try:
    import fcntl
except ImportError:  # pragma: no cover (Windows)
    fcntl = None

NAME = "server.lock"
DATA_ENV = "CAREER_AGENT_DATA"


def data_root() -> Path:
    """The data directory: `$CAREER_AGENT_DATA`, else `data` where the server runs (the
    repository root). Another one holds a copy, to try a migration on."""
    return Path(os.environ.get(DATA_ENV) or "data")


def acquire(data_dir: Path, patience: float = 1.0) -> int | None:
    """The lock's file descriptor, to keep open for the server's life; None when another
    server holds it. Patient for a moment: `held` takes the lock briefly to look."""
    data_dir.mkdir(parents=True, exist_ok=True)
    fd = os.open(data_dir / NAME, os.O_RDWR | os.O_CREAT, 0o644)
    if fcntl is None:
        return fd
    deadline = time.monotonic() + patience
    while True:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return fd
        except OSError:
            if time.monotonic() >= deadline:
                os.close(fd)
                return None
            time.sleep(0.05)


def held(data_dir: Path) -> bool:
    """Whether a server is running on this data directory."""
    if fcntl is None or not (data_dir / NAME).exists():
        return False
    fd = acquire(data_dir, patience=0)
    if fd is None:
        return True
    os.close(fd)  # closing releases it
    return False
