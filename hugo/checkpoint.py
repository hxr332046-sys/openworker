"""Session timeline checkpoints — conversation tip + workspace tree restore (P1/P2).

P1 (Cowork scratch): full-tree snapshot via a hidden Git repo whose work-tree is the
session scratch directory. Rewind restores the tree and the caller truncates messages.

P2 (Code / extra writable roots): same Git engine, but only paths recorded in the
mutation journal (Agent writes) are tracked — never a blind wipe of a user project.

Layout under `{data_dir}/checkpoints/{session_id}/`:
  tips.jsonl   — one tip per line
  repo/        — bare-ish git dir (GIT_DIR)
  journal.json — P2: paths touched since last tip (and cumulative track set)
"""

from __future__ import annotations

import json
import logging
import shutil
import subprocess
import time
import uuid
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Optional

_log = logging.getLogger(__name__)

DEFAULT_TIP_LIMIT = 40
_GIT_TIMEOUT = 120


class CheckpointError(Exception):
    """User-visible checkpoint failure (missing git, bad path, restore failed)."""


@dataclass
class Tip:
    id: str
    ts: float
    message_index: int
    git_commit: str
    label: str = ""
    mode: str = "tree"  # "tree" | "journal"

    def as_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "ts": self.ts,
            "message_index": self.message_index,
            "git_commit": self.git_commit,
            "label": self.label,
            "mode": self.mode,
        }

    @classmethod
    def from_dict(cls, raw: dict[str, Any]) -> "Tip":
        return cls(
            id=str(raw["id"]),
            ts=float(raw.get("ts") or 0),
            message_index=int(raw["message_index"]),
            git_commit=str(raw.get("git_commit") or ""),
            label=str(raw.get("label") or ""),
            mode=str(raw.get("mode") or "tree"),
        )


def git_available() -> bool:
    try:
        r = subprocess.run(
            ["git", "--version"],
            capture_output=True,
            text=True,
            timeout=10,
        )
        return r.returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def is_scratch_workspace(workspace: str | Path, scratch_base: str | Path) -> bool:
    """True when workspace is a per-session dir inside scratch_base (not the base itself)."""
    try:
        ws = Path(workspace).expanduser().resolve()
        base = Path(scratch_base).expanduser().resolve()
        return ws.is_relative_to(base) and ws != base and ws.is_dir()
    except (OSError, ValueError):
        return False


class CheckpointStore:
    def __init__(self, data_dir: str | Path, *, tip_limit: int = DEFAULT_TIP_LIMIT) -> None:
        self.root = Path(data_dir).expanduser().resolve() / "checkpoints"
        self.root.mkdir(parents=True, exist_ok=True)
        self.tip_limit = max(5, int(tip_limit))

    def session_dir(self, session_id: str) -> Path:
        d = self.root / session_id
        d.mkdir(parents=True, exist_ok=True)
        return d

    def _git_dir(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "repo"

    def _tips_path(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "tips.jsonl"

    def _journal_path(self, session_id: str) -> Path:
        return self.session_dir(session_id) / "journal.json"

    def delete_session(self, session_id: str) -> None:
        d = self.root / session_id
        if not d.is_dir():
            return
        # Windows often keeps git pack files locked briefly; chmod + retry.
        def _onerror(func, path, _exc_info):
            try:
                Path(path).chmod(0o700)
                func(path)
            except OSError:
                pass

        for _ in range(5):
            if not d.exists():
                return
            shutil.rmtree(d, onerror=_onerror)
            if not d.exists():
                return
            time.sleep(0.05)
        shutil.rmtree(d, ignore_errors=True)

    # -- journal (P2) -----------------------------------------------------------
    def _load_journal(self, session_id: str) -> dict[str, Any]:
        path = self._journal_path(session_id)
        if not path.is_file():
            return {"paths": []}
        try:
            raw = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {"paths": []}
        paths = raw.get("paths") if isinstance(raw, dict) else None
        return {"paths": [str(p) for p in paths] if isinstance(paths, list) else []}

    def _save_journal(self, session_id: str, journal: dict[str, Any]) -> None:
        path = self._journal_path(session_id)
        path.write_text(json.dumps(journal, ensure_ascii=False, indent=0) + "\n", encoding="utf-8")

    def note_mutation(self, session_id: str, path: str | Path, *, root: str | Path) -> None:
        """Record a relative path under `root` that the agent mutated (P2)."""
        try:
            abs_path = Path(path).expanduser().resolve()
            root_p = Path(root).expanduser().resolve()
            rel = abs_path.relative_to(root_p).as_posix()
        except (OSError, ValueError):
            return
        if not rel or rel.startswith(".."):
            return
        journal = self._load_journal(session_id)
        paths = list(journal.get("paths") or [])
        if rel not in paths:
            paths.append(rel)
            journal["paths"] = paths
            self._save_journal(session_id, journal)

    # -- tips -------------------------------------------------------------------
    def list_tips(self, session_id: str) -> list[Tip]:
        path = self._tips_path(session_id)
        if not path.is_file():
            return []
        tips: list[Tip] = []
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            try:
                tips.append(Tip.from_dict(json.loads(line)))
            except (json.JSONDecodeError, KeyError, TypeError, ValueError):
                continue
        return tips

    def _write_tips(self, session_id: str, tips: list[Tip]) -> None:
        path = self._tips_path(session_id)
        with open(path, "w", encoding="utf-8") as f:
            for tip in tips:
                f.write(json.dumps(tip.as_dict(), ensure_ascii=False) + "\n")

    def tip_for_message_index(self, session_id: str, message_index: int) -> Optional[Tip]:
        """Exact tip at this message_index, or None."""
        for tip in self.list_tips(session_id):
            if tip.message_index == message_index:
                return tip
        return None

    # -- git helpers ------------------------------------------------------------
    def _run_git(
        self,
        session_id: str,
        work_tree: Path,
        args: list[str],
        *,
        check: bool = True,
    ) -> subprocess.CompletedProcess[str]:
        git_dir = self._git_dir(session_id)
        cmd = [
            "git",
            "--git-dir",
            str(git_dir),
            "--work-tree",
            str(work_tree),
            *args,
        ]
        try:
            proc = subprocess.run(
                cmd,
                capture_output=True,
                text=True,
                timeout=_GIT_TIMEOUT,
                encoding="utf-8",
                errors="replace",
            )
        except FileNotFoundError as exc:
            raise CheckpointError("git is not installed or not on PATH") from exc
        except subprocess.TimeoutExpired as exc:
            raise CheckpointError("git timed out while snapshotting the workspace") from exc
        if check and proc.returncode != 0:
            err = (proc.stderr or proc.stdout or "git failed").strip()[:500]
            raise CheckpointError(err)
        return proc

    def _ensure_repo(self, session_id: str, work_tree: Path) -> None:
        git_dir = self._git_dir(session_id)
        if (git_dir / "HEAD").is_file():
            return
        git_dir.mkdir(parents=True, exist_ok=True)
        work_tree.mkdir(parents=True, exist_ok=True)
        try:
            subprocess.run(
                ["git", "init", "--bare", "--quiet", str(git_dir)],
                capture_output=True,
                text=True,
                timeout=30,
                check=True,
            )
        except FileNotFoundError as exc:
            raise CheckpointError("git is not installed or not on PATH") from exc
        except (subprocess.CalledProcessError, subprocess.TimeoutExpired) as exc:
            raise CheckpointError(f"git init failed: {exc}") from exc
        self._run_git(session_id, work_tree, ["config", "user.email", "hugo-checkpoint@local"])
        self._run_git(session_id, work_tree, ["config", "user.name", "Hugo Checkpoint"])
        self._run_git(session_id, work_tree, ["config", "core.longpaths", "true"])
        # Bare repos default to denying `git commit` from a work-tree unless we allow it.
        self._run_git(session_id, work_tree, ["config", "core.bare", "false"])

    def create_tip(
        self,
        session_id: str,
        *,
        work_tree: str | Path,
        message_index: int,
        mode: str = "tree",
        label: str = "",
    ) -> Tip:
        if not git_available():
            raise CheckpointError("git is not installed or not on PATH")
        wt = Path(work_tree).expanduser().resolve()
        if not wt.is_dir():
            raise CheckpointError(f"work tree is not a directory: {wt}")
        if mode not in ("tree", "journal"):
            raise CheckpointError(f"unknown checkpoint mode: {mode}")

        self._ensure_repo(session_id, wt)

        if mode == "tree":
            self._run_git(session_id, wt, ["add", "-A"])
        else:
            journal = self._load_journal(session_id)
            paths = list(journal.get("paths") or [])
            if paths:
                # Only stage journaled paths (and keep previously tracked files).
                self._run_git(session_id, wt, ["add", "-A", "--", *paths], check=False)
                # Also re-add already-tracked files so deletions are recorded.
                self._run_git(session_id, wt, ["add", "-u"], check=False)
            else:
                # Empty tip — allow-empty commit so rewind anchors still exist.
                pass

        # Detect dirty state; allow empty commits so every turn has a tip.
        status = self._run_git(session_id, wt, ["status", "--porcelain"], check=False)
        allow_empty = not (status.stdout or "").strip()
        commit_args = ["commit", "--quiet", "-m", f"tip msg={message_index}"]
        if allow_empty:
            commit_args.insert(1, "--allow-empty")
        self._run_git(session_id, wt, commit_args)
        head = self._run_git(session_id, wt, ["rev-parse", "HEAD"])
        commit = (head.stdout or "").strip()
        if not commit:
            raise CheckpointError("git commit produced no HEAD")

        tip = Tip(
            id=uuid.uuid4().hex[:12],
            ts=time.time(),
            message_index=message_index,
            git_commit=commit,
            label=label,
            mode=mode,
        )
        tips = self.list_tips(session_id)
        # Replace any prior tip at the same message_index (retry / reconnect).
        tips = [t for t in tips if t.message_index != message_index]
        tips.append(tip)
        tips.sort(key=lambda t: t.message_index)
        self._write_tips(session_id, tips)
        self.gc(session_id, work_tree=wt)
        return tip

    def restore_tip(
        self,
        session_id: str,
        *,
        work_tree: str | Path,
        message_index: int,
    ) -> Tip:
        if not git_available():
            raise CheckpointError("git is not installed or not on PATH")
        tip = self.tip_for_message_index(session_id, message_index)
        if tip is None or not tip.git_commit:
            raise CheckpointError(
                f"no workspace checkpoint for message_index={message_index} "
                "(snapshot missing — cannot rewind files)"
            )
        wt = Path(work_tree).expanduser().resolve()
        if not wt.is_dir():
            raise CheckpointError(f"work tree is not a directory: {wt}")
        self._ensure_repo(session_id, wt)
        # Force tree to tip commit, then drop untracked files created after the tip.
        self._run_git(session_id, wt, ["checkout", "-f", tip.git_commit])
        self._run_git(session_id, wt, ["clean", "-fd"])
        # Drop tips after this message_index (timeline truncated).
        tips = [t for t in self.list_tips(session_id) if t.message_index <= message_index]
        self._write_tips(session_id, tips)
        return tip

    def gc(self, session_id: str, *, work_tree: Optional[Path] = None) -> None:
        tips = self.list_tips(session_id)
        if len(tips) <= self.tip_limit:
            return
        drop = tips[: len(tips) - self.tip_limit]
        keep = tips[len(tips) - self.tip_limit :]
        self._write_tips(session_id, keep)
        if work_tree is not None and (self._git_dir(session_id) / "HEAD").is_file():
            try:
                self._run_git(session_id, work_tree, ["gc", "--auto", "--quiet"], check=False)
            except CheckpointError:
                _log.debug("git gc skipped", exc_info=True)
        _log.info(
            "checkpoint gc session=%s dropped=%d kept=%d",
            session_id,
            len(drop),
            len(keep),
        )
