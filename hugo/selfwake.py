"""Self-wake — tools that let a long-running agent suspend and be re-invoked on a trigger.

Converts an always-on agent into suspend/resume (event-driven, ~zero idle cost): the session
sleeps and the runtime re-invokes it when a wake is due. Two triggers here: a **timer**
(`sleep_for` / `sleep_until`) and **on-completion** (`wake_on` a backgrounded job). This module
owns the wake records + the due/complete logic; the scheduler tick consumes ``due()`` /
``complete_job()`` and resumes the session (shares the automation scheduler — see
``PERMISSIONS-AND-INBOX.md``).
"""

from __future__ import annotations

import json
import threading
import uuid
from dataclasses import asdict, dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

KIND_TIMER = "timer"
KIND_COMPLETION = "completion"
KIND_EVENT = "event"  # wake when a named connector/webhook event fires (Phase 3)

STATE_PENDING = "pending"
STATE_DUE = "due"
STATE_FIRED = "fired"

# Blind multi-minute sleep_for was flooding sessions with stacked timer wakes (c0d81:
# 17× sleep + 17 wake user-messages). Cap duration; prefer wake_on(job_id) for long waits.
MAX_SLEEP_FOR_SECONDS = 60


def _now() -> datetime:
    return datetime.now(timezone.utc)


@dataclass
class Wake:
    id: str
    session_id: str
    kind: str
    state: str = STATE_PENDING
    fire_at: Optional[str] = None  # ISO, for timer wakes
    job_id: Optional[str] = None  # for completion wakes
    event_key: Optional[str] = None  # for on-event wakes
    note: str = ""
    created_at: str = field(default_factory=lambda: _now().isoformat())


class WakeStore:
    def __init__(self, path: Optional[str | Path] = None) -> None:
        self.path = Path(path) if path else None
        self._lock = threading.Lock()
        self._wakes: dict[str, Wake] = {}
        if self.path and self.path.is_file():
            for raw in json.loads(self.path.read_text(encoding="utf-8")).get(
                "wakes", []
            ):
                w = Wake(**raw)
                self._wakes[w.id] = w

    def _save(self) -> None:
        if not self.path:
            return
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self.path.write_text(
            json.dumps({"wakes": [asdict(w) for w in self._wakes.values()]}, indent=2),
            encoding="utf-8",
        )

    def cancel_pending_timers(self, session_id: str) -> int:
        """Mark pending/due timer wakes for ``session_id`` as fired. Returns how many cleared."""
        n = 0
        with self._lock:
            for w in self._wakes.values():
                if (
                    w.session_id == session_id
                    and w.kind == KIND_TIMER
                    and w.state in (STATE_PENDING, STATE_DUE)
                ):
                    w.state = STATE_FIRED
                    n += 1
            if n:
                self._save()
        return n

    def add_timer(self, session_id: str, fire_at: datetime, *, note: str = "") -> Wake:
        w = Wake(
            uuid.uuid4().hex,
            session_id,
            KIND_TIMER,
            fire_at=fire_at.isoformat(),
            note=note,
        )
        with self._lock:
            self._wakes[w.id] = w
            self._save()
        return w

    def add_completion(self, session_id: str, job_id: str, *, note: str = "") -> Wake:
        w = Wake(
            uuid.uuid4().hex, session_id, KIND_COMPLETION, job_id=job_id, note=note
        )
        with self._lock:
            self._wakes[w.id] = w
            self._save()
        return w

    def add_event(self, session_id: str, event_key: str, *, note: str = "") -> Wake:
        w = Wake(
            uuid.uuid4().hex, session_id, KIND_EVENT, event_key=event_key, note=note
        )
        with self._lock:
            self._wakes[w.id] = w
            self._save()
        return w

    def due(self, now: Optional[datetime] = None) -> list[Wake]:
        """Timer wakes whose fire time has passed, plus completion/event wakes marked due."""
        now = now or _now()
        out = []
        for w in self._wakes.values():
            if w.state != STATE_PENDING and w.state != STATE_DUE:
                continue
            if (
                w.kind == KIND_TIMER
                and w.fire_at
                and datetime.fromisoformat(w.fire_at) <= now
            ):
                out.append(w)
            elif w.kind in (KIND_COMPLETION, KIND_EVENT) and w.state == STATE_DUE:
                out.append(w)
        return out

    def complete_job(self, job_id: str) -> list[Wake]:
        """Mark completion wakes for ``job_id`` as due (the job exited). Returns them."""
        return self._mark_due(
            lambda w: w.kind == KIND_COMPLETION and w.job_id == job_id
        )

    def fire_event(self, event_key: str) -> list[Wake]:
        """Mark on-event wakes for ``event_key`` as due (a connector/webhook fired). Returns them."""
        return self._mark_due(
            lambda w: w.kind == KIND_EVENT and w.event_key == event_key
        )

    def _mark_due(self, pred) -> list[Wake]:
        fired = []
        with self._lock:
            for w in self._wakes.values():
                if w.state == STATE_PENDING and pred(w):
                    w.state = STATE_DUE
                    fired.append(w)
            if fired:
                self._save()
        return fired

    def mark_fired(self, wake_id: str) -> None:
        with self._lock:
            w = self._wakes.get(wake_id)
            if w is not None:
                w.state = STATE_FIRED
                self._save()

    def pending(self, session_id: Optional[str] = None) -> list[Wake]:
        return [
            w
            for w in self._wakes.values()
            if w.state != STATE_FIRED
            and (session_id is None or w.session_id == session_id)
        ]


def selfwake_tools(store: WakeStore, session_id: str) -> list:
    """Tools an agent calls to schedule its own resumption."""

    def sleep_for(seconds: int, note: str = "") -> dict:
        """Suspend and wake this session after `seconds` (clamped to 60).

        Prefer `wake_on(job_id)` when waiting on a background shell task (`bg-*`).
        Each call cancels any previous pending timer for this session so timers do not stack.
        """
        requested = max(1, int(seconds or 1))
        sec = min(requested, MAX_SLEEP_FOR_SECONDS)
        cancelled = store.cancel_pending_timers(session_id)
        w = store.add_timer(session_id, _now() + timedelta(seconds=sec), note=note)
        out: dict = {
            "ok": True,
            "wake_id": w.id,
            "fire_at": w.fire_at,
            "seconds": sec,
        }
        if cancelled:
            out["cancelled_prior_timers"] = cancelled
        if requested > MAX_SLEEP_FOR_SECONDS:
            out["clamped_from"] = requested
            out["hint"] = (
                "sleep_for max is 60s. For longer waits on a background job, use "
                "wake_on(job_id) (from run_shell run_in_background) instead of stacking sleeps."
            )
        return out

    def sleep_until(when_iso: str, note: str = "") -> dict:
        """Suspend and wake this session at an ISO-8601 timestamp.

        Cancels previous pending timers for this session. Prefer wake_on(job_id) for job waits.
        """
        when = datetime.fromisoformat(when_iso)
        if when.tzinfo is None:
            when = when.replace(tzinfo=timezone.utc)
        # Cap far-future sleep_until the same way as sleep_for (relative).
        now = _now()
        if when > now + timedelta(seconds=MAX_SLEEP_FOR_SECONDS):
            when = now + timedelta(seconds=MAX_SLEEP_FOR_SECONDS)
        cancelled = store.cancel_pending_timers(session_id)
        w = store.add_timer(session_id, when, note=note)
        out: dict = {"ok": True, "wake_id": w.id, "fire_at": w.fire_at}
        if cancelled:
            out["cancelled_prior_timers"] = cancelled
        return out

    def wake_on(job_id: str, note: str = "") -> dict:
        """Suspend and wake this session when a backgrounded job (`job_id`) completes.

        Preferred over sleep_for when waiting on `run_shell(..., run_in_background=True)`.
        """
        w = store.add_completion(session_id, job_id, note=note)
        return {"ok": True, "wake_id": w.id, "job_id": job_id}

    def wake_on_event(event_key: str, note: str = "") -> dict:
        """Suspend and wake this session when a named event (`event_key`) fires — e.g. a
        connector/webhook signal an Ops agent watches for."""
        w = store.add_event(session_id, event_key, note=note)
        return {"ok": True, "wake_id": w.id, "event_key": event_key}

    return [sleep_for, sleep_until, wake_on, wake_on_event]
