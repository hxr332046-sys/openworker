// Perfect timeline rewind: user bubbles expose「回滚到此处」when tips are supported;
// confirming truncates the transcript to that message.
import { expect } from "@playwright/test";
import { test } from "./fixtures";

test("rewind-to-here confirms and truncates the transcript", async ({ page }) => {
  page.on("dialog", (d) => d.accept());

  let messages: any[] = [
    { role: "user", content: "first prompt", ts: 1 },
    { role: "assistant", content: "first answer", ts: 2 },
    { role: "user", content: "second prompt", ts: 3 },
    { role: "assistant", content: "second answer", ts: 4 },
  ];

  await page.route("**/v1/sessions/**/messages", async (route) => {
    if (route.request().method() !== "GET") return route.fallback();
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ messages }),
    });
  });
  await page.route("**/v1/sessions/**/tips", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        tips: [
          { id: "tip1", ts: 1, message_index: 0, mode: "tree" },
          { id: "tip2", ts: 2, message_index: 2, mode: "tree" },
        ],
        mode: "tree",
        rewind_supported: true,
      }),
    });
  });
  await page.route("**/v1/sessions/**/rewind", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    const keep = Number((route.request().postDataJSON() as any)?.keep_through ?? 0);
    messages = messages.slice(0, keep + 1);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        ok: true,
        message_count: messages.length,
        keep_through: keep,
        tip_id: "tip1",
        restored_files: true,
        mode: "tree",
      }),
    });
  });

  await page.goto("/");
  await page.getByText("Draft the launch note").first().click();

  await expect(page.getByText("first prompt")).toBeVisible();
  await expect(page.getByText("second answer")).toBeVisible();

  const rewindBtns = page.getByTestId("rewind-to-here");
  await expect(rewindBtns.first()).toBeVisible();
  await rewindBtns.first().click();

  await expect(page.getByText("first prompt")).toBeVisible();
  await expect(page.getByText("second prompt")).toHaveCount(0);
  await expect(page.getByText("second answer")).toHaveCount(0);
});
