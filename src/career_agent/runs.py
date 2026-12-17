"""Background AI runs: a CV import, a profile review, a fit score, a tailored CV, a chat answer.

An AI CLI takes a minute or two, so a run goes to a thread and the request returns at once.
Each kind shares one lifecycle: a row is recorded as running, the AI CLI runs in a thread, its
answer is checked and stored as ready, or the run is failed with a message for the user.
Runs are keyed (by posting; one key for the kinds that run one at a time): one at a time per
key, at most `cap` at once. Cancelling marks the row and kills the run's process as soon as it
exists, even if it starts after the cancel; the guarded writes throw the result away.
"""

import contextvars
import json
import subprocess
import threading
from collections.abc import Callable
from dataclasses import dataclass

from pydantic import ValidationError

from . import ai
from .i18n import t


@dataclass
class _Run:
    key: str
    proc: subprocess.Popen | None = None
    cancelled: bool = False


class Runs:
    """`update(run_id, when_status=..., **fields)` writes the run's row (db.update_score,
    db.update_cv...). A cancelled run is written as `cancelled_status`. With a `cap`, it
    counts against it until its process has exited, so cancelling and restarting can't pile
    up processes; without one (the kinds that run one at a time), a new run may start as soon
    as the last is cancelled."""

    def __init__(
        self,
        update: Callable[..., bool],
        cap: int | None = None,
        cancelled_status: str = "cancelled",
    ) -> None:
        self._update = update
        self._cap = cap
        self._cancelled_status = cancelled_status
        self._lock = threading.Lock()
        self._runs: dict[
            int, _Run
        ] = {}  # run id -> run; cancelled ones until they exit

    def running(self, key: str = "") -> bool:
        with self._lock:
            return any(r.key == key and not r.cancelled for r in self._runs.values())

    def idle(self) -> bool:
        """No run at all, not even a cancelled one still exiting (tests wait for this)."""
        with self._lock:
            return not self._runs

    def launch(
        self,
        create: Callable[[], int],
        busy: str,
        provider: ai.Provider,
        call: Callable[[Callable], dict],
        check: Callable[[dict], dict],
        key: str = "",
        busy_many: str | None = None,
    ) -> int:
        """Record a run with `create` and start it: `call(on_start)` asks the AI and returns
        its answer, `check(answer)` returns the columns to store as ready (raising
        TypeError/ValueError/KeyError/AttributeError/ValidationError on a wrong shape).
        RuntimeError(busy) when one runs for `key`, RuntimeError(busy_many) when `cap` do.
        One lock for the cap and the claim: two requests can't both take the last place."""
        with self._lock:
            if any(r.key == key and not r.cancelled for r in self._runs.values()):
                raise RuntimeError(busy)
            if self._cap is not None and len(self._runs) >= self._cap:
                raise RuntimeError(busy_many or busy)
            run_id = create()
            self._runs[run_id] = _Run(key)
        # The thread keeps the request's context (its language).
        ctx = contextvars.copy_context()
        threading.Thread(
            target=ctx.run, args=(self._run, run_id, provider, call, check), daemon=True
        ).start()
        return run_id

    def cancel(self, key: str = "") -> None:
        self._cancel(lambda r: r.key == key)

    def cancel_all(self) -> None:
        self._cancel(lambda r: True)

    def _cancel(self, which: Callable[[_Run], bool]) -> None:
        with self._lock:
            runs = [
                (i, r) for i, r in self._runs.items() if which(r) and not r.cancelled
            ]
            for _, r in runs:
                r.cancelled = True
        for run_id, r in runs:
            self._update(run_id, when_status="running", status=self._cancelled_status)
            if r.proc and r.proc.poll() is None:
                r.proc.terminate()

    def _started(self, run_id: int) -> Callable[[subprocess.Popen], None]:
        """The `on_start` callback for ai.run: keeps the process, or kills it if cancelled."""

        def register(proc: subprocess.Popen) -> None:
            with self._lock:
                run = self._runs.get(run_id)
                if run:
                    run.proc = proc
                kill = run is None or run.cancelled
            if kill:  # cancelled before the process existed
                proc.terminate()

        return register

    def _run(self, run_id: int, provider, call, check) -> None:
        def fail(**fields) -> None:
            self._update(run_id, when_status="running", status="failed", **fields)

        try:
            with self._lock:
                if self._runs[run_id].cancelled:
                    return
            try:
                raw = call(self._started(run_id))
            except ai.AiError as e:
                fail(error=str(e))
                return
            raw_json = json.dumps(raw, ensure_ascii=False)
            try:
                fields = check(raw)
            except (ValidationError, TypeError, ValueError, KeyError, AttributeError):
                fail(error=t("ai_invalid", name=provider.name), raw=raw_json)
                return
            self._update(
                run_id, when_status="running", status="ready", raw=raw_json, **fields
            )
        except Exception as e:  # never leave a run "running" forever
            fail(error=t("ai_failed", name=provider.name, why=type(e).__name__))
            raise
        finally:
            with self._lock:
                self._runs.pop(run_id, None)
