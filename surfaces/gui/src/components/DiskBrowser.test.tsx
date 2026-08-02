import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { DiskBrowser } from "./DiskBrowser";
import { ProjectFolderForm } from "./ProjectFolderForm";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function fsResponse(body: Record<string, unknown>) {
  return { ok: true, json: async () => body } as Response;
}

function stubDiskFs() {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const u = String(url);
      const method = (init?.method || "GET").toUpperCase();
      if (u.includes("/v1/workspaces/open")) {
        return fsResponse({ ok: true, path: "C:\\Users\\demo" });
      }
      if (!u.includes("/v1/workspaces/fs") || method !== "GET") {
        return fsResponse({ ok: true });
      }
      const path = new URL(u, "http://local").searchParams.get("path") || "";
      if (path === "") {
        return fsResponse({
          ok: true,
          path: "",
          parent: null,
          writable: false,
          entries: [{ name: "C:", path: "C:\\", kind: "dir", size: 0, modified_at: 0 }],
        });
      }
      if (path === "~" || path === "C:\\Users\\demo") {
        return fsResponse({
          ok: true,
          path: "C:\\Users\\demo",
          parent: "C:\\Users",
          writable: true,
          entries: [
            {
              name: "projects",
              path: "C:\\Users\\demo\\projects",
              kind: "dir",
              size: 0,
              modified_at: 1700000000,
            },
            {
              name: "readme.txt",
              path: "C:\\Users\\demo\\readme.txt",
              kind: "file",
              size: 12,
              modified_at: 1700000000,
            },
          ],
        });
      }
      if (path === "C:\\") {
        return fsResponse({
          ok: true,
          path: "C:\\",
          parent: "",
          writable: false,
          entries: [{ name: "Users", path: "C:\\Users", kind: "dir", size: 0, modified_at: 0 }],
        });
      }
      if (path === "C:\\Users") {
        return fsResponse({
          ok: true,
          path: "C:\\Users",
          parent: "C:\\",
          writable: true,
          entries: [{ name: "demo", path: "C:\\Users\\demo", kind: "dir", size: 0, modified_at: 0 }],
        });
      }
      return fsResponse({ ok: true, path, parent: "", writable: true, entries: [] });
    }),
  );
}

describe("DiskBrowser + ProjectFolderForm", () => {
  it("uses a fixed-height master/detail split (tree + details)", async () => {
    stubDiskFs();
    const onPath = vi.fn();
    render(<DiskBrowser onPathChange={onPath} />);
    await screen.findByTestId("disk-browser");
    const split = await screen.findByTestId("disk-explorer-split");
    expect(split).toBeTruthy();
    await waitFor(() => expect(screen.getByText("projects")).toBeTruthy());
    expect(screen.getByText("名称")).toBeTruthy();
    expect(screen.getByText("修改日期")).toBeTruthy();
    expect(screen.getByText("+ 新建文件夹")).toBeTruthy();
    expect(onPath).toHaveBeenCalledWith("C:\\Users\\demo");
    // Tree roots present
    expect(screen.getByText("此电脑")).toBeTruthy();
  });

  it("ProjectFolderForm shows DiskBrowser instead of a path text field", async () => {
    stubDiskFs();
    const onReady = vi.fn(async () => true);
    render(<ProjectFolderForm onReady={onReady} />);
    await screen.findByTestId("disk-browser");
    expect(screen.queryByPlaceholderText(/例如/)).toBeNull();
    await waitFor(() => expect(screen.getByText(/当前：C:\\Users\\demo/)).toBeTruthy());
    fireEvent.click(screen.getByText("打开"));
    await waitFor(() => expect(onReady).toHaveBeenCalledWith("C:\\Users\\demo"));
  });
});
