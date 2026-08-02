import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FileBrowser } from "./FileBrowser";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function stubFs(listing: Record<string, unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = (init?.method || "GET").toUpperCase();
      if (String(url).includes("/fs") && method === "GET") {
        return { ok: true, json: async () => listing } as Response;
      }
      if (String(url).includes("/fs") && method === "POST") {
        const body = JSON.parse(String(init?.body || "{}"));
        if (body.action === "mkdir") {
          return {
            ok: true,
            json: async () => ({
              ok: true,
              writable: true,
              entries: [
                ...(listing.entries as any[]),
                { name: body.name, rel: body.name, kind: "dir", size: 0, modified_at: 0 },
              ],
            }),
          } as Response;
        }
      }
      return { ok: true, json: async () => ({ ok: true }) } as Response;
    }),
  );
}

describe("FileBrowser", () => {
  it("lists entries and can create a folder when writable", async () => {
    stubFs({
      ok: true,
      writable: true,
      rel: "",
      entries: [{ name: "readme.txt", rel: "readme.txt", kind: "file", size: 2, modified_at: 0 }],
    });
    render(<FileBrowser sessionId="s1" rootPath="/proj" />);
    await screen.findByTestId("file-browser");
    await waitFor(() => expect(screen.getByText("readme.txt")).toBeTruthy());

    fireEvent.click(screen.getByText("+ 新建文件夹"));
    fireEvent.change(screen.getByPlaceholderText("新文件夹名称"), {
      target: { value: "docs" },
    });
    fireEvent.click(screen.getByText("确定"));
    await waitFor(() => expect(screen.getByText("docs")).toBeTruthy());
  });

  it("hides mutations when read-only", async () => {
    stubFs({
      ok: true,
      writable: false,
      rel: "",
      entries: [{ name: "a", rel: "a", kind: "dir", size: 0, modified_at: 0 }],
    });
    render(<FileBrowser sessionId="s1" rootPath="/ro" />);
    await waitFor(() => expect(screen.getByText("只读")).toBeTruthy());
    expect(screen.queryByText("+ 新建文件夹")).toBeNull();
  });
});
