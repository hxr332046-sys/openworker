import { useCallback, useEffect, useRef, useState } from "react";
import { listDisk, mutateDisk, type DiskEntry, type DiskListing } from "../api";
import { Icon } from "./Icon";

type TreeNode = {
  name: string;
  path: string;
  children?: TreeNode[];
  expanded?: boolean;
  loading?: boolean;
  loaded?: boolean;
};

function formatSize(bytes: number, kind: string): string {
  if (kind === "dir") return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

function formatModified(ts: number): string {
  if (!ts) return "";
  try {
    return new Date(ts * 1000).toLocaleString(undefined, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "";
  }
}

function typeLabel(e: DiskEntry): string {
  if (e.kind === "dir") return "文件夹";
  const i = e.name.lastIndexOf(".");
  if (i > 0) return `${e.name.slice(i + 1).toUpperCase()} 文件`;
  return "文件";
}

function dirsOnly(entries: DiskEntry[]): TreeNode[] {
  return entries
    .filter((e) => e.kind === "dir")
    .map((e) => ({ name: e.name, path: e.path }));
}

function updateNode(
  nodes: TreeNode[],
  path: string,
  patch: Partial<TreeNode>,
): TreeNode[] {
  return nodes.map((n) => {
    if (n.path === path) return { ...n, ...patch };
    if (n.children) return { ...n, children: updateNode(n.children, path, patch) };
    return n;
  });
}

function findNode(nodes: TreeNode[], path: string): TreeNode | null {
  for (const n of nodes) {
    if (n.path === path) return n;
    if (n.children) {
      const hit = findNode(n.children, path);
      if (hit) return hit;
    }
  }
  return null;
}

/** Explorer-style master/detail: left lazy tree, right fixed-height details (independent scroll). */
export function DiskBrowser({
  onPathChange,
}: {
  onPathChange?: (path: string) => void;
}) {
  const [tree, setTree] = useState<TreeNode[]>([]);
  const [selected, setSelected] = useState("");
  const [entries, setEntries] = useState<DiskEntry[]>([]);
  const [writable, setWritable] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const onPathChangeRef = useRef(onPathChange);
  onPathChangeRef.current = onPathChange;

  const applyDetail = useCallback((res: DiskListing) => {
    if (!res.ok) {
      setError(res.error || "无法读取目录");
      setEntries([]);
      return;
    }
    const next = res.path || "";
    setSelected(next);
    setWritable(!!res.writable);
    setEntries(res.entries || []);
    setError("");
    onPathChangeRef.current?.(next);
  }, []);

  const loadDetail = useCallback(
    async (path: string) => {
      setBusy(true);
      const res = await listDisk(path);
      setBusy(false);
      applyDetail(res);
      return res;
    },
    [applyDetail],
  );

  const ensureChildren = useCallback(async (path: string) => {
    setTree((prev) => updateNode(prev, path, { loading: true }));
    const res = await listDisk(path);
    if (!res.ok) {
      setTree((prev) => updateNode(prev, path, { loading: false, loaded: true, children: [] }));
      setError(res.error || "无法展开目录");
      return;
    }
    setTree((prev) =>
      updateNode(prev, path, {
        loading: false,
        loaded: true,
        expanded: true,
        children: dirsOnly(res.entries || []),
      }),
    );
  }, []);

  const toggleExpand = async (node: TreeNode) => {
    if (node.expanded) {
      setTree((prev) => updateNode(prev, node.path, { expanded: false }));
      return;
    }
    if (node.loaded) {
      setTree((prev) => updateNode(prev, node.path, { expanded: true }));
      return;
    }
    await ensureChildren(node.path);
  };

  const selectFolder = async (path: string) => {
    await loadDetail(path);
    // Keep the selected branch visible/expanded in the tree when possible.
    const node = findNode(tree, path);
    if (node && !node.expanded && !node.loaded) {
      void ensureChildren(path);
    } else if (node && !node.expanded) {
      setTree((prev) => updateNode(prev, path, { expanded: true }));
    }
  };

  // Boot: roots (drives / home) + open user home in the detail pane; expand the path branch.
  useEffect(() => {
    let live = true;
    (async () => {
      setBusy(true);
      const [rootsRes, homeRes] = await Promise.all([listDisk(""), listDisk("~")]);
      if (!live) return;
      setBusy(false);

      let roots: TreeNode[] = [];
      if (rootsRes.ok && (rootsRes.entries || []).length) {
        roots = dirsOnly(rootsRes.entries || []);
      } else if (homeRes.ok && homeRes.path) {
        roots = [{ name: "主目录", path: homeRes.path }];
      }
      setTree(roots);

      if (homeRes.ok && homeRes.path) {
        applyDetail(homeRes);
        // Expand ancestors so the tree shows the branch to the current folder (Explorer-style).
        const chain: string[] = [];
        let cursor: string | null | undefined = homeRes.path;
        const seen = new Set<string>();
        while (cursor && !seen.has(cursor)) {
          seen.add(cursor);
          chain.unshift(cursor);
          const listed = await listDisk(cursor);
          if (!live) return;
          cursor = listed.parent;
          if (cursor === "") break;
        }
        // Expand from drive/root down to parent of home (not home itself as leaf).
        let nextTree = roots;
        for (const p of chain) {
          if (p === homeRes.path) break;
          const res = await listDisk(p);
          if (!live) return;
          if (!res.ok) continue;
          nextTree = updateNode(nextTree, p, {
            loaded: true,
            expanded: true,
            children: dirsOnly(res.entries || []),
          });
          // If drive root wasn't in roots (edge case), skip.
          if (!findNode(nextTree, p) && res.path) {
            // no-op — node must already exist under roots
          }
        }
        setTree(nextTree);
      } else if (roots[0]) {
        await loadDetail(roots[0].path);
      }
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = async () => {
    if (!selected) return;
    const res = await loadDetail(selected);
    if (res.ok) {
      setTree((prev) =>
        updateNode(prev, selected, {
          loaded: true,
          children: dirsOnly(res.entries || []),
        }),
      );
    }
  };

  const submitCreate = async () => {
    const name = newName.trim();
    if (!name || !selected) return;
    setBusy(true);
    const res = await mutateDisk({ action: "mkdir", path: selected, name });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "创建失败");
      return;
    }
    setCreating(false);
    setNewName("");
    applyDetail(res);
    setTree((prev) =>
      updateNode(prev, selected, {
        loaded: true,
        expanded: true,
        children: dirsOnly(res.entries || []),
      }),
    );
  };

  const submitRename = async (entryPath: string) => {
    const name = renameValue.trim();
    if (!name) return;
    setBusy(true);
    const res = await mutateDisk({ action: "rename", path: entryPath, name });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "重命名失败");
      return;
    }
    setRenaming(null);
    applyDetail(res);
    if (selected) {
      setTree((prev) =>
        updateNode(prev, selected, {
          loaded: true,
          children: dirsOnly(res.entries || []),
        }),
      );
    }
  };

  const submitDelete = async (entry: DiskEntry) => {
    const label = entry.kind === "dir" ? `文件夹「${entry.name}」及其内容` : `文件「${entry.name}」`;
    if (!window.confirm(`确定删除${label}？此操作不可撤销。`)) return;
    setBusy(true);
    const res = await mutateDisk({ action: "delete", path: entry.path });
    setBusy(false);
    if (!res.ok) {
      setError(res.error || "删除失败");
      return;
    }
    applyDetail(res);
    if (selected) {
      setTree((prev) =>
        updateNode(prev, selected, {
          loaded: true,
          children: dirsOnly(res.entries || []),
        }),
      );
    }
  };

  const renderTree = (nodes: TreeNode[], depth: number) =>
    nodes.map((n) => {
      const active = n.path === selected;
      return (
        <div key={n.path}>
          <div
            className={"disk-tree-row" + (active ? " active" : "")}
            style={{ paddingLeft: 6 + depth * 12 }}
            data-testid="disk-tree-row"
          >
            <button
              type="button"
              className="disk-tree-twistie"
              aria-label={n.expanded ? "折叠" : "展开"}
              onClick={(e) => {
                e.stopPropagation();
                void toggleExpand(n);
              }}
            >
              <Icon name={n.expanded ? "chevronDown" : "chevronRight"} size={12} />
            </button>
            <button
              type="button"
              className="disk-tree-label"
              onClick={() => void selectFolder(n.path)}
              title={n.path}
            >
              <Icon name="folder" size={13} className="shrink-0 text-faint" />
              <span className="truncate">{n.name}</span>
            </button>
          </div>
          {n.expanded && n.children && n.children.length > 0 && renderTree(n.children, depth + 1)}
          {n.expanded && n.loading && (
            <div className="disk-tree-loading" style={{ paddingLeft: 22 + depth * 12 }}>
              加载中…
            </div>
          )}
        </div>
      );
    });

  return (
    <div className="disk-explorer" data-testid="disk-browser">
      <div className="disk-explorer-toolbar">
        {writable && selected ? (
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
              <button
                type="button"
                className="btn primary file-browser-mini"
                disabled={busy}
                onClick={() => void submitCreate()}
              >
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
          <span className="text-[11px] text-faint">{selected ? "只读" : "选择左侧目录"}</span>
        )}
        <button
          type="button"
          className="text-[11px] text-faint hover:text-ink ml-auto"
          disabled={busy || !selected}
          onClick={() => void refresh()}
        >
          刷新
        </button>
      </div>

      {error && <div className="roots-err px-2">{error}</div>}

      {/* Fixed viewport: master/detail; panes scroll independently — height never follows file count. */}
      <div className="disk-explorer-split" data-testid="disk-explorer-split">
        <aside className="disk-explorer-tree" aria-label="目录树">
          <div className="disk-pane-head">此电脑</div>
          <div className="disk-pane-scroll">{tree.length ? renderTree(tree, 0) : (
            <div className="text-[11px] text-faint px-2 py-2">{busy ? "加载中…" : "无可用磁盘"}</div>
          )}</div>
        </aside>

        <section className="disk-explorer-detail" aria-label="文件夹内容">
          <div className="disk-pane-head disk-detail-path" title={selected || undefined}>
            {selected || "未选择"}
          </div>
          <div className="disk-detail-cols" aria-hidden="true">
            <span className="col-name">名称</span>
            <span className="col-modified">修改日期</span>
            <span className="col-type">类型</span>
            <span className="col-size">大小</span>
          </div>
          <div className="disk-pane-scroll">
            {entries.length === 0 && !busy ? (
              <div className="text-[12px] text-faint px-2 py-3">此文件夹为空</div>
            ) : (
              entries.map((e) => (
                <div
                  key={e.path}
                  className="disk-detail-row"
                  data-testid="disk-browser-row"
                  onDoubleClick={() => {
                    if (e.kind === "dir") void selectFolder(e.path);
                  }}
                >
                  {renaming === e.path ? (
                    <div className="file-browser-inline grow px-1">
                      <Icon name={e.kind === "dir" ? "folder" : "file"} size={14} className="shrink-0 text-faint" />
                      <input
                        className="file-browser-input"
                        autoFocus
                        value={renameValue}
                        onChange={(ev) => setRenameValue(ev.target.value)}
                        onKeyDown={(ev) => {
                          if (ev.key === "Enter") void submitRename(e.path);
                          if (ev.key === "Escape") setRenaming(null);
                        }}
                      />
                      <button
                        type="button"
                        className="btn primary file-browser-mini"
                        onClick={() => void submitRename(e.path)}
                      >
                        确定
                      </button>
                    </div>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="disk-detail-name"
                        onClick={() => {
                          if (e.kind === "dir") void selectFolder(e.path);
                        }}
                        title={e.kind === "dir" ? "打开" : e.name}
                      >
                        <Icon
                          name={e.kind === "dir" ? "folder" : "file"}
                          size={14}
                          className="shrink-0 text-faint"
                        />
                        <span className="truncate">{e.name}</span>
                      </button>
                      <span className="col-modified">{formatModified(e.modified_at)}</span>
                      <span className="col-type">{typeLabel(e)}</span>
                      <span className="col-size">{formatSize(e.size, e.kind)}</span>
                      {writable && selected && (
                        <span className="disk-detail-actions">
                          <button
                            type="button"
                            title="重命名"
                            aria-label={`重命名 ${e.name}`}
                            onClick={() => {
                              setRenaming(e.path);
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
        </section>
      </div>
    </div>
  );
}
