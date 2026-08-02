"""Perfect timeline rewind — REST + scratch checkpoint restore."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from hugo.checkpoint import git_available
from hugo.providers import AssistantTurn, ModelCapabilities, ProviderClient
from hugo.server import SessionManager, create_app


pytestmark = pytest.mark.skipif(not git_available(), reason="git not on PATH")


class ScriptedProvider(ProviderClient):
    def __init__(self, turns):
        self._turns = list(turns)

    def complete(self, *, model, messages, tools=None, **settings):
        return self._turns.pop(0)

    def capabilities(self, model):
        return ModelCapabilities()


def _text(text):
    return AssistantTurn(text=text, finish_reason="stop")


def test_rewind_restores_scratch_and_truncates_messages(tmp_path: Path):
    # No default workspace → cowork provisions a per-session scratch under scratch_base.
    manager = SessionManager(data_dir=tmp_path / "data", provider=ScriptedProvider([]))
    client = TestClient(create_app(manager))

    sid = "sess-rewind-1"
    engine = manager.get_engine(sid, agent="cowork")
    assert engine is not None
    ws = Path(engine.executor.cwd)
    assert manager.checkpoint_mode(sid) == "tree", ws

    # Turn 1: tip at turn_start (before agent writes), then create a.txt.
    engine.messages.append({"role": "user", "content": "make a", "ts": 1.0})
    tip1 = manager.maybe_create_turn_tip(sid, engine)
    assert tip1 and tip1.get("message_index") == len(engine.messages) - 1
    (ws / "a.txt").write_text("A1", encoding="utf-8")
    engine.messages.append({"role": "assistant", "content": "wrote a", "ts": 2.0})
    manager.save(sid, engine)

    # Turn 2: tip captures a.txt=A1; then agent mutates tree.
    engine.messages.append({"role": "user", "content": "make b", "ts": 3.0})
    tip2 = manager.maybe_create_turn_tip(sid, engine)
    assert tip2 and not tip2.get("error")
    (ws / "a.txt").write_text("A2", encoding="utf-8")
    (ws / "b.txt").write_text("B", encoding="utf-8")
    engine.messages.append({"role": "assistant", "content": "wrote b", "ts": 4.0})
    manager.save(sid, engine)

    # Rewind to turn-2 user message → files as at that tip (A1, no b).
    keep = tip2["message_index"]
    resp = client.post(f"/v1/sessions/{sid}/rewind", json={"keep_through": keep})
    body = resp.json()
    assert body.get("ok") is True, body
    assert body["message_count"] == keep + 1
    assert (ws / "a.txt").read_text(encoding="utf-8") == "A1"
    assert not (ws / "b.txt").exists()

    msgs = client.get(f"/v1/sessions/{sid}/messages").json()["messages"]
    assert len(msgs) == keep + 1
    assert msgs[-1]["role"] == "user"
    assert msgs[-1]["content"] == "make b"

    tips = client.get(f"/v1/sessions/{sid}/tips").json()
    assert tips["rewind_supported"] is True
    assert tips["mode"] == "tree"
    assert all(t["message_index"] <= keep for t in tips["tips"])


def test_rewind_rejects_while_running(tmp_path: Path):
    manager = SessionManager(data_dir=tmp_path / "data", provider=ScriptedProvider([]))
    client = TestClient(create_app(manager))
    sid = "sess-busy"
    engine = manager.get_engine(sid, agent="cowork")
    engine.messages.append({"role": "user", "content": "hi", "ts": 1.0})
    manager.maybe_create_turn_tip(sid, engine)
    manager.save(sid, engine)
    manager.mark_running(sid)
    idx = next(i for i, m in enumerate(engine.messages) if m.get("role") == "user")
    body = client.post(f"/v1/sessions/{sid}/rewind", json={"keep_through": idx}).json()
    assert body.get("ok") is False
    assert body.get("code") == 409


def test_journal_mode_for_code_workspace(tmp_path: Path):
    proj = tmp_path / "proj"
    proj.mkdir()
    manager = SessionManager(workspace=proj, data_dir=tmp_path / "data", provider=ScriptedProvider([]))
    sid = "code-1"
    engine = manager.get_engine(sid, agent="code", workspace=str(proj))
    assert engine is not None
    assert manager.checkpoint_mode(sid) == "journal"
    engine.messages.append({"role": "user", "content": "edit", "ts": 1.0})
    (proj / "x.py").write_text("v1", encoding="utf-8")
    manager.note_tool_mutation(sid, "write_file", {"path": "x.py"})
    tip = manager.maybe_create_turn_tip(sid, engine)
    assert tip and not tip.get("error")
    (proj / "x.py").write_text("v2", encoding="utf-8")
    manager.note_tool_mutation(sid, "write_file", {"path": "x.py"})
    engine.messages.append({"role": "assistant", "content": "done", "ts": 2.0})
    engine.messages.append({"role": "user", "content": "again", "ts": 3.0})
    manager.maybe_create_turn_tip(sid, engine)
    manager.save(sid, engine)

    keep = tip["message_index"]
    out = manager.rewind(sid, keep)
    assert out.get("ok") is True, out
    assert (proj / "x.py").read_text(encoding="utf-8") == "v1"
