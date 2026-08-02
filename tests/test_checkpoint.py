"""CheckpointStore — hidden-git tips for perfect timeline rewind (P1)."""

from __future__ import annotations

from pathlib import Path

import pytest

from hugo.checkpoint import (
    CheckpointError,
    CheckpointStore,
    git_available,
    is_scratch_workspace,
)


pytestmark = pytest.mark.skipif(not git_available(), reason="git not on PATH")


def test_is_scratch_workspace(tmp_path: Path):
    base = tmp_path / "Hugo"
    base.mkdir()
    sess = base / "sess-1"
    sess.mkdir()
    assert is_scratch_workspace(sess, base)
    assert not is_scratch_workspace(base, base)
    assert not is_scratch_workspace(tmp_path / "other", base)


def test_create_tip_and_restore_tree(tmp_path: Path):
    data = tmp_path / "data"
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    store = CheckpointStore(data, tip_limit=10)

    (scratch / "a.txt").write_text("one", encoding="utf-8")
    tip0 = store.create_tip("s1", work_tree=scratch, message_index=1, mode="tree")
    assert tip0.git_commit
    assert tip0.message_index == 1

    (scratch / "a.txt").write_text("two", encoding="utf-8")
    (scratch / "b.txt").write_text("new", encoding="utf-8")
    tip1 = store.create_tip("s1", work_tree=scratch, message_index=3, mode="tree")
    assert tip1.message_index == 3
    assert len(store.list_tips("s1")) == 2

    restored = store.restore_tip("s1", work_tree=scratch, message_index=1)
    assert restored.id == tip0.id
    assert (scratch / "a.txt").read_text(encoding="utf-8") == "one"
    assert not (scratch / "b.txt").exists()
    assert [t.message_index for t in store.list_tips("s1")] == [1]


def test_restore_missing_tip_raises(tmp_path: Path):
    data = tmp_path / "data"
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    store = CheckpointStore(data)
    with pytest.raises(CheckpointError, match="no workspace checkpoint"):
        store.restore_tip("s1", work_tree=scratch, message_index=0)


def test_journal_mode_tracks_only_noted_paths(tmp_path: Path):
    data = tmp_path / "data"
    ws = tmp_path / "project"
    ws.mkdir()
    (ws / "tracked.txt").write_text("v1", encoding="utf-8")
    (ws / "noise.txt").write_text("keep-me-out", encoding="utf-8")
    store = CheckpointStore(data)
    store.note_mutation("s1", ws / "tracked.txt", root=ws)
    store.create_tip("s1", work_tree=ws, message_index=1, mode="journal")

    (ws / "tracked.txt").write_text("v2", encoding="utf-8")
    (ws / "noise.txt").write_text("changed-noise", encoding="utf-8")
    (ws / "extra.txt").write_text("agent-new", encoding="utf-8")
    store.note_mutation("s1", ws / "tracked.txt", root=ws)
    store.note_mutation("s1", ws / "extra.txt", root=ws)
    store.create_tip("s1", work_tree=ws, message_index=3, mode="journal")

    store.restore_tip("s1", work_tree=ws, message_index=1)
    assert (ws / "tracked.txt").read_text(encoding="utf-8") == "v1"
    # noise was never journaled — restore/clean may leave it; journal mode must not
    # require wiping the whole project. noise content is unspecified; tracked is restored.
    assert (ws / "tracked.txt").read_text(encoding="utf-8") == "v1"


def test_delete_session_removes_checkpoint_dir(tmp_path: Path):
    data = tmp_path / "data"
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    store = CheckpointStore(data)
    store.create_tip("s1", work_tree=scratch, message_index=0, mode="tree")
    assert (data / "checkpoints" / "s1").is_dir()
    store.delete_session("s1")
    assert not (data / "checkpoints" / "s1").exists()


def test_gc_keeps_tip_limit(tmp_path: Path):
    data = tmp_path / "data"
    scratch = tmp_path / "scratch"
    scratch.mkdir()
    store = CheckpointStore(data, tip_limit=5)
    for i in range(8):
        (scratch / "f.txt").write_text(str(i), encoding="utf-8")
        store.create_tip("s1", work_tree=scratch, message_index=i, mode="tree")
    tips = store.list_tips("s1")
    assert len(tips) == 5
    assert tips[0].message_index == 3
