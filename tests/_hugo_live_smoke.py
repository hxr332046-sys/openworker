#!/usr/bin/env python3
"""Live smoke against a running Hugo desktop sidecar (post-rebrand)."""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import quote

PASS = FAIL = SKIP = 0
RESULTS: list[tuple[str, str, str]] = []


def record(name: str, ok: bool, detail: str = "", *, skip: bool = False) -> None:
    global PASS, FAIL, SKIP
    if skip:
        SKIP += 1
        status = "SKIP"
    elif ok:
        PASS += 1
        status = "PASS"
    else:
        FAIL += 1
        status = "FAIL"
    RESULTS.append((status, name, detail))
    print(f"[{status}] {name}" + (f" — {detail}" if detail else ""), flush=True)


def req(
    base: str,
    token: str,
    method: str,
    path: str,
    body: Any | None = None,
    *,
    timeout: float = 30,
) -> tuple[int, Any]:
    data = None
    headers = {"Accept": "application/json"}
    if token:
        headers["X-Hugo-Token"] = token
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    r = urllib.request.Request(
        base.rstrip("/") + path, data=data, headers=headers, method=method
    )
    try:
        with urllib.request.urlopen(r, timeout=timeout) as resp:
            raw = resp.read()
            code = resp.status
            if not raw:
                return code, None
            try:
                return code, json.loads(raw.decode("utf-8"))
            except json.JSONDecodeError:
                return code, raw.decode("utf-8", errors="replace")
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            payload = json.loads(raw.decode("utf-8"))
        except Exception:
            payload = raw.decode("utf-8", errors="replace")
        return e.code, payload


async def ws_chat_turn(
    host: str, port: int, token: str, workspace: str, text: str, *, timeout: float = 180
) -> tuple[bool, str]:
    import websockets

    sid = uuid.uuid4().hex[:12]
    q = f"?workspace={quote(workspace)}&agent=code"
    uri = f"ws://{host}:{port}/ws/session/{sid}{q}"
    events: list[dict[str, Any]] = []
    assistant_bits: list[str] = []
    try:
        async with websockets.connect(
            uri,
            subprotocols=["hugo", token],
            open_timeout=15,
            max_size=8 * 1024 * 1024,
        ) as ws:
            # ready
            deadline = time.time() + timeout
            first = json.loads(await asyncio.wait_for(ws.recv(), timeout=20))
            events.append(first)
            if first.get("type") == "error":
                return False, f"ws error on connect: {first}"
            await ws.send(json.dumps({"type": "user_message", "text": text}))
            while time.time() < deadline:
                msg = json.loads(await asyncio.wait_for(ws.recv(), timeout=timeout))
                events.append(msg)
                t = msg.get("type")
                data = msg.get("data") or {}
                if t in {"assistant_delta", "text_delta", "message_delta"}:
                    piece = data.get("text") or data.get("delta") or data.get("content") or ""
                    if piece:
                        assistant_bits.append(str(piece))
                if t in {"assistant_message", "message"}:
                    c = data.get("content") or data.get("text") or ""
                    if c:
                        assistant_bits.append(str(c))
                if t == "turn_done":
                    break
                if t == "error":
                    return False, f"turn error: {data}"
                if t == "permission_required":
                    # auto-deny to unblock (smoke shouldn't need tools)
                    await ws.send(json.dumps({"type": "approval", "decision": "deny"}))
            reply = "".join(assistant_bits).strip()
            if not reply:
                # pull from event stream text fields
                for e in events:
                    d = e.get("data") or {}
                    for k in ("text", "content", "message"):
                        if isinstance(d.get(k), str) and d[k].strip():
                            reply += d[k]
            ok = any(e.get("type") == "turn_done" for e in events)
            types = [e.get("type") for e in events]
            return ok, f"sid={sid} types={types[-12:]} reply={reply[:200]!r}"
    except Exception as e:
        return False, f"{type(e).__name__}: {e}"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", required=True)
    ap.add_argument("--token", required=True)
    ap.add_argument(
        "--workspace",
        default=str(Path(__file__).resolve().parents[1]),
    )
    args = ap.parse_args()
    base, token, ws = args.base, args.token, args.workspace
    # parse host/port
    from urllib.parse import urlparse

    u = urlparse(base)
    host = u.hostname or "127.0.0.1"
    port = u.port or 8765

    # 1 health + auth
    code, body = req(base, "", "GET", "/v1/health")
    record(
        "健康检查（无 token）",
        code == 200 and isinstance(body, dict) and body.get("status") == "ok",
        f"{body}",
    )
    code, body = req(base, token, "GET", "/v1/health")
    record(
        "健康检查（带 token，含 model）",
        code == 200 and isinstance(body, dict) and "model" in body,
        f"model={body.get('model') if isinstance(body, dict) else body}",
    )
    code, _ = req(base, "deadbeef", "GET", "/v1/sessions")
    record("错误 token 拒绝", code == 401, f"code={code}")

    # 2 core list endpoints
    checks = [
        ("Agents", "/v1/agents", "agents"),
        ("Personas", "/v1/personas", "personas"),
        ("Skills", "/v1/skills", "skills"),
        ("Memory", "/v1/memory", None),
        ("MCP", "/v1/mcp", None),
        ("最近工作区", "/v1/workspaces/recent", None),
        ("受信工作区", "/v1/workspaces/trusted", None),
        ("会话列表", "/v1/sessions", None),
        ("收件箱", "/v1/inbox", None),
        ("订阅", "/v1/subscriptions", None),
        ("未路由消息", "/v1/unrouted", None),
        ("自动化", "/v1/automations", None),
        ("设置", "/v1/settings", None),
        ("模型提供商", "/v1/providers", None),
        ("连接器", "/v1/connectors", None),
        ("Cloud 状态", "/v1/cloud/status", None),
        ("Cloud 画廊", "/v1/cloud/gallery", None),
        ("Slack 状态", "/v1/connectors/slack/status", None),
        ("GitHub 状态", "/v1/connectors/github/status", None),
    ]
    for name, path, key in checks:
        code, body = req(base, token, "GET", path)
        ok = code == 200
        detail = f"code={code}"
        if key and isinstance(body, dict):
            ok = ok and key in body
            if isinstance(body.get(key), list):
                detail += f" n={len(body[key])}"
        elif isinstance(body, list):
            detail += f" n={len(body)}"
        elif isinstance(body, dict):
            detail += f" keys={list(body)[:8]}"
        record(f"GET {name}", ok, detail)

    # 3 openapi brand
    code, body = req(base, token, "GET", "/openapi.json")
    title = body.get("info", {}).get("title") if isinstance(body, dict) else None
    record("OpenAPI title=hugo", code == 200 and title == "hugo", f"title={title!r}")

    # 4 workspace open + trust
    code, body = req(base, token, "POST", "/v1/workspaces/open", {"path": ws})
    record("打开工作区", code == 200, f"code={code} body={body}")
    code, body = req(
        base, token, "POST", "/v1/workspaces/trust", {"path": ws, "trusted": True}
    )
    record("信任工作区", code == 200, f"code={code} body={body}")

    # 5 existing session scoped reads (from migrated data)
    code, body = req(base, token, "GET", "/v1/sessions")
    sessions = []
    if isinstance(body, dict):
        sessions = body.get("sessions") or body.get("items") or []
        if not sessions and isinstance(body.get("recent"), list):
            sessions = body["recent"]
    # normalize
    if isinstance(body, list):
        sessions = body
    sid = None
    if sessions:
        s0 = sessions[0]
        sid = s0.get("id") or s0.get("session_id")
    record(
        "会话列表非空（迁移数据）",
        bool(sid),
        f"n={len(sessions) if isinstance(sessions, list) else '?'} sid={sid}",
    )
    if sid:
        for name, path in [
            ("消息", f"/v1/sessions/{sid}/messages"),
            ("Roots", f"/v1/sessions/{sid}/roots"),
            ("产物", f"/v1/sessions/{sid}/artifacts"),
            ("Unattended", f"/v1/sessions/{sid}/unattended"),
            ("Session skills", f"/v1/sessions/{sid}/skills"),
            ("Session connections", f"/v1/sessions/{sid}/connections"),
        ]:
            code, body = req(base, token, "GET", path)
            record(f"会话/{name}", code == 200, f"code={code}")
        code, body = req(
            base,
            token,
            "PATCH",
            f"/v1/sessions/{sid}",
            {"title": f"Hugo-smoke-keep-{int(time.time())}"},
        )
        record("重命名已有会话", code == 200, f"code={code}")

    # 6 memory write
    marker = f"hugo-smoke-{int(time.time())}"
    code, body = req(
        base,
        token,
        "POST",
        "/v1/memory",
        {"content": marker, "scope": "workspace", "workspace": ws},
    )
    record("写入 memory", code in (200, 201), f"code={code} body={body}")

    # 7 real WS chat turn
    ok, detail = asyncio.run(
        ws_chat_turn(
            host,
            port,
            token,
            ws,
            "只回复一个词：OK。不要调用任何工具，不要读写文件。",
            timeout=180,
        )
    )
    record("WebSocket 新建会话并完成一轮对话", ok, detail)

    # 8 UI already polling — confirm recent activity via sessions again
    code, body = req(base, token, "GET", "/v1/sessions")
    record("对话后会话列表仍可读", code == 200, f"code={code}")

    # 9 providers have at least one configured (DeepSeek etc from prior use)
    code, body = req(base, token, "GET", "/v1/providers")
    n = len(body) if isinstance(body, list) else 0
    record("已配置至少一个模型提供商", code == 200 and n >= 1, f"n={n}")

    print("\n======== 汇总 ========")
    for status, name, detail in RESULTS:
        print(f"{status}\t{name}\t{detail}")
    print(f"\nPASS={PASS} FAIL={FAIL} SKIP={SKIP} TOTAL={PASS+FAIL+SKIP}")
    return 1 if FAIL else 0


if __name__ == "__main__":
    sys.exit(main())
