import type { RootInfo } from "../api";
import { Icon } from "./Icon";
import { baseName } from "../paths";

// One directory row, shared by the composer popover and the session start panel. The primary is the
// session's bound workspace — the repo/folder for Code/Ops (shown by name), or a throwaway scratch
// for Cowork (shown as "Temporary space"). It's always read-write and can't be removed.
export function RootRow({
  root,
  busy,
  scratchPrimary,
  branch,
  onToggle,
  onRemove,
  onBrowse,
  browsing,
}: {
  root: RootInfo;
  busy?: boolean;
  scratchPrimary?: boolean;
  // The workspace's git branch — shown on the primary row (drawer's Working directories, §23).
  branch?: string | null;
  onToggle: (r: RootInfo) => void;
  onRemove: (path: string) => void;
  /** Open the in-app file browser for this root. */
  onBrowse?: (path: string) => void;
  browsing?: boolean;
}) {
  const label = root.primary
    ? scratchPrimary
      ? "临时空间"
      : baseName(root.path)
    : root.label;
  return (
    <div className={"root-row" + (root.exists ? "" : " missing") + (browsing ? " browsing" : "")}>
      <Icon name="folder" size={14} className="root-ico" />
      <span className="root-text" title={root.path}>
        <span className="root-label">
          {label}
          {root.primary && !scratchPrimary && <span className="root-tag"> main</span>}
          {branch && (
            <span className="root-tag root-branch">
              {" "}
              <Icon name="branch" size={11} /> {branch}
            </span>
          )}
        </span>
        <span className="root-path">{root.path}</span>
      </span>
      {!root.exists && <span className="root-tag warn">missing</span>}
      {onBrowse && root.exists && (
        <button
          className="root-browse"
          onClick={() => onBrowse(root.path)}
          disabled={busy}
          title="在面板中浏览"
          aria-label={`浏览 ${label}`}
          data-testid="root-browse"
        >
          浏览
        </button>
      )}
      <button
        className={"root-access" + (root.writable ? " rw" : " ro")}
        onClick={() => onToggle(root)}
        disabled={busy || root.primary}
        title={root.primary ? "主工作区始终可读可写" : "切换只读 / 可写"}
      >
        {root.writable ? "可写" : "只读"}
      </button>
      {!root.primary && (
        <button className="root-x" onClick={() => onRemove(root.path)} disabled={busy} title="移除">
          ×
        </button>
      )}
    </div>
  );
}
