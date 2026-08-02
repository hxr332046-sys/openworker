import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import {
  announceCloudChanged,
  AUTOMATIONS_CHANGED,
  CLOUD_CHANGED,
  cloudLogin,
  cloudLogout,
  getAutomations,
  getCloudStatus,
  getPersonas,
  getSettings,
  INBOX_UNLOCK,
  PERSONAS_CHANGED,
  revealFolder,
  revealSession,
  setNavLayout,
  waitForCloudSignIn,
  type Automation,
  type CloudStatus,
  type Persona,
  type RecentWorkspace,
  type SurfaceVisibility,
} from "../api";
import type { SessionInfo } from "../types";
import { isProjectScoped, shortPersonaName } from "../personaScope";
import { ConnectorIcon } from "../connectors/ConnectorIcon";
import { Icon, type IconName } from "./Icon";
import { PersonaGlyph, personaGlyph } from "./personaIcon";
import { SearchModal } from "./SearchModal";
import { baseName } from "../paths";
import { showPersonas } from "../flags";

// Session surfaces shown as accordions, in display order. The surfaced personas drive this list
// (so third-party / Ops personas appear); the hardcoded set is the fallback before personas load.
const SURFACES: { key: string; label: string; icon: IconName; cls: string }[] = [
  { key: "cowork", label: "助手", icon: "diamond", cls: "ico-cowork" },
  { key: "chat", label: "聊天", icon: "chat", cls: "ico-chat" },
  { key: "code", label: "代码", icon: "code", cls: "ico-code" },
];

const surfaceFromPersona = (p: Persona) => ({
  key: p.id,
  label: shortPersonaName(p.name, p.id),
  icon: personaGlyph(p.icon, p.family),
  cls: `ico-${p.icon || "cowork"}`,
});

// Attention = Inbox items awaiting a session (an accent count that bubbles session → persona →
// footer Inbox — all views of the one Inbox queue, never a second list).
function AttnBadge({ n }: { n: number }) {
  if (!n) return null;
  return (
    <span
      className="text-[10px] font-semibold text-ink bg-faint/30 rounded-full px-1.5 leading-[15px] shrink-0"
      title={`${n} 项待你处理`}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

// UX-023: unseen-run count on a Scheduled entry. Deliberately QUIET — same neutral
// treatment as the attention badge; failure only colors the tooltip's words, not the
// sidebar (owner call 2026-07-20: no color, and the entry alone carries the count).
function UnseenBadge({ n, failed }: { n: number; failed?: boolean }) {
  if (!n) return null;
  return (
    <span
      className="text-[10px] font-semibold text-ink bg-faint/30 rounded-full px-1.5 leading-[15px] shrink-0"
      title={failed ? `${n} 个新运行 —— 最新一次失败` : `${n} 个新运行`}
    >
      {n > 99 ? "99+" : n}
    </span>
  );
}

// Liveness = working (in-flight turn) / sleeping (a self-wake is pending). A count-less dot that
// never bubbles — it says "this is alive", not "this needs you".
function LiveDot({ state }: { state?: "working" | "sleeping" | "idle" }) {
  if (state !== "working" && state !== "sleeping") return null;
  return state === "working" ? (
    <span className="w-1.5 h-1.5 rounded-full bg-accent animate-pulse shrink-0" title="正在工作" />
  ) : (
    <span
      className="w-1.5 h-1.5 rounded-full bg-faint/60 shrink-0"
      title="Sleeping (will wake itself)"
    />
  );
}

// §31: a session spawned by a platform mention wears its platform's logo, right-aligned beside
// the title cluster (owner call 2026-07-13). Slack today; the origin key is the platform id.
function OriginIcon({ s }: { s: SessionInfo }) {
  if (s.origin !== "slack") return null;
  return (
    <ConnectorIcon
      connector={{ logo: "slack", brand_color: "#611f69" }}
      size={12}
      title={s.origin_label || "From Slack"}
    />
  );
}

// A subscribed-connector presence dot (right edge of a row). Brand-colorless here — the sidebar
// isn't passed the connector registry — so it reads as a neutral "listening on a channel" dot.
function ConnectorDot({ subs }: { subs?: string[] }) {
  if (!subs || subs.length === 0) return null;
  return (
    <span
      className="w-1.5 h-1.5 rounded-full bg-faint shrink-0"
      data-brand={subs[0]}
      title={subs.join(", ")}
    />
  );
}

interface Props {
  agent: string;
  workspace: string;
  surfaces: SurfaceVisibility;
  sessions: SessionInfo[];
  /** Display-only project nicknames (workspace path → label). */
  workspaceLabels?: Record<string, string>;
  projects: RecentWorkspace[];
  activeSession: string;
  onSwitchAgent: (agent: string) => void;
  onNewSession: (agent: string) => void;
  // New task inside an existing project folder (keeps workspace; no folder gate).
  onNewSessionInWorkspace: (agent: string, workspace: string) => void;
  onSelectSession: (id: string, workspace: string, agent: string) => void;
  onNewProject: (persona: string) => void;
  onRenameSession: (id: string, title: string) => void;
  /** Display-only project rename — does not move the folder or rewrite sessions. */
  onRenameProject: (path: string, label: string) => void;
  onDeleteSession: (id: string) => void;
  onArchiveSession: (id: string, archived: boolean) => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  /** Open the in-app file browser for a project/workspace path. */
  onBrowseFiles?: (
    workspacePath: string,
    opts?: { sessionId?: string; workspace?: string; agent?: string },
  ) => void;
  onManage: () => void;
  // Grouped-nav gear + New-session menu's "管理角色…" entry points (§7).
  onOpenPersona: (id: string) => void;
  onManagePersonas: () => void;
  onOpenScheduled: () => void;
  // Scheduled-band row click: open the Automations surface ON that automation (UX-023).
  onOpenAutomation: (id: string) => void;
  onOpenIntegrations: () => void;
  onOpenAudit: () => void;
  onOpenInbox: () => void;
  scheduledActive: boolean;
  integrationsActive: boolean;
  auditActive: boolean;
  inboxActive: boolean;
  // Collapse controls (⌘B / hover-peek). `onCollapse` docks/undocks; `onPeekLeave` hides the
  // floating peek when the pointer leaves the panel.
  collapsed?: boolean;
  onCollapse?: () => void;
  onPeekLeave?: () => void;
}

// Compact age for project session rows: "now" / "5m" / "6h" / "3d" / "2w" / "4mo" / "2y".
const compactAge = (iso?: string | null): string => {
  if (!iso) return "";
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return "";
  const secs = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (secs < 60) return "now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d`;
  const weeks = Math.floor(days / 7);
  if (days < 30) return `${weeks}w`;
  const months = Math.floor(days / 30);
  if (days < 365) return `${months}mo`;
  return `${Math.floor(days / 365)}y`;
};

// Hover-preview timestamp: "刚刚" / "今天 14:30" / "昨天 12:14" / "3月5日 09:01" / "2025/3/5 09:01".
const previewUpdatedAt = (iso?: string | null): string => {
  if (!iso) return "";
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  const hm = `${pad(then.getHours())}:${pad(then.getMinutes())}`;
  const now = new Date();
  const startOf = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const dayDiff = Math.round((startOf(now) - startOf(then)) / 86_400_000);
  if (dayDiff === 0) {
    const mins = Math.floor((Date.now() - then.getTime()) / 60_000);
    if (mins < 1) return "刚刚";
    return `今天 ${hm}`;
  }
  if (dayDiff === 1) return `昨天 ${hm}`;
  if (then.getFullYear() === now.getFullYear()) {
    return `${then.getMonth() + 1}月${then.getDate()}日 ${hm}`;
  }
  return `${then.getFullYear()}/${then.getMonth() + 1}/${then.getDate()} ${hm}`;
};

// Sessions shown per group before "显示更多" comes from Settings (sessions_peek, default 5).

export function Sidebar(props: Props) {
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [appMenuOpen, setAppMenuOpen] = useState(false);
  // The account row (§26): cloud sign-in status drives the avatar/name/dot; refreshed on
  // focus and whenever the menu opens (sign-in completes out-of-band in the browser).
  const [cloud, setCloud] = useState<CloudStatus | null>(null);
  // Inbox chip sticky unlock (§26): absent until the product first parks an item (or a
  // session first goes Unattended), then permanent. Per-device, like nav collapse.
  const [inboxUnlocked, setInboxUnlocked] = useState(
    () => localStorage.getItem("ocw:inbox-unlocked") === "1",
  );
  const refreshCloud = () => getCloudStatus().then(setCloud).catch(() => {});
  useEffect(() => {
    refreshCloud();
    const onFocus = () => refreshCloud();
    window.addEventListener("focus", onFocus);
    window.addEventListener(CLOUD_CHANGED, onFocus);
    const unlock = () => {
      localStorage.setItem("ocw:inbox-unlocked", "1");
      setInboxUnlocked(true);
    };
    window.addEventListener(INBOX_UNLOCK, unlock);
    return () => {
      window.removeEventListener("focus", onFocus);
      window.removeEventListener(CLOUD_CHANGED, onFocus);
      window.removeEventListener(INBOX_UNLOCK, unlock);
    };
  }, []);
  // UX-023: automations feed the nav row's badge + the Scheduled band. The 15s poll
  // is the baseline; mutations announce AUTOMATIONS_CHANGED for an instant refresh
  // (mark-seen must clear the badge the moment the detail opens).
  const [automations, setAutomations] = useState<Automation[]>([]);
  useEffect(() => {
    const load = () => getAutomations().then(setAutomations).catch(() => {});
    load();
    const t = setInterval(load, 15_000);
    window.addEventListener(AUTOMATIONS_CHANGED, load);
    return () => {
      clearInterval(t);
      window.removeEventListener(AUTOMATIONS_CHANGED, load);
    };
  }, []);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState("");
  // Inline rename for a project folder (display label only).
  const [editingProject, setEditingProject] = useState<string | null>(null);
  const [editProjectValue, setEditProjectValue] = useState("");
  // Two-step delete inside the row's ⋮ menu: Delete arms ("Delete?"), a second click deletes.
  // Archive is the primary way to put a conversation away — one click, reversible.
  const [confirmDelId, setConfirmDelId] = useState<string | null>(null);
  // The open row-actions ⋮ menu (one at a time). Fixed-position, not absolute: the expanded
  // accordion group clips overflow (its rounded fill), so an absolute popover on its lower rows
  // would be cut off — same constraint as SlackDetail's person picker.
  const [rowMenu, setRowMenu] = useState<{
    id: string;
    top: number;
    left: number;
    anchor: HTMLElement;
  } | null>(null);
  // Project-folder context menu (right-click on a project row — not the same as session ⋮).
  const [projMenu, setProjMenu] = useState<{
    path: string;
    label: string;
    isOpen: boolean;
    agent: string;
    order: string[];
    top: number;
    left: number;
  } | null>(null);
  // Blank-area / "任务列表" header menu — only "收起全部项目".
  const [listMenu, setListMenu] = useState<{
    top: number;
    left: number;
    order: string[];
  } | null>(null);
  // Hover preview card to the right of a session row (replaces the native title tooltip).
  const [rowPreview, setRowPreview] = useState<{
    id: string;
    top: number;
    left: number;
    title: string;
    workspace: string;
    pinned: boolean;
    origin?: string;
    originLabel?: string;
    updatedAt: string | null;
  } | null>(null);
  const previewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previewHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearPreviewTimer = () => {
    if (previewTimerRef.current) {
      clearTimeout(previewTimerRef.current);
      previewTimerRef.current = null;
    }
  };
  const clearPreviewHideTimer = () => {
    if (previewHideTimerRef.current) {
      clearTimeout(previewHideTimerRef.current);
      previewHideTimerRef.current = null;
    }
  };
  const hideRowPreview = () => {
    clearPreviewTimer();
    clearPreviewHideTimer();
    setRowPreview(null);
  };
  // Slight delay so the pointer can travel from the row into the preview (pin button).
  const scheduleHideRowPreview = () => {
    clearPreviewHideTimer();
    previewHideTimerRef.current = setTimeout(() => {
      previewHideTimerRef.current = null;
      clearPreviewTimer();
      setRowPreview(null);
    }, 160);
  };
  const scheduleRowPreview = (s: SessionInfo, title: string, row: HTMLElement) => {
    clearPreviewTimer();
    clearPreviewHideTimer();
    previewTimerRef.current = setTimeout(() => {
      const r = row.getBoundingClientRect();
      const CARD_W = 300;
      const CARD_H = 118;
      let left = r.right + 10;
      if (left + CARD_W > window.innerWidth - 8) left = Math.max(8, r.left - CARD_W - 10);
      let top = r.top + r.height / 2 - CARD_H / 2;
      top = Math.max(8, Math.min(top, window.innerHeight - CARD_H - 8));
      setRowPreview({
        id: s.session_id,
        top,
        left,
        title,
        workspace: s.workspace || "",
        pinned: !!s.pinned,
        origin: s.origin,
        originLabel: s.origin_label,
        updatedAt: s.updated_at,
      });
    }, 280);
  };
  useEffect(
    () => () => {
      clearPreviewTimer();
      clearPreviewHideTimer();
    },
    [],
  );
  const closeRowMenu = () => {
    setRowMenu(null);
    setConfirmDelId(null);
  };
  const closeProjMenu = () => setProjMenu(null);
  const closeListMenu = () => setListMenu(null);
  const closeAllMenus = () => {
    closeRowMenu();
    closeProjMenu();
    closeListMenu();
  };
  const placeMenu = (clientX: number, clientY: number, menuW = 184, menuH = 200) => {
    let left = clientX;
    let top = clientY;
    if (left + menuW > window.innerWidth - 8) left = window.innerWidth - menuW - 8;
    if (top + menuH > window.innerHeight - 8) top = Math.max(8, window.innerHeight - menuH - 8);
    return { top: Math.max(8, top), left: Math.max(8, left) };
  };
  const openRowMenu = (id: string, anchor: HTMLElement) => {
    hideRowPreview();
    closeProjMenu();
    closeListMenu();
    const r = anchor.getBoundingClientRect();
    const MENU_W = 184; // min-w-[11.5rem] — fits "在资源管理器打开"
    const MENU_H = 200; // ~5 items + divider; only used to flip upward near the window bottom
    setConfirmDelId(null);
    setRowMenu({
      id,
      top: r.bottom + 4 + MENU_H > window.innerHeight ? r.top - MENU_H : r.bottom + 4,
      left: Math.max(8, r.right - MENU_W),
      anchor,
    });
  };
  // Right-click on a task row — same actions as ⋮, anchored at the cursor.
  const openRowMenuAt = (id: string, clientX: number, clientY: number, anchor: HTMLElement) => {
    hideRowPreview();
    closeProjMenu();
    closeListMenu();
    setConfirmDelId(null);
    const { top, left } = placeMenu(clientX, clientY);
    setRowMenu({ id, top, left, anchor });
  };
  useEffect(() => {
    if (!rowMenu && !projMenu && !listMenu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAllMenus();
    };
    // Scrolling an ANCESTOR of the anchor row detaches the fixed menu from it — dismiss.
    // Filter by containment: unrelated scrollers (the transcript auto-follow during a
    // streaming turn fires constantly) must not close the menu.
    const onScroll = (e: Event) => {
      const t = e.target;
      if (rowMenu && (t === document || (t instanceof Node && t.contains(rowMenu.anchor)))) {
        closeRowMenu();
      }
      if (projMenu || listMenu) {
        closeProjMenu();
        closeListMenu();
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("scroll", onScroll, true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowMenu, projMenu, listMenu]);
  useEffect(() => {
    if (!rowPreview) return;
    const onScroll = () => hideRowPreview();
    window.addEventListener("scroll", onScroll, true);
    return () => window.removeEventListener("scroll", onScroll, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowPreview]);
  const [showArchived, setShowArchived] = useState(false);
  // Surfaced + enabled personas drive the surface list + family-aware behavior.
  // Refetched on the personas-changed event so an enable/install/delete in Settings
  // shows up here immediately (no page refresh).
  const [personas, setPersonas] = useState<Persona[] | null>(null);
  useEffect(() => {
    const load = () =>
      getPersonas()
        .then(setPersonas)
        .catch(() => setPersonas(null));
    load();
    window.addEventListener(PERSONAS_CHANGED, load);
    return () => window.removeEventListener(PERSONAS_CHANGED, load);
  }, []);
  const personaOf = (id: string) => personas?.find((p) => p.id === id);

  // Sidebar layout (§7): "grouped" = the per-persona accordion; "flat" = a single ungrouped list
  // (Pinned + Recent). Read the persisted preference on load; ABSENT falls back by the
  // Personas flag — with personas hidden for launch, a per-persona accordion groups by
  // a concept the user can't see, so the default is the flat chronological list
  // (owner call 2026-07-20). An explicit stored choice always wins.
  const defaultLayout: "flat" | "grouped" = showPersonas() ? "grouped" : "flat";
  const [layout, setLayout] = useState<"flat" | "grouped">(defaultLayout);
  // Sessions shown per group before "显示更多" — Settings ▸ Appearance ▸ Sidebar.
  const [peek, setPeek] = useState(5);
  useEffect(() => {
    getSettings()
      .then((s) => {
        setLayout(
          s.nav_layout === "flat" ? "flat" : s.nav_layout === "grouped" ? "grouped" : defaultLayout,
        );
        if (s.sessions_peek) setPeek(s.sessions_peek);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const setGroupBy = (next: "flat" | "grouped") => {
    setLayout(next);
    setNavLayout(next).catch(() => {});
  };
  // Chronological RECENT list: cap at RECENT_PEEK with a 显示更多/less toggle so the sidebar
  // doesn't grow unbounded.
  const RECENT_PEEK = 4;
  const [recentExpanded, setRecentExpanded] = useState(false);
  // The RECENT-header group/filter popover (§20). Filter = show only these personas (empty = all).
  const [groupMenuOpen, setGroupMenuOpen] = useState(false);
  const [filterPersonas, setFilterPersonas] = useState<Set<string>>(new Set());
  const toggleFilterPersona = (id: string) =>
    setFilterPersonas((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  const personaVisible = (agent: string) =>
    filterPersonas.size === 0 || filterPersonas.has(agent);

  // Which accordion body is expanded. Decoupled from the active session (props.agent): expanding
  // a persona BROWSES its sessions without switching the chat area. Selecting a session or "New
  // session" is what switches (and re-opens that persona). Falls back to the active persona.
  const [openKey, setOpenKey] = useState<string | null>(props.agent);
  useEffect(() => setOpenKey(props.agent), [props.agent]);
  const browseKey = openKey ?? props.agent; // the persona whose sessions the body shows

  // Per-project collapse + "显示更多". The active workspace's folder is open by default; toggling
  // any folder flips it (XOR). `projShowAll` lifts the peek cap for a given folder;
  // `personaShowAll` does the same for a (non-project) persona's flat session list.
  const [projToggled, setProjToggled] = useState<Set<string>>(new Set());
  const [projShowAll, setProjShowAll] = useState<Set<string>>(new Set());
  const [personaShowAll, setPersonaShowAll] = useState<Set<string>>(new Set());
  const toggleSet = (set: Set<string>, key: string) => {
    const next = new Set(set);
    next.has(key) ? next.delete(key) : next.add(key);
    return next;
  };

  // Cross-persona Pinned band: only pins that are NOT bound to a project folder.
  // Project-scoped pins stay inside their project group (Chinese-tool pattern: pin ≠ leave project).
  const pinnedSessions = props.sessions.filter(
    (s) =>
      s.pinned &&
      !s.session_id.startsWith("__") &&
      !s.archived &&
      !(s.workspace || "").trim(),
  );
  // §31 (revised 2026-07-21): mention-spawned sessions list chronologically in Recent like any
  // other session — the OriginIcon in the row's indicator cluster marks where they came from.
  // The separate collapsed "From Slack" band hid fresh mentions below week-old sessions.
  // A row in the account menu (§26): closes the menu, then runs the destination.
  const appMenuItem = (
    icon: IconName,
    label: string,
    onClick: () => void,
    active?: boolean,
    trailing?: ReactNode,
  ) => (
    <button
      className={
        "w-full flex items-center gap-2.5 px-3 py-1.5 text-[13px] text-left " +
        (active ? "text-ink bg-paper" : "hover:bg-paper")
      }
      onClick={() => {
        setAppMenuOpen(false);
        onClick();
      }}
    >
      <Icon name={icon} size={15} className="shrink-0 text-muted" />
      <span className="flex-1">{label}</span>
      {/* aria-hidden: the badge/shortcut must not leak into the accessible name (the old
          Inbox row's name-includes-the-badge-count nuisance, not repeated). */}
      {trailing != null && <span aria-hidden>{trailing}</span>}
    </button>
  );

  // Display identity for the account row: the cloud profile only carries the email, so the
  // row shows the capitalized local part ("rohit@…" → "Rohit"); the menu header shows it all.
  const accountEmail = cloud?.signed_in ? cloud.account : "";
  const accountName = accountEmail
    ? accountEmail.split("@")[0].replace(/^./, (c) => c.toUpperCase())
    : "";

  // Roll the per-session attention/liveness up to the persona header and the footer Inbox: the
  // accent count bubbles (sum), the liveness dot aggregates (working wins over sleeping).
  const attnByPersona = new Map<string, number>();
  const liveByPersona = new Map<string, "working" | "sleeping">();
  let totalAttention = 0;
  for (const s of props.sessions) {
    if (s.session_id.startsWith("__") || s.archived) continue;
    const a = s.attention || 0;
    if (a > 0) {
      attnByPersona.set(s.agent, (attnByPersona.get(s.agent) || 0) + a);
      totalAttention += a;
    }
    if (s.liveness === "working") liveByPersona.set(s.agent, "working");
    else if (s.liveness === "sleeping" && liveByPersona.get(s.agent) !== "working")
      liveByPersona.set(s.agent, "sleeping");
  }

  // First pending item ever observed → the inbox chip unlocks and stays (§26 sticky unlock).
  useEffect(() => {
    if (totalAttention > 0 && !inboxUnlocked) {
      localStorage.setItem("ocw:inbox-unlocked", "1");
      setInboxUnlocked(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totalAttention]);

  // Body data is keyed to the BROWSED persona (only one body renders at a time).
  // Project-folder pins stay in the project list (sorted to the top of that folder); only
  // workspace-less pins go to the global 已置顶 band.
  const all = props.sessions.filter((s) => s.agent === browseKey && !s.session_id.startsWith("__"));
  // Only PROJECT-SCOPED personas group sessions by project (git-bound Code, project-bound Ops).
  // Scratch/deliverable conversations are orphan (each has its own per-conversation scratch dir),
  // so they list flat. Workspace-aware (not id-aware) — any git/project persona gets Projects.
  const workspaceSurface = isProjectScoped(personaOf(browseKey));
  const mine = all.filter(
    (s) => !s.archived && (!s.pinned || (workspaceSurface && !!(s.workspace || "").trim())),
  );
  const archived = all.filter((s) => s.archived);

  const sortInProject = (a: SessionInfo, b: SessionInfo) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return (b.updated_at || "").localeCompare(a.updated_at || "");
  };

  // Search now lives in the SearchModal (command-palette overlay), so the sidebar lists never filter
  // in place — these stay constant and the `.filter(matches)` / `normalizedQuery ? …` call sites
  // below are intentional no-ops kept to avoid churn.
  const normalizedQuery = "";
  const matches = (_s: SessionInfo) => true;

  // Flat layout: every non-archived real session. Project-bound pins stay in their folder;
  // workspace-less pins stay in the global band (excluded here).
  const recentSessions = [...props.sessions]
    .filter(
      (s) =>
        !s.archived &&
        !s.session_id.startsWith("__") &&
        !(s.pinned && !(s.workspace || "").trim()),
    )
    .filter((s) => personaVisible(s.agent))
    .filter(matches)
    .sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));

  // Flat layout body: group by project directory when any session has a workspace.
  // Pins sort to the top of their own project; they never float above other projects.
  const flatProjectGroups = useMemo(() => {
    const map = new Map<string, SessionInfo[]>();
    const orphan: SessionInfo[] = [];
    for (const s of recentSessions) {
      const ws = (s.workspace || "").trim();
      if (!ws) {
        orphan.push(s);
        continue;
      }
      if (!map.has(ws)) map.set(ws, []);
      map.get(ws)!.push(s);
    }
    for (const list of map.values()) list.sort(sortInProject);
    orphan.sort(sortInProject);
    const order = [...map.keys()].sort((pa, pb) => {
      const ta = map.get(pa)?.[0]?.updated_at || "";
      const tb = map.get(pb)?.[0]?.updated_at || "";
      return tb.localeCompare(ta);
    });
    if (props.workspace && order.includes(props.workspace)) {
      order.splice(order.indexOf(props.workspace), 1);
      order.unshift(props.workspace);
    }
    return { order, map, orphan };
  }, [recentSessions, props.workspace]);

  // Row actions live behind ONE ⋮ kebab per row (FB-011: four hover icons read as clutter) —
  // the menu offers 置顶 · 资源管理器 · 对话管理 · 重命名 · 删除, with the two-step delete
  // confirm kept inside it. Shared by BOTH row styles, so the chronological cardRow offers the
  // same actions as the persona accordion's sessionRow.
  const rowActions = (s: SessionInfo, title: string) => {
    const menuOpen = rowMenu?.id === s.session_id;
    const hasWorkspace = Boolean(s.workspace?.trim());
    const item = (
      testid: string,
      icon: IconName,
      label: string,
      onClick: () => void,
      opts?: { disabled?: boolean; danger?: boolean },
    ) => (
      <button
        className={
          "w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left " +
          (opts?.disabled
            ? "opacity-40 cursor-not-allowed"
            : opts?.danger
              ? "text-danger hover:bg-paper"
              : "hover:bg-paper")
        }
        data-testid={testid}
        role="menuitem"
        disabled={opts?.disabled}
        onClick={() => {
          if (opts?.disabled) return;
          closeRowMenu();
          onClick();
        }}
      >
        <Icon
          name={icon}
          size={13}
          className={"shrink-0 " + (opts?.danger ? "" : "text-muted")}
        />
        <span className="flex-1">{label}</span>
      </button>
    );
    return (
      <span
        // Stay visible while this row's menu is open — the pointer may be on the menu, off the row.
        className={(menuOpen ? "flex" : "hidden group-hover:flex") + " items-center shrink-0"}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          title="会话操作"
          aria-label="会话操作"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          data-testid="row-menu"
          className={
            "w-5 h-5 grid place-items-center rounded hover:bg-paper " +
            (menuOpen ? "text-ink bg-paper" : "text-faint hover:text-ink")
          }
          onClick={(e) => (menuOpen ? closeRowMenu() : openRowMenu(s.session_id, e.currentTarget))}
        >
          {/* Vertical kebab = the horizontal glyph rotated — no extra icon needed. */}
          <Icon name="moreHorizontal" size={14} className="rotate-90" />
        </button>
        {menuOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={closeRowMenu} />
            <div
              className="fixed z-50 min-w-[11.5rem] rounded-xl border border-line bg-panel shadow-xl py-1"
              style={{ top: rowMenu!.top, left: rowMenu!.left }}
              role="menu"
            >
              {item(
                "row-menu-pin",
                "pin",
                s.pinned ? "取消置顶" : "置顶任务",
                () => props.onTogglePin(s.session_id, !s.pinned),
              )}
              {item(
                "row-menu-reveal",
                "folder",
                "打开文件浏览",
                () => {
                  // In-app file browser (Access rail) — not the OS Explorer.
                  if (props.onBrowseFiles && s.workspace?.trim()) {
                    props.onBrowseFiles(s.workspace, {
                      sessionId: s.session_id,
                      workspace: s.workspace,
                      agent: s.agent,
                    });
                    return;
                  }
                  void revealSession(s.session_id, "project", s.workspace).then((r) => {
                    if (!r.ok) window.alert(r.error || "无法打开项目目录");
                  });
                },
                { disabled: !hasWorkspace },
              )}
              {item("row-menu-conversation", "audit", "对话管理", () => {
                // Dialogue log under Hugo state dir (conversations/<id>.jsonl).
                void revealSession(s.session_id, "conversation").then((r) => {
                  if (!r.ok) window.alert(r.error || "无法打开对话目录");
                });
              })}
              {item("row-menu-rename", "pencil", "重命名", () => {
                setEditingId(s.session_id);
                setEditValue(title);
              })}
              {s.archived &&
                item("row-menu-archive", "archive", "取消归档", () =>
                  props.onArchiveSession(s.session_id, false),
                )}
              <div className="h-px bg-line my-1 mx-2" />
              {confirmDelId === s.session_id ? (
                <button
                  title="再点一次以永久删除"
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left font-medium text-danger hover:bg-paper"
                  data-testid="row-menu-delete"
                  role="menuitem"
                  onClick={() => {
                    closeRowMenu();
                    props.onDeleteSession(s.session_id);
                  }}
                >
                  <Icon name="trash" size={13} className="shrink-0" />
                  <span className="flex-1">确认删除？</span>
                </button>
              ) : (
                <button
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left text-danger hover:bg-paper"
                  data-testid="row-menu-delete"
                  role="menuitem"
                  onClick={() => setConfirmDelId(s.session_id)}
                >
                  <Icon name="trash" size={13} className="shrink-0" />
                  <span className="flex-1">删除任务</span>
                </button>
              )}
            </div>
          </>
        )}
      </span>
    );
  };

  // Shared hover / context-menu wiring for session rows: right-click opens the same menu as ⋮
  // (no browser Save/Print/Refresh), hover still shows the preview card.
  const rowHoverHandlers = (s: SessionInfo, title: string, editing: boolean) => ({
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      e.preventDefault();
      e.stopPropagation();
      if (editing) return;
      openRowMenuAt(s.session_id, e.clientX, e.clientY, e.currentTarget);
    },
    onMouseEnter: (e: MouseEvent<HTMLElement>) => {
      if (editing || rowMenu?.id === s.session_id) return;
      scheduleRowPreview(s, title, e.currentTarget);
    },
    onMouseLeave: () => scheduleHideRowPreview(),
  });

  /** XOR toggle model: `open = defaultOpen !== projToggled.has(proj)`. Force desired open states. */
  const setProjectsOpenState = (order: string[], wantOpen: (proj: string) => boolean) => {
    setProjToggled(() => {
      const next = new Set<string>();
      for (const proj of order) {
        const isActive = proj === props.workspace;
        const activeInOrder = !!props.workspace && order.includes(props.workspace);
        const defaultOpen = isActive || (!activeInOrder && proj === order[0]);
        const open = wantOpen(proj);
        // open === defaultOpen XOR has  →  has === (open !== defaultOpen)
        if (open !== defaultOpen) next.add(proj);
      }
      return next;
    });
  };

  const lookupProjectLabel = (path: string): string | undefined => {
    const labels = props.workspaceLabels;
    if (!labels || !path) return undefined;
    if (labels[path]) return labels[path];
    // Slash / case differences between session.workspace and realpath keys.
    const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const want = norm(path);
    for (const [k, v] of Object.entries(labels)) {
      if (norm(k) === want) return v;
    }
    return undefined;
  };

  const projectDisplayName = (path: string) =>
    lookupProjectLabel(path) || baseName(path) || path || "未命名项目";

  const beginRenameProject = (path: string) => {
    closeAllMenus();
    setEditingProject(path);
    setEditProjectValue(projectDisplayName(path));
  };

  const commitRenameProject = () => {
    if (!editingProject) return;
    const path = editingProject;
    const next = editProjectValue.trim();
    const prev = projectDisplayName(path);
    setEditingProject(null);
    // Empty → clear custom label (fall back to folder name). Same name → no-op.
    if (next === prev) return;
    const label = !next || next === baseName(path) ? "" : next;
    props.onRenameProject(path, label);
  };

  /** Inline rename field + 确定 — save is explicit (Enter / 确定), Escape cancels. */
  const projectRenameEditor = () => (
    <>
      <input
        className="flex-1 min-w-0 px-1.5 py-0.5 rounded-md bg-panel border border-accent text-[12.5px] text-ink outline-none"
        value={editProjectValue}
        autoFocus
        data-testid="project-rename-input"
        onClick={(e) => e.stopPropagation()}
        onChange={(e) => setEditProjectValue(e.target.value)}
        onKeyDown={(e) => {
          e.stopPropagation();
          if (e.key === "Enter") {
            e.preventDefault();
            commitRenameProject();
          } else if (e.key === "Escape") {
            e.preventDefault();
            setEditingProject(null);
          }
        }}
      />
      <button
        type="button"
        className="shrink-0 px-1.5 h-5 rounded text-[11px] font-medium text-accent hover:bg-accentSoft"
        title="确定"
        aria-label="确定"
        data-testid="project-rename-confirm"
        onMouseDown={(e) => {
          // Prevent input blur races before click.
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          commitRenameProject();
        }}
      >
        确定
      </button>
    </>
  );

  const openProjectContextMenu = (
    e: MouseEvent<HTMLElement>,
    opts: { path: string; label: string; isOpen: boolean; agent: string; order: string[] },
  ) => {
    e.preventDefault();
    e.stopPropagation();
    hideRowPreview();
    closeRowMenu();
    closeListMenu();
    const { top, left } = placeMenu(e.clientX, e.clientY, 184, 180);
    setProjMenu({ ...opts, top, left });
  };

  const openListContextMenu = (e: MouseEvent, order: string[]) => {
    e.preventDefault();
    e.stopPropagation();
    if (order.length === 0) return;
    hideRowPreview();
    closeRowMenu();
    closeProjMenu();
    const { top, left } = placeMenu(e.clientX, e.clientY, 168, 56);
    setListMenu({ top, left, order });
  };

  // A compact session row (mock §141 grouped/recent rows): one-line title + right-side indicators,
  // with the ⋮ actions kebab revealed on hover. Used in accordion bodies + grouped cards.
  const sessionRow = (s: SessionInfo, opts: { showTime?: boolean } = {}) => {
    const title = s.title || s.session_id;
    const editing = editingId === s.session_id;
    const active = s.session_id === props.activeSession;
    const commitRename = () => {
      const next = editValue.trim();
      if (next && next !== title) props.onRenameSession(s.session_id, next);
      setEditingId(null);
    };
    return (
      <div
        key={s.session_id}
        className={
          "group flex items-center gap-2 px-2 py-1.5 rounded-lg text-left cursor-pointer " +
          (active
            ? "bg-ink/[0.055]"
            : "hover:bg-panel")
        }
        data-testid="session-row"
        onClick={() => {
          if (!editing) props.onSelectSession(s.session_id, s.workspace, s.agent);
        }}
        {...rowHoverHandlers(s, title, editing)}
      >
        {editing ? (
          <input
            className="flex-1 min-w-0 px-1.5 py-0.5 rounded-md bg-panel border border-accent text-[13px] text-ink outline-none"
            value={editValue}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commitRename();
              else if (e.key === "Escape") setEditingId(null);
            }}
          />
        ) : (
          <>
            <span
              className={
                "min-w-0 flex-1 flex items-center gap-1.5 truncate text-[13px] " +
                (active ? "font-medium text-ink" : "text-ink")
              }
            >
              {s.pinned && <Icon name="pin" size={11} className="text-faint shrink-0" />}
              <span className="truncate">{title}</span>
            </span>
            <span
              className={
                "flex items-center gap-1.5 shrink-0 group-hover:hidden" +
                (rowMenu?.id === s.session_id ? " hidden" : "")
              }
            >
              {opts.showTime && compactAge(s.updated_at) && (
                <span className="text-[11px] text-faint tabular-nums">{compactAge(s.updated_at)}</span>
              )}
              <OriginIcon s={s} />
              <LiveDot state={s.liveness} />
              <AttnBadge n={s.attention || 0} />
            </span>
            {rowActions(s, title)}
          </>
        )}
      </div>
    );
  };

  // A single-line card row (mock §141 list-flat, subtitle dropped 2026-07-21): title +
  // right-side indicators, with the ⋮ actions kebab revealed on hover. Shared by the flat
  // layout's Pinned and Recent sections. Personas are disabled for the first release; when
  // they return, surface the persona on hover (e.g. in the row tooltip) — not as a subtitle.
  const cardRow = (s: SessionInfo) => {
    const active = s.session_id === props.activeSession;
    const title = s.title || s.session_id;
    const editing = editingId === s.session_id;
    const commitRename = () => {
      const next = editValue.trim();
      if (next && next !== title) props.onRenameSession(s.session_id, next);
      setEditingId(null);
    };
    return (
      <div
        key={s.session_id}
        className={
          "group w-full flex items-center gap-2.5 px-2 py-2 rounded-lg cursor-pointer text-left " +
          (active
            ? "bg-ink/[0.055]"
            : "hover:bg-paper")
        }
        data-testid="session-row"
        onClick={() => {
          if (!editing) props.onSelectSession(s.session_id, s.workspace, s.agent);
        }}
        {...rowHoverHandlers(s, title, editing)}
      >
        {/* No leading glyph on session rows (Rohit's call 2026-07-07: the per-session icon
            read as noise in both grouped and chronological). */}
        {editing ? (
          <input
            className="flex-1 min-w-0 px-1.5 py-0.5 rounded-md bg-panel border border-accent text-[13px] text-ink outline-none"
            value={editValue}
            autoFocus
            onClick={(e) => e.stopPropagation()}
            onChange={(e) => setEditValue(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") commitRename();
              else if (e.key === "Escape") setEditingId(null);
            }}
          />
        ) : (
          <>
            <span className="min-w-0 flex-1 flex items-center gap-1.5 truncate text-[13px] font-medium">
              {s.pinned && <Icon name="pin" size={11} className="text-faint shrink-0" />}
              <span className="truncate">{title}</span>
            </span>
            <span
              className={
                "flex items-center gap-1.5 shrink-0 group-hover:hidden" +
                (rowMenu?.id === s.session_id ? " hidden" : "")
              }
            >
              <OriginIcon s={s} />
              <ConnectorDot subs={s.subscriptions} />
              <LiveDot state={s.liveness} />
              <AttnBadge n={s.attention || 0} />
            </span>
            {rowActions(s, title)}
          </>
        )}
      </div>
    );
  };

  // The cross-persona Pinned band (manual pins only) — icon-free rows. Appears in BOTH layouts
  // (flat list AND accordion), so it's factored here for reuse.
  const pinnedBand = () =>
    pinnedSessions.length > 0 ? (
      <div>
        <div className="px-1.5 text-[10.5px] uppercase tracking-[0.07em] text-faint font-semibold mb-1">
          已置顶
        </div>
        <div className="space-y-0.5">
          {pinnedSessions.map((s) => cardRow(s))}
        </div>
      </div>
    ) : null;

  // UX-023: the Scheduled band — ONE entry per automation (never per run): name +
  // cadence, with the unseen-runs badge. Runs themselves never enter Recent (run
  // sessions are __run__-prefixed and hidden from the sessions list).
  const scheduledBand = () =>
    automations.length > 0 ? (
      <div data-testid="scheduled-band">
        <div className="px-1.5 text-[10.5px] uppercase tracking-[0.07em] text-faint font-semibold mb-1">
          Scheduled
        </div>
        <div className="space-y-0.5">
          {automations.map((a) => (
            <button
              key={a.id}
              className="w-full flex items-center gap-2 px-1.5 py-1 rounded-lg text-left hover:bg-paper"
              data-testid={`scheduled-${a.id}`}
              title={a.title}
              onClick={() => props.onOpenAutomation(a.id)}
            >
              <div className="flex-1 min-w-0">
                <div className="text-[13px] text-ink truncate">{a.title}</div>
                <div className="text-[11px] text-faint truncate">{a.schedule}</div>
              </div>
              <UnseenBadge n={a.unseen_runs || 0} failed={a.unseen_failed} />
            </button>
          ))}
        </div>
      </div>
    ) : null;

  // RECENT header with the group/filter control (§20) — the group toggle moved off the brand bar.
  // "Group by" flips the persona accordion ↔ chronological list; "按助手筛选" narrows to
  // the checked personas (none checked = all shown).
  const recentHeader = () => {
    const filterPersonaList = (personas || []).filter(
      (p) => (p.enabled && p.surfaced) || agentsWithSessions.has(p.id),
    );
    // Project paths for the blank-area "收起全部" action — flat layout uses workspace groups;
    // grouped layout falls back to every non-empty workspace currently listed.
    const listOrder =
      flatProjectGroups.order.length > 0
        ? flatProjectGroups.order
        : [
            ...new Set(
              props.sessions
                .filter((s) => !s.archived && !s.session_id.startsWith("__") && (s.workspace || "").trim())
                .map((s) => s.workspace.trim()),
            ),
          ];
    return (
    <div
      className="relative flex items-center justify-between px-1.5 mb-1"
      data-testid="recent-header"
      onContextMenu={(e) => openListContextMenu(e, listOrder)}
    >
      <span className="text-[10.5px] uppercase tracking-[0.07em] text-faint font-semibold">
        任务列表
      </span>
      <button
        className="w-6 h-6 grid place-items-center rounded-md text-faint hover:text-ink hover:bg-paper -mr-1"
        title="分组与筛选对话"
        aria-label="分组与筛选对话"
        onClick={() => setGroupMenuOpen((v) => !v)}
      >
        <Icon name="sliders" size={14} />
      </button>
      {groupMenuOpen && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setGroupMenuOpen(false)} />
          <div
            className="absolute right-0 top-7 z-50 w-56 rounded-xl border border-line bg-panel shadow-xl p-1.5"
            role="menu"
            data-testid="group-filter-menu"
          >
            <div className="px-2 pt-1 pb-1 text-[10.5px] uppercase tracking-[0.06em] text-faint font-semibold">
              分组方式
            </div>
            {([["grouped", "按助手"], ["flat", "按时间"]] as ["flat" | "grouped", string][]).map(
              ([key, label]) => (
                <button
                  key={key}
                  className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[13px] text-left hover:bg-paper"
                  onClick={() => setGroupBy(key)}
                >
                  <span className="flex-1">{label}</span>
                  {layout === key && <span className="text-accent text-[12px]">✓</span>}
                </button>
              ),
            )}
            {filterPersonaList.length > 1 && (
              <>
                <div className="my-1 border-t border-line" />
                <div className="px-2 pt-1 pb-1 flex items-center justify-between">
                  <span className="text-[10.5px] uppercase tracking-[0.06em] text-faint font-semibold">
                    按助手筛选
                  </span>
                  {filterPersonas.size > 0 && (
                    <button className="text-[11px] text-accent" onClick={() => setFilterPersonas(new Set())}>
                      清除
                    </button>
                  )}
                </div>
                <div className="max-h-52 overflow-y-auto">
                  {filterPersonaList.map((p) => {
                    const checked = filterPersonas.has(p.id);
                    return (
                      <button
                        key={p.id}
                        className="w-full flex items-center gap-2 px-2 py-1.5 rounded-lg text-[13px] text-left hover:bg-paper"
                        onClick={() => toggleFilterPersona(p.id)}
                      >
                        <span
                          className={
                            "w-3.5 h-3.5 rounded border grid place-items-center shrink-0 text-white " +
                            (checked ? "bg-accent border-accent" : "border-line")
                          }
                        >
                          {checked && <span className="text-[9px] leading-none">✓</span>}
                        </span>
                        <span className="flex-1 truncate">{p.name}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="px-2 pt-1 pb-0.5 text-[11px] text-faint leading-snug">
                  None checked shows all.
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
    );
  };

  // Code/Ops group by project; Chat is a flat recents list.
  const byProject = useMemo(() => {
    const grouped = new Map<string, SessionInfo[]>();
    for (const s of mine) {
      const key = s.workspace || "";
      if (!grouped.has(key)) grouped.set(key, []);
      grouped.get(key)!.push(s);
    }
    for (const list of grouped.values()) list.sort(sortInProject);
    return grouped;
  }, [mine]);

  const filteredByProject = useMemo(() => {
    const grouped = new Map<string, SessionInfo[]>();
    for (const [proj, list] of byProject) grouped.set(proj, list.filter(matches));
    return grouped;
  }, [byProject, normalizedQuery]);

  // Projects are tracked PER SURFACE: a folder appears under Code only if it has Code sessions,
  // under Cowork only if it has Cowork sessions (+ the currently-open folder). No cross-bleed.
  const projectOrder: string[] = [];
  const seen = new Set<string>();
  // Pin the active folder at top only when browsing the active persona (else it belongs elsewhere).
  if (props.workspace && browseKey === props.agent) {
    projectOrder.push(props.workspace);
    seen.add(props.workspace);
  }
  for (const s of mine) {
    if (s.workspace && !seen.has(s.workspace)) {
      seen.add(s.workspace);
      projectOrder.push(s.workspace);
    }
  }

  // Surfaced + enabled personas drive the surface list (default persona first); fall back to the
  // static set until loaded. A persona that has live sessions ALWAYS gets a section, surfaced or
  // not — every session must have a home in the grouped layout (a picker preference can hide the
  // persona from New Session, never orphan its conversations).
  const agentsWithSessions = new Set(
    props.sessions
      .filter((s) => !s.archived && !s.session_id.startsWith("__"))
      .map((s) => s.agent),
  );
  const visibleSurfaces = (
    personas
      ? personas
          .filter((p) => (p.enabled && p.surfaced) || agentsWithSessions.has(p.id))
          .sort((a, b) => Number(b.default) - Number(a.default)) // default leads
          .map(surfaceFromPersona)
      : SURFACES.filter(
          (s) => s.key === "cowork" || props.surfaces[s.key as keyof SurfaceVisibility],
        )
  ).filter((s) => personaVisible(s.key));

  const isCurrent = (key: string) => props.agent === key; // the active session's persona
  const isExpanded = (key: string) => openKey === key; // its body is open
  // Expand ≠ switch: clicking a header only browses (toggles the accordion). The chat area
  // changes only when a session is selected or "新建会话" is clicked.
  const onHeaderClick = (key: string) => setOpenKey((k) => (k === key ? null : key));

  // The expanded body for the active surface: a "新建会话" action, then the project-grouped
  // (or flat) session list, then the archived disclosure.
  const surfaceBody = () => {
    return (
      <div className="space-y-1 px-1.5 pb-2 pt-0.5">
        {/* Body is flush inside the expanded group's fill (provided by the wrapper) so the header +
            its sessions read as one connected block — clear where a group ends and the next begins. */}
        {/* No per-persona "新建会话" here — the top split button's ▾ already starts a session
            in any persona (it was redundant + the mock's grouped cards don't have it). */}
        {workspaceSurface ? (
          <>
            {/* Project directories: collapse/expand, pin stays inside the folder, "+" adds a
                task in that workspace (common pattern in Chinese coding assistants). */}
            <div className="flex items-center justify-between px-1.5 pt-1">
              <span className="text-[10.5px] uppercase tracking-[0.07em] text-faint font-semibold">
                项目
              </span>
              <button
                className="w-5 h-5 grid place-items-center rounded text-faint hover:text-ink hover:bg-panel"
                title="新建项目"
                aria-label="新建项目"
                onClick={() => props.onNewProject(browseKey)}
              >
                <Icon name="folderPlus" size={14} />
              </button>
            </div>
            <div className="space-y-0.5">
              {projectOrder.length === 0 && (
                <div className="px-2 py-1.5 text-[12px] text-faint leading-snug">
                  还没有项目 — 点上方 + 新建一个。
                </div>
              )}
              {projectOrder.map((proj) => {
                const list = filteredByProject.get(proj) || [];
                if (normalizedQuery && list.length === 0) return null;
                const isActive = proj === props.workspace;
                const activeInOrder = !!props.workspace && projectOrder.includes(props.workspace);
                const defaultOpen = isActive || (!activeInOrder && proj === projectOrder[0]);
                const open = !!normalizedQuery || defaultOpen !== projToggled.has(proj);
                const showAll = !!normalizedQuery || projShowAll.has(proj);
                const shown = showAll ? list : list.slice(0, peek);
                const label = projectDisplayName(proj);
                const renaming = editingProject === proj;
                return (
                  <div key={proj || "__empty__"} data-testid="project-folder">
                    <div
                      className={
                        "group/proj flex items-center gap-1 px-1.5 py-1 rounded-lg cursor-pointer select-none hover:bg-panel " +
                        (isActive ? "text-ink" : "text-muted hover:text-ink")
                      }
                      onClick={() => {
                        if (!renaming) setProjToggled((s) => toggleSet(s, proj));
                      }}
                      onContextMenu={(e) =>
                        openProjectContextMenu(e, {
                          path: proj,
                          label,
                          isOpen: open,
                          agent: browseKey,
                          order: projectOrder,
                        })
                      }
                      title={proj}
                    >
                      <Icon
                        name={open ? "chevronDown" : "chevronRight"}
                        size={12}
                        className="text-faint shrink-0"
                      />
                      {renaming ? (
                        projectRenameEditor()
                      ) : (
                        <span
                          className={
                            "truncate min-w-0 flex-1 text-[12.5px] " +
                            (isActive ? "font-semibold" : "font-medium")
                          }
                        >
                          {label}
                        </span>
                      )}
                      {!renaming && (
                      <button
                        className="w-5 h-5 grid place-items-center rounded text-faint hover:text-ink hover:bg-paper shrink-0"
                        title={`在 ${label} 中新建任务`}
                        aria-label={`在 ${label} 中新建任务`}
                        data-testid="project-new-task"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!proj) {
                            props.onNewProject(browseKey);
                            return;
                          }
                          props.onNewSessionInWorkspace(browseKey, proj);
                        }}
                      >
                        <Icon name="plus" size={14} />
                      </button>
                      )}
                    </div>
                    {open &&
                      (list.length > 0 ? (
                        <div className="space-y-0.5 pl-[18px]">
                          {shown.map((s) => sessionRow(s, { showTime: true }))}
                          {!showAll && list.length > peek && (
                            <button
                              className="px-2 py-1 text-[12px] text-faint hover:text-muted"
                              onClick={() => setProjShowAll((s) => toggleSet(s, proj))}
                            >
                              显示更多 ({list.length - peek})
                            </button>
                          )}
                        </div>
                      ) : (
                        <div className="px-2 py-1.5 pl-[18px] text-[12px] text-faint leading-snug">
                          此项目还没有任务。
                        </div>
                      ))}
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div className="space-y-0.5">
            {mine.filter(matches).length === 0 ? (
              <div className="px-2 py-1.5 text-[12px] text-faint leading-snug">
                {normalizedQuery ? "没有匹配的对话。" : "暂无对话。"}
              </div>
            ) : (
              <>
                {(personaShowAll.has(browseKey)
                  ? mine.filter(matches)
                  : mine.filter(matches).slice(0, peek)
                ).map((s) => sessionRow(s))}
                {!personaShowAll.has(browseKey) && mine.filter(matches).length > peek && (
                  <button
                    className="px-2 py-1 text-[12px] text-faint hover:text-muted"
                    onClick={() => setPersonaShowAll((s) => toggleSet(s, browseKey))}
                  >
                    显示更多 ({mine.filter(matches).length - peek})
                  </button>
                )}
              </>
            )}
          </div>
        )}

        {archived.length > 0 && (
          <div className="mt-2 pt-1.5 border-t border-line">
            <button
              className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded text-[12px] text-faint hover:text-muted"
              onClick={() => setShowArchived((v) => !v)}
            >
              <Icon name={showArchived ? "chevronDown" : "chevronRight"} size={13} className="shrink-0" />
              Archived ({archived.length})
            </button>
            {showArchived && (
              <div className="space-y-0.5 mt-0.5">{archived.filter(matches).map((s) => sessionRow(s))}</div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="sidebar flex flex-col min-h-0 bg-panel border-r border-line"
      onMouseLeave={props.onPeekLeave}
    >
      {/* Header: collapse/pin control FIRST + wordmark. The pin sits at the same screen position
          as the collapsed reveal button (see .nav-pin-btn / .nav-reveal-btn in styles.css), so
          hovering the reveal peeks the nav and the pin lands right under the cursor — no travel.
          data-tauri-drag-region drags the window; on desktop the row clears the traffic lights. */}
      <div className="brand px-3.5 pt-2.5 pb-2 flex items-center gap-2" data-tauri-drag-region>
        {/* Collapse (dock) / pin the sidebar. ⌘B mirrors this. */}
        {props.onCollapse && (
          <button
            className="nav-pin-btn w-7 h-7 grid place-items-center rounded-md text-faint hover:text-ink hover:bg-paper shrink-0"
            title={props.collapsed ? "Dock sidebar (⌘B)" : "Collapse sidebar (⌘B)"}
            aria-label={props.collapsed ? "Dock sidebar" : "Collapse sidebar"}
            onClick={props.onCollapse}
          >
            <Icon name="sidebar" size={16} />
          </button>
        )}
        <div className="brand-wordmark text-[15px]">Hugo<span className="beta-tag">BETA</span></div>
      </div>

      {/* 新建会话: split button — primary starts the last-used persona; ▾ picks a specific one. */}
      <NewSessionSplit
        personas={personas}
        current={props.agent}
        onNew={props.onNewSession}
        onManage={props.onManagePersonas}
      />

      {/* Search: a borderless nav-style entry (not a boxed input) that opens the command-palette
          SearchModal over the whole app. Matches the bottom-nav rows to reduce the boxy look. */}
      <div className="px-2.5 mt-1">
        <button
          className="w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] text-left text-muted hover:bg-paper hover:text-ink"
          onClick={() => setSearchModalOpen(true)}
        >
          <Icon name="search" size={15} className="shrink-0" /> 搜索
        </button>
      </div>

      {/* Automations: a first-class nav row (UX-023) — the account menu keeps its entry.
          The badge is the cross-automation unseen-run total. */}
      <div className="px-2.5 mt-1">
        <button
          className={
            "w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-[13px] text-left hover:bg-paper hover:text-ink " +
            (props.scheduledActive ? "text-ink bg-paper" : "text-muted")
          }
          data-testid="nav-automations"
          onClick={props.onOpenScheduled}
        >
          <Icon name="clock" size={15} className="shrink-0" />
          <span className="flex-1">自动化</span>
        </button>
      </div>

      {/* Scroll area: Pinned band + the RECENT header (with group/filter control), then the body —
          grouped (per-persona accordion) or flat (chronological list). */}
      <div
        className="flex-1 overflow-y-auto px-2.5 mt-3 pb-2"
        onContextMenu={(e) => {
          // Suppress browser Save/Print/Refresh on empty chrome; task/project rows stopPropagation.
          e.preventDefault();
          const order =
            flatProjectGroups.order.length > 0
              ? flatProjectGroups.order
              : [
                  ...new Set(
                    props.sessions
                      .filter(
                        (s) =>
                          !s.archived &&
                          !s.session_id.startsWith("__") &&
                          (s.workspace || "").trim(),
                      )
                      .map((s) => s.workspace.trim()),
                  ),
                ];
          if (order.length > 0) openListContextMenu(e, order);
        }}
      >
        <div className="space-y-4">
          {pinnedBand()}
          {scheduledBand()}
          <div>
            {recentHeader()}
            {layout === "grouped" ? (
            <div className="space-y-1.5">
              {visibleSurfaces.map((s) => {
                const expanded = isExpanded(s.key);
                return (
                  // When expanded, the wrapper carries the recessed fill so the header sits INSIDE
                  // the block with its sessions (one connected group). Collapsed = a plain row.
                  <div
                    key={s.key}
                    className={expanded ? "rounded-xl bg-paper/70 overflow-hidden" : ""}
                  >
                    <div
                      className={
                        "flex items-center gap-2.5 px-2 py-2 cursor-pointer select-none " +
                        (expanded
                          ? ""
                          : isCurrent(s.key)
                            ? "rounded-lg bg-paper"
                            : "rounded-lg hover:bg-paper")
                      }
                      onClick={() => onHeaderClick(s.key)}
                    >
                      <span
                        className={
                          "min-w-0 flex-1 truncate text-[13px] " +
                          (isCurrent(s.key) ? "font-semibold text-ink" : "font-medium text-ink")
                        }
                      >
                        {s.label}
                      </span>
                      <LiveDot state={liveByPersona.get(s.key)} />
                      <AttnBadge n={attnByPersona.get(s.key) || 0} />
                      {/* Persona configuration moved to Settings ▸ Personas (Rohit's call
                          2026-07-07) — the per-group gear read as clutter here. */}
                      <Icon
                        name={expanded ? "chevronDown" : "chevronRight"}
                        size={15}
                        className="text-faint shrink-0"
                      />
                    </div>
                    {expanded && surfaceBody()}
                  </div>
                );
              })}
            </div>
            ) : (
            <div className="space-y-0.5">
              {recentSessions.length === 0 ? (
                <div className="px-2 py-1.5 text-[12px] text-faint leading-snug">
                  {normalizedQuery ? "没有匹配的对话。" : "暂无对话。"}
                </div>
              ) : flatProjectGroups.order.length > 0 ? (
                <>
                  {flatProjectGroups.order.map((proj) => {
                    const list = flatProjectGroups.map.get(proj) || [];
                    const isActive = proj === props.workspace;
                    const activeInOrder =
                      !!props.workspace && flatProjectGroups.order.includes(props.workspace);
                    const defaultOpen =
                      isActive || (!activeInOrder && proj === flatProjectGroups.order[0]);
                    const open = defaultOpen !== projToggled.has(proj);
                    const showAll = projShowAll.has(proj);
                    const shown = showAll ? list : list.slice(0, peek);
                    const label = projectDisplayName(proj);
                    const renaming = editingProject === proj;
                    const agentForNew =
                      list.find((s) => s.agent === props.agent)?.agent ||
                      list[0]?.agent ||
                      "code";
                    return (
                      <div key={proj} data-testid="project-folder">
                        <div
                          className={
                            "flex items-center gap-1 px-1.5 py-1 rounded-lg cursor-pointer select-none hover:bg-paper " +
                            (isActive ? "text-ink" : "text-muted hover:text-ink")
                          }
                          onClick={() => {
                            if (!renaming) setProjToggled((s) => toggleSet(s, proj));
                          }}
                          onContextMenu={(e) =>
                            openProjectContextMenu(e, {
                              path: proj,
                              label,
                              isOpen: open,
                              agent: agentForNew,
                              order: flatProjectGroups.order,
                            })
                          }
                          title={proj}
                        >
                          <Icon
                            name={open ? "chevronDown" : "chevronRight"}
                            size={12}
                            className="text-faint shrink-0"
                          />
                          {renaming ? (
                            projectRenameEditor()
                          ) : (
                            <span
                              className={
                                "truncate min-w-0 flex-1 text-[12.5px] " +
                                (isActive ? "font-semibold" : "font-medium")
                              }
                            >
                              {label}
                            </span>
                          )}
                          {!renaming && (
                          <button
                            className="w-5 h-5 grid place-items-center rounded text-faint hover:text-ink hover:bg-panel shrink-0"
                            title={`在 ${label} 中新建任务`}
                            aria-label={`在 ${label} 中新建任务`}
                            data-testid="project-new-task"
                            onClick={(e) => {
                              e.stopPropagation();
                              props.onNewSessionInWorkspace(agentForNew, proj);
                            }}
                          >
                            <Icon name="plus" size={14} />
                          </button>
                          )}
                        </div>
                        {open && (
                          <div className="space-y-0.5 pl-[18px]">
                            {shown.map((s) => cardRow(s))}
                            {!showAll && list.length > peek && (
                              <button
                                className="px-2 py-1 text-[12px] text-faint hover:text-muted"
                                onClick={() => setProjShowAll((s) => toggleSet(s, proj))}
                              >
                                显示更多 ({list.length - peek})
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                  {flatProjectGroups.orphan.length > 0 && (
                    <div className="mt-2 pt-1.5 border-t border-line space-y-0.5">
                      <div className="px-1.5 text-[10.5px] uppercase tracking-[0.07em] text-faint font-semibold mb-1">
                        其他
                      </div>
                      {(recentExpanded
                        ? flatProjectGroups.orphan
                        : flatProjectGroups.orphan.slice(0, RECENT_PEEK)
                      ).map((s) => cardRow(s))}
                      {flatProjectGroups.orphan.length > RECENT_PEEK && (
                        <button
                          className="w-full text-left px-2 py-1.5 text-[12px] text-muted hover:text-ink"
                          onClick={() => setRecentExpanded((v) => !v)}
                        >
                          {recentExpanded
                            ? "收起"
                            : `显示更多（${flatProjectGroups.orphan.length - RECENT_PEEK}）`}
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <>
                  {(recentExpanded
                    ? recentSessions
                    : recentSessions.slice(0, RECENT_PEEK)
                  ).map((s) => cardRow(s))}
                  {recentSessions.length > RECENT_PEEK && (
                    <button
                      className="w-full text-left px-2 py-1.5 text-[12px] text-muted hover:text-ink"
                      onClick={() => setRecentExpanded((v) => !v)}
                    >
                      {recentExpanded
                        ? "收起"
                        : `显示更多（${recentSessions.length - RECENT_PEEK}）`}
                    </button>
                  )}
                </>
              )}
            </div>
            )}
          </div>
        </div>
      </div>

      {/* Bottom (§26): exactly ONE row — the account anchor. The inbox chip on it is
          state-driven with a sticky unlock (quiet when empty, accent + count when pending);
          everything else lives in the account menu, which ALWAYS lists Inbox + Connectors. */}
      <div className="px-2.5 py-2 border-t border-line">
        <div className="relative">
          {appMenuOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setAppMenuOpen(false)} />
              <div
                className="absolute z-40 bottom-full left-0 right-0 mb-1 rounded-xl border border-line bg-panel shadow-2xl py-1"
                data-testid="account-menu"
                role="menu"
              >
                {cloud?.signed_in ? (
                  <div
                    className="px-3 py-1.5 mb-1 text-[11px] text-faint truncate border-b border-line"
                    title={`${accountEmail} · Hugo Cloud`}
                  >
                    {accountEmail} · Hugo Cloud
                  </div>
                ) : (
                  <>
                    <div className="px-3 py-1.5 text-[11px] text-faint border-b border-line">
                      Not signed in — one-click connections need Hugo Cloud
                    </div>
                    <button
                      className="w-full flex items-center gap-2.5 px-3 py-1.5 mb-1 text-[13px] text-left text-accent hover:bg-paper"
                      data-testid="account-sign-in"
                      onClick={async () => {
                        setAppMenuOpen(false);
                        // Opens the system browser server-side; completion lands out-of-band,
                        // so poll until it flips (refocusing the window also refetches).
                        await cloudLogin().catch(() => {});
                        waitForCloudSignIn((s) => {
                          if (s) setCloud(s);
                          // Other always-mounted consumers (Settings' telemetry card,
                          // connector panes) refetch on this.
                          if (s?.signed_in) announceCloudChanged();
                        });
                      }}
                    >
                      <Icon name="plug" size={15} className="shrink-0" /> 登录 Hugo Cloud
                    </button>
                  </>
                )}
                {appMenuItem(
                  "inbox",
                  "收件箱",
                  props.onOpenInbox,
                  props.inboxActive,
                  <AttnBadge n={totalAttention} />,
                )}
                {appMenuItem("plug", "连接器", props.onOpenIntegrations, props.integrationsActive)}
                <div className="h-px bg-line my-1 mx-2" />
                {appMenuItem(
                  "gear",
                  "设置",
                  props.onManage,
                  false,
                  <span className="text-[11px] text-faint">⌘ ,</span>,
                )}
                {appMenuItem("clock", "自动化", props.onOpenScheduled, props.scheduledActive)}
                {appMenuItem("audit", "活动", props.onOpenAudit, props.auditActive)}
                {cloud?.signed_in && (
                  <>
                    <div className="h-px bg-line my-1 mx-2" />
                    {appMenuItem("signOut", "退出登录", async () => {
                      await cloudLogout().catch(() => {});
                      announceCloudChanged();
                    })}
                  </>
                )}
              </div>
            </>
          )}

          <button
            className={
              "w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-[13px] text-left " +
              (appMenuOpen ? "bg-paper text-ink" : "hover:bg-paper")
            }
            data-testid="account-row"
            onClick={() => {
              if (!appMenuOpen) refreshCloud();
              setAppMenuOpen((v) => !v);
            }}
            aria-haspopup="menu"
            aria-expanded={appMenuOpen}
            aria-label={cloud?.signed_in ? `Account: ${accountEmail}` : "Account: not signed in"}
          >
            <span
              className={
                "w-6 h-6 rounded-full grid place-items-center text-[10.5px] font-semibold shrink-0 " +
                (cloud?.signed_in
                  ? "bg-accentSoft text-accent"
                  : "bg-paper text-faint border border-line")
              }
              aria-hidden
            >
              {cloud?.signed_in ? accountName.slice(0, 1).toUpperCase() : "?"}
            </span>
            <span className={"truncate " + (cloud?.signed_in ? "" : "text-muted")}>
              {cloud?.signed_in ? accountName : "Not signed in"}
            </span>
            {cloud?.signed_in && (
              <span
                className="w-[7px] h-[7px] rounded-full bg-ok shrink-0"
                title="Signed in to Hugo Cloud"
                aria-hidden
              />
            )}
            <span className="flex-1" />
            {inboxUnlocked && (
              <span
                className={
                  "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11.5px] shrink-0 cursor-pointer " +
                  (totalAttention > 0
                    ? "bg-accentSoft text-accent font-semibold"
                    : "text-faint hover:text-ink")
                }
                data-testid="inbox-chip"
                role="button"
                aria-label={
                  totalAttention > 0 ? `收件箱 — ${totalAttention} 项待处理` : "收件箱"
                }
                title={totalAttention > 0 ? `收件箱 — ${totalAttention} 项待处理` : "收件箱"}
                onClick={(e) => {
                  // The chip goes STRAIGHT to Inbox — the menu is the row's target, not the chip's.
                  e.stopPropagation();
                  setAppMenuOpen(false);
                  props.onOpenInbox();
                }}
              >
                <Icon name="inbox" size={13} />
                {totalAttention > 0 ? totalAttention : null}
              </span>
            )}
            <Icon
              name="chevronDown"
              size={14}
              className={"text-faint shrink-0 transition-transform " + (appMenuOpen ? "" : "rotate-180")}
            />
          </button>
        </div>
      </div>

      {searchModalOpen && (
        <SearchModal
          sessions={props.sessions}
          personas={personas ?? undefined}
          onSelect={(id, ws, ag) => {
            setSearchModalOpen(false);
            props.onSelectSession(id, ws, ag);
          }}
          onClose={() => setSearchModalOpen(false)}
        />
      )}

      {/* Session-row hover preview — fixed to the right of the hovered row (caret on the left).
          Pin on the left is interactive, so the card accepts pointer events; leave is delayed
          so the cursor can travel from the row into the card. */}
      {rowPreview && !rowMenu && (
        <div
          className="fixed z-50"
          style={{ top: rowPreview.top, left: rowPreview.left }}
          data-testid="session-row-preview"
          role="tooltip"
          onMouseEnter={clearPreviewHideTimer}
          onMouseLeave={scheduleHideRowPreview}
        >
          <div className="relative max-w-[300px] rounded-xl border border-line bg-panel shadow-xl pl-2 pr-3.5 py-3">
            <span
              className="absolute top-1/2 -left-[6px] -translate-y-1/2 w-0 h-0 border-y-[6px] border-y-transparent border-r-[6px] border-r-panel"
              aria-hidden
            />
            <span
              className="absolute top-1/2 -left-[7px] -translate-y-1/2 w-0 h-0 border-y-[7px] border-y-transparent border-r-[7px] border-r-line"
              aria-hidden
            />
            <div className="flex items-start gap-1.5">
              <button
                type="button"
                className={
                  "mt-0.5 w-7 h-7 grid place-items-center rounded-lg shrink-0 " +
                  (rowPreview.pinned
                    ? "text-ink bg-paper"
                    : "text-faint hover:text-ink hover:bg-paper")
                }
                data-testid="session-row-preview-pin"
                title={rowPreview.pinned ? "取消置顶" : "置顶任务"}
                aria-label={rowPreview.pinned ? "取消置顶" : "置顶任务"}
                aria-pressed={rowPreview.pinned}
                onClick={(e) => {
                  e.stopPropagation();
                  const next = !rowPreview.pinned;
                  props.onTogglePin(rowPreview.id, next);
                  setRowPreview((cur) => (cur ? { ...cur, pinned: next } : cur));
                }}
              >
                <Icon name="pin" size={14} />
              </button>
              <div className="min-w-0 flex-1 pt-0.5">
                <div className="text-[13px] font-medium text-ink leading-snug mb-2.5 break-words">
                  {rowPreview.title}
                </div>
                <div className="flex items-center gap-2 text-[12px] text-muted mb-1.5 min-w-0">
                  {rowPreview.origin === "slack" ? (
                    <>
                      <ConnectorIcon
                        connector={{ logo: "slack", brand_color: "#611f69" }}
                        size={13}
                      />
                      <span className="truncate">{rowPreview.originLabel || "Slack"}</span>
                    </>
                  ) : (
                    <>
                      <Icon name="monitor" size={13} className="shrink-0 text-faint" />
                      <span className="truncate">本地任务</span>
                    </>
                  )}
                </div>
                {rowPreview.workspace.trim() ? (
                  <div className="flex items-center gap-2 text-[12px] text-muted mb-1.5 min-w-0">
                    <Icon name="folder" size={13} className="shrink-0 text-faint" />
                    <span className="truncate" title={rowPreview.workspace}>
                      {rowPreview.workspace}
                    </span>
                  </div>
                ) : null}
                {previewUpdatedAt(rowPreview.updatedAt) ? (
                  <div className="flex items-center gap-2 text-[12px] text-muted min-w-0">
                    <Icon name="clock" size={13} className="shrink-0 text-faint" />
                    <span className="truncate">更新于 {previewUpdatedAt(rowPreview.updatedAt)}</span>
                  </div>
                ) : null}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Project-folder right-click menu — project-level only (complements task ⋮). */}
      {projMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={closeProjMenu} />
          <div
            className="fixed z-50 min-w-[11.5rem] rounded-xl border border-line bg-panel shadow-xl py-1"
            style={{ top: projMenu.top, left: projMenu.left }}
            role="menu"
            data-testid="project-context-menu"
          >
            <button
              className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left hover:bg-paper"
              role="menuitem"
              data-testid="project-menu-toggle"
              onClick={() => {
                setProjToggled((s) => toggleSet(s, projMenu.path));
                closeProjMenu();
              }}
            >
              <Icon
                name={projMenu.isOpen ? "chevronRight" : "chevronDown"}
                size={13}
                className="shrink-0 text-muted"
              />
              <span className="flex-1">{projMenu.isOpen ? "收起项目" : "展开项目"}</span>
            </button>
            <button
              className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left hover:bg-paper"
              role="menuitem"
              data-testid="project-menu-new-task"
              onClick={() => {
                closeProjMenu();
                if (!projMenu.path) props.onNewProject(projMenu.agent);
                else props.onNewSessionInWorkspace(projMenu.agent, projMenu.path);
              }}
            >
              <Icon name="plus" size={13} className="shrink-0 text-muted" />
              <span className="flex-1">在此项目新建任务</span>
            </button>
            <button
              className={
                "w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left hover:bg-paper " +
                (!projMenu.path ? "opacity-40 cursor-not-allowed" : "")
              }
              role="menuitem"
              data-testid="project-menu-rename"
              disabled={!projMenu.path}
              onClick={() => {
                if (!projMenu.path) return;
                beginRenameProject(projMenu.path);
              }}
            >
              <Icon name="pencil" size={13} className="shrink-0 text-muted" />
              <span className="flex-1">重命名项目</span>
            </button>
            <button
              className={
                "w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left hover:bg-paper " +
                (!projMenu.path ? "opacity-40 cursor-not-allowed" : "")
              }
              role="menuitem"
              data-testid="project-menu-reveal"
              disabled={!projMenu.path}
              onClick={() => {
                if (!projMenu.path) return;
                closeProjMenu();
                if (props.onBrowseFiles) {
                  props.onBrowseFiles(projMenu.path);
                  return;
                }
                void revealFolder(projMenu.path).then((r) => {
                  if (!r.ok) window.alert(r.error || "无法打开项目目录");
                });
              }}
            >
              <Icon name="folder" size={13} className="shrink-0 text-muted" />
              <span className="flex-1">打开文件浏览</span>
            </button>
            {projMenu.order.length > 1 && (
              <>
                <div className="h-px bg-line my-1 mx-2" />
                <button
                  className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left hover:bg-paper"
                  role="menuitem"
                  data-testid="project-menu-collapse-others"
                  onClick={() => {
                    const keep = projMenu.path;
                    setProjectsOpenState(projMenu.order, (p) => p === keep);
                    closeProjMenu();
                  }}
                >
                  <Icon name="panelClose" size={13} className="shrink-0 text-muted" />
                  <span className="flex-1">收起其他项目</span>
                </button>
              </>
            )}
          </div>
        </>
      )}

      {/* Blank / header right-click — only collapse-all (no browser Save/Print/Refresh). */}
      {listMenu && (
        <>
          <div className="fixed inset-0 z-40" onClick={closeListMenu} />
          <div
            className="fixed z-50 min-w-[10.5rem] rounded-xl border border-line bg-panel shadow-xl py-1"
            style={{ top: listMenu.top, left: listMenu.left }}
            role="menu"
            data-testid="list-context-menu"
          >
            <button
              className="w-full flex items-center gap-2 px-2.5 py-1.5 text-[12.5px] text-left hover:bg-paper"
              role="menuitem"
              data-testid="list-menu-collapse-all"
              onClick={() => {
                setProjectsOpenState(listMenu.order, () => false);
                closeListMenu();
              }}
            >
              <Icon name="panelClose" size={13} className="shrink-0 text-muted" />
              <span className="flex-1">收起全部项目</span>
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// New-session split button (§8): the primary action starts a session with the last-used persona
// (`current`); the ▾ opens a menu of the enabled personas (from /v1/personas) plus a "Manage
// personas…" entry. A plain custom split control — the pill-shaped Dropdown doesn't fit this shape.
function NewSessionSplit({
  personas,
  current,
  onNew,
  onManage,
}: {
  personas: Persona[] | null;
  current: string;
  onNew: (agent: string) => void;
  onManage: () => void;
}) {
  const [open, setOpen] = useState(false);
  const enabled = (personas || []).filter((p) => p.enabled);
  // With a single enabled persona there is nothing to pick — the split collapses to a plain
  // button (owner ask 2026-07-09). `personas === null` (still loading) keeps the split so the
  // control doesn't visibly change shape once the list arrives with 2+.
  const solo = personas !== null && enabled.length <= 1;
  return (
    <div className="px-3 pt-2 relative">
      <div className="flex">
        <button
          className={
            "newsplit-primary flex-1 text-left px-3 py-2 bg-accent text-white text-[13px] font-medium hover:opacity-95 flex items-center gap-2 " +
            (solo ? "rounded-lg" : "rounded-l-lg")
          }
          onClick={() => onNew(solo && enabled.length === 1 ? enabled[0].id : current)}
        >
          <Icon name="plus" size={15} className="shrink-0" /> 新建会话
        </button>
        {!solo && (
          <button
            className="px-2.5 rounded-r-lg bg-accent text-white border-l border-white/25 hover:opacity-95 flex items-center"
            title="Start with a specific persona"
            aria-label="Choose a persona"
            onClick={() => setOpen((v) => !v)}
          >
            <Icon name="chevronDown" size={13} />
          </button>
        )}
      </div>
      {open && (
        <>
          <div className="fixed inset-0 z-20" onClick={() => setOpen(false)} />
          <div className="newsplit-menu absolute left-3 right-3 mt-1 z-30 bg-panel border border-line rounded-xl2 shadow-xl p-1">
            <div className="px-2 py-1 text-[10.5px] uppercase tracking-[0.06em] text-faint font-semibold">
              Start a session as
            </div>
            {enabled.map((p) => (
              <button
                key={p.id}
                className="w-full flex items-center gap-2.5 px-2 py-1.5 rounded-lg hover:bg-paper text-left"
                onClick={() => {
                  setOpen(false);
                  onNew(p.id);
                }}
              >
                <span className="w-6 h-6 rounded-md bg-paper border border-line grid place-items-center text-muted shrink-0">
                  <PersonaGlyph icon={p.icon} family={p.family} size={12} />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium truncate">
                    {shortPersonaName(p.name, p.id)}
                  </span>
                  {p.tagline && (
                    <span className="block text-[11px] text-muted truncate">{p.tagline}</span>
                  )}
                </span>
              </button>
            ))}
            {showPersonas() && (
              <div className="border-t border-line mt-1 pt-1">
                <button
                  className="w-full px-2 py-1.5 rounded-lg hover:bg-paper text-left text-[12.5px] text-muted"
                  onClick={() => {
                    setOpen(false);
                    onManage();
                  }}
                >
                  管理角色…
                </button>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
