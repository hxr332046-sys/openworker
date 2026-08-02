import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Sidebar } from "./Sidebar";
import type { SessionInfo } from "../types";

// Hermetic fetch stub routing by URL substring + method; records calls for POST assertions.
type Call = { url: string; method: string; body: any };

function stubFetch(routes: { match: string; method?: string; json: any }[]) {
  const calls: Call[] = [];
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = (init?.method || "GET").toUpperCase();
    calls.push({ url, method, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    for (const r of routes) {
      if (url.includes(r.match) && (!r.method || r.method === method)) {
        return { ok: true, json: async () => r.json } as Response;
      }
    }
    return { ok: true, json: async () => ({}) } as Response;
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

const PERSONAS = {
  personas: [
    { id: "cowork", name: "Hugo", icon: "cowork", tagline: "general assistant", family: "knowledge", enabled: true, surfaced: true, default: true },
    { id: "ops", name: "Ops", icon: "ops", tagline: "incidents, runbooks", family: "code", enabled: true, surfaced: true, default: false },
    { id: "code", name: "Code", icon: "code", tagline: "repository work", family: "code", enabled: true, surfaced: true, default: false },
    { id: "secret", name: "Disabled One", icon: "cowork", tagline: "off", family: "knowledge", enabled: false, surfaced: false, default: false },
  ],
};

const SESSIONS: SessionInfo[] = [
  { session_id: "s-ops-1", title: "incident watch", workspace: "/w", agent: "ops", model: "m", mode: "interactive", updated_at: "2026-06-29", messages: 2 },
  { session_id: "s-cowork-1", title: "hi there", workspace: "", agent: "cowork", model: "m", mode: "interactive", updated_at: "2026-06-29", messages: 1 },
];

const baseProps = {
  agent: "cowork",
  workspace: "",
  surfaces: { cowork: true, chat: false, code: false },
  sessions: SESSIONS,
  projects: [],
  activeSession: "s-cowork-1",
  onSwitchAgent: vi.fn(),
  onNewSession: vi.fn(),
  onNewSessionInWorkspace: vi.fn(),
  onSelectSession: vi.fn(),
  onNewProject: vi.fn(),
  onRenameSession: vi.fn(),
  onRenameProject: vi.fn(),
  onDeleteSession: vi.fn(),
  onArchiveSession: vi.fn(),
  onTogglePin: vi.fn(),
  onManage: vi.fn(),
  onOpenPersona: vi.fn(),
  onManagePersonas: vi.fn(),
  onOpenScheduled: vi.fn(),
  onOpenAutomation: vi.fn(),
  onOpenIntegrations: vi.fn(),
  onOpenAudit: vi.fn(),
  onOpenInbox: vi.fn(),
  scheduledActive: false,
  integrationsActive: false,
  auditActive: false,
  inboxActive: false,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("Sidebar group/filter control", () => {
  it("choosing Persona persists via setNavLayout and switches to the per-persona accordion", async () => {
    const calls = stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
      { match: "/v1/settings/nav-layout", method: "POST", json: { ok: true, nav_layout: "grouped" } },
    ]);
    render(<Sidebar {...baseProps} />);

    // personas load drives the surfaces; the RECENT header's group/filter control is always present.
    const control = await screen.findByLabelText("分组与筛选对话");

    // Open the popover and choose "分组方式 → 按助手".
    fireEvent.click(control);
    fireEvent.click(await screen.findByText("按助手"));

    // POSTs the new layout pref.
    await waitFor(() => {
      const post = calls.find((c) => c.method === "POST" && c.url.includes("/v1/settings/nav-layout"));
      expect(post).toBeTruthy();
      expect(post!.body).toMatchObject({ nav_layout: "grouped" });
    });

    // Close the popover (it stays open so you can group AND filter in one visit) before asserting
    // the accordion — otherwise "Ops" also matches the filter-by-hugo checkbox.
    fireEvent.click(control);

    // Grouped view = the per-persona accordion. The Ops header appears; expanding it lists its
    // session. (Persona configuration moved to Settings ▸ Personas, so there is no header gear.)
    const opsHeader = await screen.findByText("运维");
    fireEvent.click(opsHeader);
    expect(screen.getByText("incident watch")).toBeTruthy();
    expect(screen.queryByTitle("About the Ops persona")).toBeNull();
  });
});

describe("Chronological list row actions (⋮ menu)", () => {
  // The Recent list sorts by updated_at desc with store order breaking ties, so index 0 = s-ops-1.
  const openOpsMenu = () => fireEvent.click(screen.getAllByTestId("row-menu")[0]);

  it("pin / reveal / conversation / rename / two-step delete all live behind the row's single kebab", async () => {
    const calls = stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
      { match: "/reveal", method: "POST", json: { ok: true } },
    ]);
    render(<Sidebar {...baseProps} />);
    await screen.findByText("incident watch"); // flat Recent list rendered

    // Pin (unpinned session → 置顶任务).
    openOpsMenu();
    expect(screen.getByTestId("row-menu-pin").textContent).toContain("置顶任务");
    fireEvent.click(screen.getByTestId("row-menu-pin"));
    expect(baseProps.onTogglePin).toHaveBeenCalledWith("s-ops-1", true);

    // Bound project directory: falls back to OS reveal when onBrowseFiles is absent.
    openOpsMenu();
    expect(screen.getByTestId("row-menu-reveal").textContent).toContain("打开文件浏览");
    fireEvent.click(screen.getByTestId("row-menu-reveal"));
    await waitFor(() => {
      const post = calls.find(
        (c) => c.method === "POST" && c.url.includes("/v1/sessions/s-ops-1/reveal"),
      );
      expect(post).toBeTruthy();
      expect(post!.body).toMatchObject({ target: "project" });
    });

    // Dialogue-log directory in OS file manager.
    openOpsMenu();
    expect(screen.getByTestId("row-menu-conversation").textContent).toContain("对话管理");
    fireEvent.click(screen.getByTestId("row-menu-conversation"));
    await waitFor(() => {
      const posts = calls.filter(
        (c) => c.method === "POST" && c.url.includes("/v1/sessions/s-ops-1/reveal"),
      );
      expect(posts.some((p) => p.body?.target === "conversation")).toBe(true);
    });

    // Rename: menu item → inline input → Enter commits.
    openOpsMenu();
    fireEvent.click(screen.getByTestId("row-menu-rename"));
    const input = screen.getByDisplayValue("incident watch");
    fireEvent.change(input, { target: { value: "war room" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(baseProps.onRenameSession).toHaveBeenCalledWith("s-ops-1", "war room");

    // Delete is two-step: first click arms ("确认删除？"), the second deletes.
    openOpsMenu();
    expect(screen.getByTestId("row-menu-delete").textContent).toContain("删除任务");
    fireEvent.click(screen.getByTestId("row-menu-delete"));
    expect(baseProps.onDeleteSession).not.toHaveBeenCalled();
    expect(screen.getByTestId("row-menu-delete").textContent).toContain("确认删除？");
    fireEvent.click(screen.getByTestId("row-menu-delete"));
    expect(baseProps.onDeleteSession).toHaveBeenCalledWith("s-ops-1");
  });

  it("the kebab and its menu never select the row; Escape closes the menu", async () => {
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    render(<Sidebar {...baseProps} />);
    await screen.findByText("incident watch");

    openOpsMenu();
    fireEvent.click(screen.getByTestId("row-menu-pin"));
    expect(baseProps.onSelectSession).not.toHaveBeenCalled();

    openOpsMenu();
    expect(screen.getByTestId("row-menu-rename")).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("row-menu-rename")).toBeNull();
  });

  it("打开文件浏览 calls onBrowseFiles with the session workspace (in-app, not OS reveal)", async () => {
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    const onBrowseFiles = vi.fn();
    render(<Sidebar {...baseProps} onBrowseFiles={onBrowseFiles} />);
    await screen.findByText("incident watch");
    openOpsMenu();
    fireEvent.click(screen.getByTestId("row-menu-reveal"));
    expect(onBrowseFiles).toHaveBeenCalledWith(
      "/w",
      expect.objectContaining({ sessionId: "s-ops-1", workspace: "/w", agent: "ops" }),
    );
  });

  it("right-click opens the same task menu as ⋮ (no browser Save/Print/Refresh)", async () => {
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    render(<Sidebar {...baseProps} />);
    const title = await screen.findByText("incident watch");
    const row = title.closest('[data-testid="session-row"]') as HTMLElement;

    // Native Refresh/Save/Print menu must not appear — preventDefault on contextmenu.
    expect(fireEvent.contextMenu(row)).toBe(false);
    // Same actions as the row ⋮ menu.
    expect(screen.getByTestId("row-menu-pin").textContent).toContain("置顶任务");
    expect(screen.getByTestId("row-menu-conversation").textContent).toContain("对话管理");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByTestId("row-menu-pin")).toBeNull();

    vi.useFakeTimers();
    fireEvent.mouseEnter(row);
    expect(screen.queryByTestId("session-row-preview")).toBeNull();
    await vi.advanceTimersByTimeAsync(300);
    const tip = screen.getByTestId("session-row-preview");
    expect(tip.textContent).toContain("incident watch");
    expect(tip.textContent).toContain("本地任务");
    expect(tip.textContent).toContain("/w");
    expect(tip.textContent).toContain("更新于");

    // Pin control on the left of the preview.
    fireEvent.click(screen.getByTestId("session-row-preview-pin"));
    expect(baseProps.onTogglePin).toHaveBeenCalledWith("s-ops-1", true);

    fireEvent.mouseLeave(row);
    await vi.advanceTimersByTimeAsync(200); // delayed hide so the pin stays clickable
    expect(screen.queryByTestId("session-row-preview")).toBeNull();
    vi.useRealTimers();
  });

  it("right-click on a project folder opens project-level actions", async () => {
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
      { match: "/v1/workspaces/reveal", method: "POST", json: { ok: true } },
    ]);
    render(<Sidebar {...baseProps} workspace="/w" agent="ops" />);
    const folder = await screen.findByTestId("project-folder");
    const header = folder.firstElementChild as HTMLElement;
    expect(fireEvent.contextMenu(header)).toBe(false);
    expect(screen.getByTestId("project-context-menu")).toBeTruthy();
    expect(screen.getByTestId("project-menu-new-task").textContent).toContain("在此项目新建任务");
    fireEvent.click(screen.getByTestId("project-menu-new-task"));
    expect(baseProps.onNewSessionInWorkspace).toHaveBeenCalledWith("ops", "/w");
  });

  it("renames a project via the context menu (display label only)", async () => {
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    render(
      <Sidebar
        {...baseProps}
        workspace="/w"
        agent="ops"
        workspaceLabels={{ "/w": "OPEN WORK" }}
      />,
    );
    expect(await screen.findByText("OPEN WORK")).toBeTruthy();
    const folder = screen.getByTestId("project-folder");
    fireEvent.contextMenu(folder.firstElementChild as HTMLElement);
    fireEvent.click(screen.getByTestId("project-menu-rename"));
    const input = screen.getByTestId("project-rename-input") as HTMLInputElement;
    expect(input.value).toBe("OPEN WORK");
    fireEvent.change(input, { target: { value: "我的项目" } });
    fireEvent.click(screen.getByTestId("project-rename-confirm"));
    expect(baseProps.onRenameProject).toHaveBeenCalledWith("/w", "我的项目");
  });
});

describe("Project-folder task list", () => {
  it("groups by project, adds a task inside the folder, and keeps pins inside the project", async () => {
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    const pinnedOps: SessionInfo = {
      ...SESSIONS[0],
      session_id: "s-ops-pinned",
      title: "pinned in project",
      pinned: true,
      updated_at: "2026-06-28",
    };
    render(
      <Sidebar
        {...baseProps}
        sessions={[SESSIONS[0], pinnedOps, SESSIONS[1]]}
        workspace="/w"
        agent="ops"
      />,
    );

    expect(await screen.findByText("任务列表")).toBeTruthy();
    expect(screen.getByTestId("project-folder")).toBeTruthy();
    // Project-bound pin stays under the folder — not in the global 已置顶 band.
    expect(screen.queryByText("已置顶")).toBeNull();
    expect(screen.getByText("pinned in project")).toBeTruthy();
    expect(screen.getByText("incident watch")).toBeTruthy();

    fireEvent.click(screen.getByTestId("project-new-task"));
    expect(baseProps.onNewSessionInWorkspace).toHaveBeenCalledWith("ops", "/w");
  });
});

describe("From Slack group (§31)", () => {
  const SLACK_SESSION: SessionInfo = {
    session_id: "s-slack-1",
    title: "#general — check the deploy?",
    workspace: "",
    agent: "cowork",
    model: "m",
    mode: "interactive",
    updated_at: "2026-07-13",
    messages: 2,
    origin: "slack",
    origin_label: "#general · T0AB",
  };

  it("mention-spawned sessions list chronologically in Recent with the platform icon (no band)", async () => {
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    render(<Sidebar {...baseProps} sessions={[...SESSIONS, SLACK_SESSION]} />);
    await screen.findByText("incident watch"); // flat Recent rendered

    // No collapsed band — the session sits directly in the Recent list, exactly once…
    expect(screen.queryByTestId("from-slack-toggle")).toBeNull();
    const row = await screen.findByText("#general — check the deploy?");
    expect(screen.getAllByText("#general — check the deploy?")).toHaveLength(1);

    // …wearing the Slack logo in the row's indicator cluster.
    const cluster = row.closest(".group");
    expect(cluster?.querySelector('[data-logo="slack"]')).toBeTruthy();
  });
});

describe("New-session split button", () => {
  it("collapses to a plain button when only one persona is enabled", async () => {
    stubFetch([
      {
        match: "/v1/personas",
        method: "GET",
        json: { personas: [PERSONAS.personas[0], PERSONAS.personas[3]] }, // cowork + a disabled one
      },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    const { container } = render(<Sidebar {...baseProps} />);
    await screen.findByText("incident watch");

    // No ▾ — nothing to pick; the primary button starts the sole enabled persona.
    await waitFor(() => expect(screen.queryByLabelText("Choose a persona")).toBeNull());
    fireEvent.click(container.querySelector(".newsplit-primary")!);
    expect(baseProps.onNewSession).toHaveBeenCalledWith("cowork");
  });

  it("primary starts the last-used persona; the menu lists enabled personas + 管理角色…", async () => {
    localStorage.setItem("ocw.flag.personas", "1"); // Manage entry is launch-flagged off
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    const { container } = render(<Sidebar {...baseProps} />);
    await screen.findByLabelText("分组与筛选对话");

    // Primary action → a new session with the current (last-used) persona.
    fireEvent.click(container.querySelector(".newsplit-primary")!);
    expect(baseProps.onNewSession).toHaveBeenCalledWith("cowork");

    // ▾ opens the persona menu: enabled personas appear, the disabled one does not, plus a manage entry.
    fireEvent.click(screen.getByLabelText("Choose a persona"));
    const menu = (await screen.findByText("Start a session as")).closest(".newsplit-menu") as HTMLElement;
    const w = within(menu);
    expect(w.getByText("运维")).toBeTruthy();
    expect(w.getByText("代码")).toBeTruthy();
    expect(w.queryByText("Disabled One")).toBeNull();
    expect(w.getByText("管理角色…")).toBeTruthy();

    // Selecting a persona starts a session as that persona.
    fireEvent.click(w.getByText("运维"));
    expect(baseProps.onNewSession).toHaveBeenCalledWith("ops");

    // "管理角色…" opens the persona management surface.
    fireEvent.click(screen.getByLabelText("Choose a persona"));
    fireEvent.click(await screen.findByText("管理角色…"));
    expect(baseProps.onManagePersonas).toHaveBeenCalled();
  });

  it("hides 管理角色… while the launch flag is off (the default)", async () => {
    localStorage.removeItem("ocw.flag.personas");
    stubFetch([
      { match: "/v1/personas", method: "GET", json: PERSONAS },
      { match: "/v1/settings", method: "GET", json: { nav_layout: "flat" } },
    ]);
    render(<Sidebar {...baseProps} />);
    await screen.findByLabelText("分组与筛选对话");
    fireEvent.click(screen.getByLabelText("Choose a persona"));
    const menu = (await screen.findByText("Start a session as")).closest(".newsplit-menu") as HTMLElement;
    expect(within(menu).getByText("运维")).toBeTruthy();
    expect(within(menu).queryByText("管理角色…")).toBeNull();
  });
});
