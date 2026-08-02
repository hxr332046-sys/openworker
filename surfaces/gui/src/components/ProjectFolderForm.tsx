import { useState } from "react";
import { openWorkspace } from "../api";
import { DiskBrowser } from "./DiskBrowser";

/** First-run "打开或创建项目目录": browse/create folders in place, then open the current path. */
export function ProjectFolderForm({
  busy,
  onReady,
  onDismiss,
}: {
  busy?: boolean;
  /** Called with the resolved path after the folder exists (created if needed). */
  onReady: (path: string) => Promise<boolean> | boolean | void;
  onDismiss?: () => void;
}) {
  const [currentPath, setCurrentPath] = useState("");
  const [error, setError] = useState("");
  const [working, setWorking] = useState(false);

  const submit = async () => {
    const raw = currentPath.trim();
    if (!raw) {
      setError("请先进入要作为项目的文件夹");
      return;
    }
    setWorking(true);
    setError("");
    // create=true: missing folders are made on any drive the OS allows.
    const opened = await openWorkspace(raw, true);
    if (!opened.ok || !opened.path) {
      setError(opened.error || "无法打开或创建该目录");
      setWorking(false);
      return;
    }
    const ok = await onReady(opened.path);
    setWorking(false);
    if (ok !== false) {
      setError("");
      onDismiss?.();
    }
  };

  const blocked = busy || working || !currentPath.trim();

  return (
    <div className="addfolder-form" data-testid="project-folder-form">
      <DiskBrowser onPathChange={setCurrentPath} />
      <div className="addfolder-actions mt-2">
        <span className="text-[11.5px] text-faint truncate min-w-0" title={currentPath || undefined}>
          {currentPath
            ? `当前：${currentPath}`
            : "左侧选目录，右侧看内容 · 可新建 / 重命名 / 删除"}
        </span>
        <span className="spacer" />
        {onDismiss && (
          <button
            className="btn"
            onClick={() => {
              setError("");
              onDismiss();
            }}
            disabled={working}
          >
            取消
          </button>
        )}
        <button className="btn primary" disabled={blocked} onClick={() => void submit()}>
          打开
        </button>
      </div>
      {error && <div className="roots-err mt-1.5">{error}</div>}
    </div>
  );
}
