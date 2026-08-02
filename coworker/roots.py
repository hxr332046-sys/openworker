"""Workspace roots — the directories a session is allowed to touch.

A Cowork session is "orphan": it owns a per-conversation **scratch** dir (the primary root,
writable, the default save location) and may gain access to additional folders, each chosen
read-only or read-write. The same `list[RootDir]` object is shared by reference across the
PermissionEngine (scoping), the file toolkit (resolution), and the context injector (so the
agent is told which dirs it has), so Slice C can mutate it in place at runtime and all three
see the change. Index 0 is always the primary.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any, Iterable, Optional

# Stable machine-readable denial for path sandbox misses (files/grep/artifacts). Keep the
# human message identical everywhere so the model learns one recovery strategy.
PATH_OUT_OF_ROOTS = "PATH_OUT_OF_ROOTS"
PATH_OUT_OF_ROOTS_MESSAGE = "path is outside authorized folders"
PATH_OUT_OF_ROOTS_HINT = (
    "Call request_directory with this folder (or its parent) before reading/writing it."
)


def path_out_of_roots_error(*, detail: str | None = None) -> dict[str, str]:
    out = {
        "error": PATH_OUT_OF_ROOTS,
        "message": PATH_OUT_OF_ROOTS_MESSAGE,
        "hint": PATH_OUT_OF_ROOTS_HINT,
        "recovery": "request_directory",
    }
    if detail:
        out["detail"] = detail
    return out


def normalize_path_error(result_or_message: Any) -> Optional[dict[str, str]]:
    """If this looks like a path-sandbox miss (any toolkit wording), return the unified dict."""
    if isinstance(result_or_message, dict):
        err = str(result_or_message.get("error") or "")
        if not err:
            return None
        low = err.lower()
        if err == PATH_OUT_OF_ROOTS or (
            "escape" in low and ("root" in low or "workspace" in low)
        ):
            out = path_out_of_roots_error(
                detail=None
                if err == PATH_OUT_OF_ROOTS
                else err
            )
            # Preserve non-conflicting extras (e.g. error_type from the engine).
            for k, v in result_or_message.items():
                if k not in out:
                    out[k] = v
            return out
        return None
    err = str(result_or_message or "")
    low = err.lower()
    if "path_out_of_roots" in low or (
        "escape" in low and ("root" in low or "workspace" in low)
    ):
        return path_out_of_roots_error(detail=err or None)
    return None


def path_under_roots(target: Path, roots: Iterable[Path]) -> bool:
    """True when `target` resolves under any authorized root."""
    resolved = target.resolve()
    for root in roots:
        try:
            resolved.relative_to(Path(root).resolve())
            return True
        except ValueError:
            continue
    return False


@dataclass
class RootDir:
    path: Path
    writable: bool = False
    label: str = ""  # display name; defaults to the dir's basename

    def __post_init__(self) -> None:
        self.path = Path(self.path).expanduser().resolve()
        if not self.label:
            self.label = self.path.name or str(self.path)

    def to_dict(self) -> dict[str, Any]:
        return {"path": str(self.path), "writable": self.writable, "label": self.label}


def normalize_roots(roots: Iterable[Any] | None) -> list[RootDir]:
    """Coerce a mixed list (RootDir | dict{path,writable,label} | str/Path) into RootDirs.
    Bare str/Path entries are treated as read-only; pass dicts/RootDirs to grant write.
    """
    out: list[RootDir] = []
    for r in roots or []:
        if isinstance(r, RootDir):
            out.append(r)
        elif isinstance(r, dict):
            out.append(
                RootDir(
                    path=r["path"],
                    writable=bool(r.get("writable", False)),
                    label=r.get("label", ""),
                )
            )
        elif isinstance(r, (str, Path)):
            out.append(RootDir(path=r, writable=False))
        else:  # duck-typed object with .path/.writable
            out.append(
                RootDir(
                    path=getattr(r, "path"),
                    writable=bool(getattr(r, "writable", False)),
                )
            )
    return out


def render_context(roots: list[RootDir]) -> str:
    """The `<system-context>` body listing the dirs available this turn. Empty when no roots."""
    if not roots:
        return ""
    lines = ["Available directories (you may use file/shell tools within these):"]
    for i, r in enumerate(roots):
        access = "read-write" if r.writable else "read-only"
        tag = " — primary scratch, the default place to save files" if i == 0 else ""
        lines.append(f"- {r.path} [{access}]{tag}")
    lines.append(
        "Relative paths resolve against the primary directory; pass an absolute path to use "
        "another directory. Writes are only allowed in read-write directories. If the user "
        "cares where a deliverable lands, ask; otherwise save it in the primary scratch."
    )
    return "\n".join(lines)
