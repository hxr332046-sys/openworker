// Start-screen template tasks (§27): three concrete rows. First card opens/creates a project
// directory; gated connector rows still Configure › → Access section.
import { expect } from "@playwright/test";
import { test } from "./fixtures";

test("three rows; gated rows show 配置 and expand the rail's Access section", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page.getByText("我们要产出什么？")).toBeVisible();

  await expect(page.locator(".task-card")).toHaveCount(3);
  await expect(page.getByText("打开或创建项目目录")).toBeVisible();

  // Fixture: slack + github live, hubspot not → HubSpot gated.
  const hs = page.getByTestId("intro-task-hubspot");
  await expect(hs).toContainText("配置 ›");
  await expect(hs.locator(".task-card-act")).toHaveCSS("opacity", "1");
  await expect(page.getByTestId("intro-task-github-slack")).toContainText("开始 →");

  await expect(hs).toContainText("来源、阶段，以及需要跟进的对象");

  await hs.click();
  await expect(page.getByRole("region", { name: /Session access|访问|工作区/i })).toBeVisible();
  await expect(page.getByPlaceholder(/向 Hugo/)).toHaveValue("");
});

test("ready rows reveal 开始 → on hover and prefill the composer", async ({ page }) => {
  await page.route("**/v1/sessions/*/connections*", (route) =>
    route.fulfill({
      contentType: "application/json",
      body: JSON.stringify({
        connected: [
          { connector: "hubspot", enabled: true, detail: "" },
          { connector: "github", enabled: true, detail: "" },
          { connector: "slack", enabled: true, detail: "" },
        ],
        recommended: [],
        attention: 0,
      }),
    }),
  );
  await page.goto("/");

  const hs = page.getByTestId("intro-task-hubspot");
  await expect(hs).toContainText("开始 →");
  await expect(hs.locator(".task-card-act")).toHaveCSS("opacity", "0");
  await hs.hover();
  await expect(hs.locator(".task-card-act")).toHaveCSS("opacity", "1");

  await hs.click();
  await expect(page.getByPlaceholder(/向 Hugo/)).toHaveValue(/HubSpot/);

  const gh = page.getByTestId("intro-task-github-slack");
  await expect(gh).toContainText("开始 →");
  await gh.click();
  await expect(page.getByPlaceholder(/向 Hugo/)).toHaveValue(/每周进度报告|GitHub/);
});

test("project-directory browser is always visible; opening a folder prefills the composer", async ({
  page,
}) => {
  await page.goto("/");

  // Always-on in-app browser (no click-to-expand).
  await expect(page.getByTestId("project-folder-form")).toBeVisible();
  await expect(page.getByTestId("disk-browser")).toBeVisible();
  await expect(page.getByTestId("intro-task-folder")).toContainText("浏览文件夹");

  await page.getByTestId("disk-browser-row").filter({ hasText: "Reports" }).click();
  await page.getByRole("button", { name: "打开", exact: true }).click();

  await expect(page.getByPlaceholder(/向 Hugo/)).toHaveValue(/已打开项目「Reports」/);
});
