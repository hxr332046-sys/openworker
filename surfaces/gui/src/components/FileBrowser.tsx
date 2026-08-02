import { useCallback, useEffect, useState } from "react";
import { listFs, mutateFs, type FsEntry } from "../api";
import { baseName } from "../paths";
import { Icon } from "./Icon";

/** Compact in-app file explorer for one authorized session root (no OS file manager). */
export function FileBrowser({
  sessionId,
  rootPath,
  onClose,
}: {
  sessionId: string;
  rootPath: string;
  onClose?: () => void;
}) {
  const [rel, setRel] = useState("");
  const [entries, setEntries] = useState<FsEntry[]>([]);
  const [writable, setWritable] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const load = useCallback(
    async (nextRel = rel) => {
      setBusy(true);
      setError("");
      const res = await listFs(sessionId, rootPath, nextRel);
      setBusy(false);
      if (!res.ok) {
        setError(res.error || "无法读取目录");
        setEntries([]);
        return;
      }
      setRel(res.rel || "");
      setWritable(!!res.writable);
      setEntries(res.entries || []);
    },
    [sessionId, rootPath, rel],
  );

  useEffect(() => {
    setRel("");
    setCreating(false);
    setRenaming(null);
    void load("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId, rootPath]);

  const crumbs = rel ? rel.split("/").filter(Boolean) : [];

  const goUp = () => {
    if (!rel) return;
    const parts = rel.split("/").filter(Boolean);
    parts.pop();
    void load(parts.join("/"));
  };

  const openEntry = (e: FsEntry) => {
    if (e.kind !== "dir") return;
    void load(e.rel);
  };

  const submitCreate = async () => {
    const name = newName.trim();
    if (!name) return;
    setBusy(true);
    const res = await mutateFs(sessionId, {
      action: "mkdir",
      root: rootPath,
      rel,
      name,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "创建失败");
      return;
    }
    setCreating(false);
    setNewName("");
    setEntries(res.entries || []);
    setWritable(!!res.writable);
  };

  const submitRename = async (entryRel: string) => {
    const name = renameValue.trim();
    if (!name) return;
    setBusy(true);
    const res = await mutateFs(sessionId, {
      action: "rename",
      root: rootPath,
      rel: entryRel,
      name,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "重命名失败");
      return;
    }
    setRenaming(null);
    setEntries(res.entries || []);
  };

  const submitDelete = async (entry: FsEntry) => {
    const label = entry.kind === "dir" ? `文件夹「${entry.name}」及其内容` : `文件「${entry.name}」`;
    if (!window.confirm(`确定删除${label}？此操作不可撤销。`)) return;
    setBusy(true);
    const res = await mutateFs(sessionId, {
      action: "delete",
      root: rootPath,
      rel: entry.rel,
    });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "删除失败");
      return;
    }
    setEntries(res.entries || []);
  };

  return (
    <div className="file-browser" data-testid="file-browser">
      <div className="file-browser-head">
        <button
          type="button"
          className="file-browser-nav"
          disabled={!rel || busy}
          onClick={goUp}
          title="上级目录"
          aria-label="上级目录"
        >
          <Icon name="arrowLeft" size={13} />
        </button>
        <div className="file-browser-crumbs" title={rootPath + (rel ? "/" + rel : "")}>
          <button type="button" className="file-browser-crumb" onClick={() => void load("")}>
            {baseName(rootPath) || "根目录"}
          </button>
          {crumbs.map((c, i) => {
            const path = crumbs.slice(0, i + 1).join("/");
            return (
              <span key={path} className="file-browser-crumb-wrap">
                <span className="file-browser-sep">/</span>
                <button type="button" className="file-browser-crumb" onClick={() => void load(path)}>
                  {c}
                </button>
              </span>
            );
          })}
        </div>
        {onClose && (
          <button type="button" className="file-browser-close" onClick={onClose} title="关闭" aria-label="关闭">
            <Icon name="x" size={13} />
          </button>
        )}
      </div>

      <div className="file-browser-toolbar">
        {writable ? (
          creating ? (
            <div className="file-browser-inline">
              <input
                className="file-browser-input"
                autoFocus
                placeholder="新文件夹名称"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void submitCreate();
                  if (e.key === "Escape") {
                    setCreating(false);
                    setNewName("");
                  }
                }}
              />
              <button type="button" className="btn primary file-browser-mini" disabled={busy} onClick={() => void submitCreate()}>
                确定
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="text-[12px] text-accent hover:underline"
              disabled={busy}
              onClick={() => {
                setCreating(true);
                setNewName("");
              }}
            >
              + 新建文件夹
            </button>
          )
        ) : (
          <span className="text-[11px] text-faint">只读</span>
        )}
        <button
          type="button"
          className="text-[11px] text-faint hover:text-ink ml-auto"
          disabled={busy}
          onClick={() => void load(rel)}
        >
          刷新
        </button>
      </div>

      {error && <div className="roots-err">{error}</div>}

      <div className="file-browser-list">
        {entries.length === 0 && !busy ? (
          <div className="text-[12px] text-faint px-1 py-2">此文件夹为空</div>
        ) : (
          entries.map((e) => (
            <div key={e.rel} className="file-browser-row" data-testid="file-browser-row">
              {renaming === e.rel ? (
                <div className="file-browser-inline grow">
                  <Icon name={e.kind === "dir" ? "folder" : "file"} size={14} className="shrink-0 text-faint" />
                  <input
                    className="file-browser-input"
                    autoFocus
                    value={renameValue}
                    onChange={(ev) => setRenameValue(ev.target.value)}
                    onKeyDown={(ev) => {
                      if (ev.key === "Enter") void submitRename(e.rel);
                      if (ev.key === "Escape") setRenaming(null);
                    }}
                  />
                  <button
                    type="button"
                    className="btn primary file-browser-mini"
                    onClick={() => void submitRename(e.rel)}
                  >
                    确定
                  </button>
                </div>
              ) : (
                <>
                  <button
                    type="button"
                    className="file-browser-open"
                    onClick={() => openEntry(e)}
                    disabled={e.kind !== "dir"}
                    title={e.kind === "dir" ? "打开" : e.name}
                  >
                    <Icon
                      name={e.kind === "dir" ? "folder" : "file"}
                      size={14}
                      className="shrink-0 text-faint"
                    />
                    <span className="truncate">{e.name}</span>
                  </button>
                  {writable && (
                    <span className="file-browser-actions">
                      <button
                        type="button"
                        title="重命名"
                        aria-label={`重命名 ${e.name}`}
                        onClick={() => {
                          setRenaming(e.rel);
                          setRenameValue(e.name);
                        }}
                      >
                        <Icon name="pencil" size={12} />
                      </button>
                      <button
                        type="button"
                        title="删除"
                        aria-label={`删除 ${e.name}`}
                        className="danger"
                        onClick={() => void submitDelete(e)}
                      >
                        <Icon name="trash" size={12} />
                      </button>
                    </span>
                  )}
                </>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
