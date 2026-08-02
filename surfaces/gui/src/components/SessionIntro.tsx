import { useEffect, useState } from "react";
import { getConnectors, getSessionConnections, setWorkspaceLabel } from "../api";
import type { Attachment } from "../types";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { indexConnectors, visualFor, type ConnectorMap } from "../connectors/visuals";
import { baseName } from "../paths";
import { useRoots } from "../useRoots";
import { ProjectFolderForm } from "./ProjectFolderForm";

// Empty-state for a fresh Cowork session (§27): a greeting, concrete template tasks, and the
// composer. The first card opens/creates a project directory (read-write) and names the project
// after the folder.

const PROJECT_PROMPT = (name: string, path: string) =>
  `已打开项目「${name}」（${path}）。请先熟悉目录结构，再按我的需求开展工作。`;
const HUBSPOT_PROMPT =
  "根据我最近的 HubSpot 线索生成报告：来源、阶段，以及需要跟进的对象。";
const GH_SLACK_PROMPT =
  "设置每周进度报告：汇总我的 GitHub 仓库动态，并在每周五上午发到 Slack。";

export function SessionIntro({
  sessionId,
  onOpenSessionSettings,
  onPrefill,
  onProjectNamed,
}: {
  sessionId: string;
  // Opens the §23 Session settings drawer (sources section) — the gated rows' Configure target.
  onOpenSessionSettings: () => void;
  onPrefill: (text: string, attachments?: Attachment[]) => void;
  /** Notify the app so sidebar project labels refresh (path → folder name). */
  onProjectNamed?: (path: string, name: string) => void;
}) {
  const { roots, busy, error, addRoot } = useRoots(sessionId);
  const [live, setLive] = useState<Set<string>>(new Set());
  const [byName, setByName] = useState<ConnectorMap>({});
  const [formError, setFormError] = useState("");

  useEffect(() => {
    // Live = what this session can touch right now (connected AND not muted here) — the same
    // truth the §23 glance renders, so the dots here can never disagree with the row above.
    getSessionConnections(sessionId)
      .then((c) => setLive(new Set(c.connected.filter((x) => x.enabled).map((x) => x.connector))))
      .catch(() => {});
    getConnectors()
      .then((list) => setByName(indexConnectors(list)))
      .catch(() => {});
  }, [sessionId]);

  const shared = roots.filter((r) => !r.primary);
  const primary = roots.find((r) => r.primary)?.path || "";
  const hubspotReady = live.has("hubspot");
  const ghSlackReady = live.has("github") && live.has("slack");

  const dot = (name: string, on: boolean) => (
    <span className={"task-dot" + (on ? "" : " off")} key={name}>
      <ConnectorIcon connector={visualFor(name, "connector", byName)} size={12} />
    </span>
  );

  const bindProject = async (path: string): Promise<boolean> => {
    setFormError("");
    // Default read/write — no checkbox; this is the project workspace, not a guest share.
    const ok = await addRoot(path, true);
    if (!ok) {
      setFormError("无法授权访问该目录");
      return false;
    }
    const name = baseName(path) || path;
    // Label the project path and the session scratch so the sidebar shows the folder name.
    await setWorkspaceLabel(path, name).catch(() => {});
    if (primary) await setWorkspaceLabel(primary, name).catch(() => {});
    onProjectNamed?.(path, name);
    if (primary) onProjectNamed?.(primary, name);
    onPrefill(PROJECT_PROMPT(name, path));
    return true;
  };

  const useBoundProject = () => {
    if (shared.length === 0) return;
    const p = shared[0].path;
    onPrefill(PROJECT_PROMPT(baseName(p), p));
  };

  return (
    <div className="intro">
      <h1 className="greeting">
        <span className="mark">✦</span> 我们要产出什么？
      </h1>
      <p className="intro-lede">
        选一个任务开始 —— 我会完成工作并保存结果。也可以直接在下方输入你的需求。
      </p>

      <div className="intro-tasks">
        {/* Folder browser stays open — no click-to-expand. */}
        <div className="task-card task-card-static" data-testid="intro-task-folder">
          <span className="task-card-body">
            <span className="task-card-title">打开或创建项目目录</span>
            <span className="task-card-sub">
              任选磁盘位置；不存在则创建。默认可读可写，项目名即文件夹名
            </span>
          </span>
          {shared.length > 0 ? (
            <button
              type="button"
              className="task-card-act"
              onClick={useBoundProject}
            >
              使用已绑定 →
            </button>
          ) : (
            <span className="task-card-act">浏览文件夹</span>
          )}
        </div>
        <div className="intro-addfolder">
          <ProjectFolderForm busy={busy} onReady={bindProject} />
          {(formError || error) && <div className="roots-err">{formError || error}</div>}
        </div>

        <button
          className={"task-card" + (hubspotReady ? "" : " gated")}
          data-testid="intro-task-hubspot"
          onClick={() => (hubspotReady ? onPrefill(HUBSPOT_PROMPT) : onOpenSessionSettings())}
        >
          <span className="task-card-body">
            <span className="task-card-title">根据 HubSpot 线索生成报告</span>
            <span className="task-card-sub">
              {dot("hubspot", hubspotReady)}
              来源、阶段，以及需要跟进的对象
            </span>
          </span>
          <span className="task-card-act">{hubspotReady ? "开始 →" : "配置 ›"}</span>
        </button>

        <button
          className={"task-card" + (ghSlackReady ? "" : " gated")}
          data-testid="intro-task-github-slack"
          onClick={() => (ghSlackReady ? onPrefill(GH_SLACK_PROMPT) : onOpenSessionSettings())}
        >
          <span className="task-card-body">
            <span className="task-card-title">每周自动把 GitHub 进度发到 Slack</span>
            <span className="task-card-sub">
              {dot("github", live.has("github"))}
              {dot("slack", live.has("slack"))}
              汇总仓库动态，每周五发布
            </span>
          </span>
          <span className="task-card-act">{ghSlackReady ? "开始 →" : "配置 ›"}</span>
        </button>
      </div>
    </div>
  );
}
