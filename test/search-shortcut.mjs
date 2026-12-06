"use strict";

import assert from "node:assert/strict";
import { createServer } from "vite";
import solid from "vite-plugin-solid";
import { chromium } from "playwright";
import { mkdirSync } from "node:fs";

const server = await createServer({
  configFile: false,
  plugins: [solid()],
  server: { host: "127.0.0.1", port: 5199, strictPort: true },
});
await server.listen();
const browser = await chromium.launch();
const page = await browser.newPage();
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("console", (message) => {
  if (message.type() === "error") errors.push(message.text());
});

try {
  // 1. Shortcut & built-in search dialog redirection
  await page.goto("http://127.0.0.1:5199/test/search-shortcut.html");
  await page.waitForFunction(() => window.shortcutTest);
  for (const [className, placeholder] of [
    ["command-palette", "Search sessions"],
    ["command-palette-dialog", "Search sessions..."],
  ]) {
    await page.evaluate(
      ([className, placeholder]) => window.shortcutTest.show(className, placeholder),
      [className, placeholder],
    );
    await page.waitForFunction(() => !document.querySelector('[role="dialog"]'), undefined, {
      timeout: 3000,
    });
  }
  assert.deepEqual(
    await page.evaluate(() => window.shortcutTest.opened),
    ["search:search", "search:search"],
  );
  await page.evaluate(() => window.shortcutTest.show("command-palette", "Search commands"));
  await page.locator('[role="dialog"]').waitFor();
  assert.equal(
    await page.evaluate(() => window.shortcutTest.opened.length),
    2,
    "Unrelated command palettes must not be intercepted",
  );
  assert.deepEqual(errors, []);
  console.log("PASS: current and legacy search dialogs redirect once and close; unrelated palettes remain open");

  // 2. Search surface: Copy session link, Copy session ID, focus, errors, multi-server, archive preservation
  await page.goto("http://127.0.0.1:5199/test/search-surface.html");
  await page.getByRole("button", { name: "Unarchive", exact: true }).waitFor();
  mkdirSync(".screenshots", { recursive: true });

  const archivedId = await page.evaluate(() => window.surfaceTest.ARCHIVED_ID);
  const expectedLink = `opencode://session/${archivedId}`;

  // Desktop view baseline + Copy session link & Copy session ID buttons visible
  await page.setViewportSize({ width: 1100, height: 800 });
  const copyIdBtn = page.getByRole("button", { name: "Copy ID", exact: true });
  const copyLinkBtn = page.getByRole("button", { name: "Copy link", exact: true });
  const openBtn = page.getByRole("button", { name: "Open", exact: true });
  await copyIdBtn.waitFor();
  await copyLinkBtn.waitFor();
  assert.equal(await copyIdBtn.innerText(), "Copy ID", "Copy ID must have a visible text label");
  assert.equal(await copyLinkBtn.innerText(), "Copy link", "Copy link must have a visible text label");
  await page.screenshot({ path: ".screenshots/search-archived-1100.png" });
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
  );

  // Mobile/narrow list + detail view with Copy session link and Unarchive (no overflow)
  for (const width of [480, 375]) {
    await page.setViewportSize({ width, height: 800 });
    await page.screenshot({ path: `.screenshots/search-archived-list-${width}.png` });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `overflow in narrow list view at ${width}px`,
    );
    await page.locator(".ols-row").first().click();
    await copyLinkBtn.waitFor();
    assert.equal(await copyIdBtn.innerText(), "Copy ID");
    assert.equal(await copyLinkBtn.innerText(), "Copy link");
    await page.screenshot({ path: `.screenshots/search-archived-detail-${width}.png` });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `overflow in narrow detail view at ${width}px`,
    );
    await page.getByRole("button", { name: "← Back", exact: true }).click();
  }

  await page.setViewportSize({ width: 1100, height: 800 });

  // Copy session link: emits canonical opencode://session/<id> (no server ID even with multiple servers)
  await copyLinkBtn.click();
  await page.waitForFunction(
    (link) => window.surfaceTest.copied.includes(link),
    expectedLink,
  );
  assert.equal(
    await page.evaluate(
      (link) =>
        window.surfaceTest.calls.some(
          (c) => c.title === "Copied session link" && c.description === link && c.variant === "success",
        ),
      expectedLink,
    ),
    true,
  );
  await page.screenshot({ path: ".screenshots/search-copy-link-toast-1100.png" });

  // Copy session ID stays unchanged and copies raw ID
  await copyIdBtn.click();
  await page.waitForFunction(
    (id) => window.surfaceTest.copied.includes(id),
    archivedId,
  );
  assert.equal(
    await page.evaluate(
      (id) =>
        window.surfaceTest.calls.some(
          (c) => c.title === "Copied session ID" && c.description === id && c.variant === "success",
        ),
      archivedId,
    ),
    true,
  );

  // Keyboard navigation & focus: Tab reaches Copy session link, Enter triggers copy (not Open) and keeps focus
  await page.getByLabel("Search session history").focus();
  let reachedCopyLink = false;
  for (let i = 0; i < 30; i++) {
    await page.keyboard.press("Tab");
    const activeLabel = await page.evaluate(
      () => document.activeElement?.textContent?.trim() ?? "",
    );
    if (activeLabel === "Copy link") {
      reachedCopyLink = true;
      break;
    }
  }
  assert.equal(reachedCopyLink, true, "Tab must reach Copy session link button");
  const countBeforeEnter = await page.evaluate(() => window.surfaceTest.copied.length);
  await page.keyboard.press("Enter");
  await page.waitForFunction(
    (prev) => window.surfaceTest.copied.length > prev,
    countBeforeEnter,
  );
  assert.equal(
    await page.evaluate(() => document.activeElement?.textContent?.trim()),
    "Copy link",
    "Focus must remain on Copy session link after keyboard activation",
  );
  assert.equal(
    await page.evaluate(() => window.surfaceTest.openedTabs.length),
    0,
    "Pressing Enter on Copy session link must not open the session",
  );

  // Clipboard error state shows error toast cleanly
  await page.evaluate(() => window.surfaceTest.setCopyFail(true));
  await copyLinkBtn.click();
  await page.waitForFunction(() =>
    window.surfaceTest.calls.some(
      (c) => c.title === "Unable to copy session link" && c.variant === "error",
    ),
  );
  await page.screenshot({ path: ".screenshots/search-copy-error-toast-1100.png" });
  await page.evaluate(() => window.surfaceTest.setCopyFail(false));

  // Invalid session ID shows error toast on Copy session link without touching clipboard, while Copy ID still works
  await page.evaluate(() => window.surfaceTest.setIncludeInvalid(true));
  await page.getByRole("button", { name: "Refresh index", exact: true }).click();
  await page.getByText("Legacy malformed ID record").waitFor();
  await page.getByText("Legacy malformed ID record").click();
  const copiedBeforeInvalid = await page.evaluate(() => window.surfaceTest.copied.length);
  await copyLinkBtn.click();
  await page.waitForFunction(() =>
    window.surfaceTest.calls.some(
      (c) =>
        c.title === "Unable to copy session link" &&
        String(c.description || "").includes("Invalid session ID"),
    ),
  );
  assert.equal(
    await page.evaluate(() => window.surfaceTest.copied.length),
    copiedBeforeInvalid,
    "Invalid session ID must not copy a malformed URI",
  );
  await copyIdBtn.click();
  await page.waitForFunction(
    () => window.surfaceTest.copied.includes(window.surfaceTest.INVALID_ID),
  );

  // Return to archived session and verify Open routes via active server and NEVER calls unarchive
  await page.evaluate(() => {
    window.surfaceTest.setIncludeInvalid(false);
    window.surfaceTest.clearToast();
  });
  await page.getByRole("button", { name: "Refresh index", exact: true }).click();
  await page.locator(".ols-row").first().click();
  await page.getByRole("button", { name: "Unarchive", exact: true }).waitFor();
  await openBtn.click();
  assert.deepEqual(
    await page.evaluate(() => window.surfaceTest.openedTabs),
    [
      {
        session: { server: "https://remote.example", id: archivedId },
        opts: { focus: true },
      },
    ],
  );
  assert.equal(
    await page.evaluate(
      (id) =>
        window.surfaceTest.calls.some((c) => c.sessionID === id && c.archived === false),
      archivedId,
    ),
    false,
    "Copy and Open must never call unarchive",
  );

  // All seven sort controls
  for (const label of [
    "Relevance",
    "Newest created",
    "Oldest created",
    "Title A–Z",
    "Latest context size",
    "Total tokens used",
    "Recently updated",
  ]) {
    await page.locator("summary").filter({ hasText: "Sort:" }).click();
    await page.getByRole("menuitem", { name: label, exact: true }).click();
    await page.waitForFunction(
      (label) => document.querySelector("summary")?.textContent === `Sort: ${label}`,
      label,
    );
    await page.waitForTimeout(80);
    if (label === "Latest context size" || label === "Total tokens used") {
      await page.screenshot({
        path: `.screenshots/search-${label === "Latest context size" ? "context" : "tokens"}-1100.png`,
      });
      assert.equal(
        await page
          .locator(".ols-row-meta")
          .first()
          .innerText()
          .then((text) => text.includes(label === "Latest context size" ? "42,000" : "310,000")),
        true,
      );
    }
  }
  await page.locator("summary").filter({ hasText: "Sort:" }).click();
  await page.screenshot({ path: ".screenshots/search-sort-menu-1100.png" });
  await page.getByRole("menuitem", { name: "Recently updated", exact: true }).click();

  // Explicit unarchive failure and success
  await page.evaluate(() => window.surfaceTest.setFail(true));
  await page.getByRole("button", { name: "Unarchive", exact: true }).click();
  await page.waitForFunction(() =>
    window.surfaceTest.calls.some((c) => c.title === "Unable to unarchive session"),
  );
  await page.evaluate(() => window.surfaceTest.setFail(false));
  await page.getByRole("button", { name: "Unarchive", exact: true }).click();
  await page.getByRole("button", { name: "Unarchive", exact: true }).waitFor({ state: "hidden" });
  assert.equal(
    await page.evaluate(
      (id) => window.surfaceTest.calls.some((c) => c.sessionID === id && c.archived === false),
      archivedId,
    ),
    true,
  );
  assert.equal(
    await page.evaluate(() => window.surfaceTest.calls.some((c) => c.forceReload === true)),
    true,
  );
  await page.screenshot({ path: ".screenshots/search-restored-1100.png" });
  assert.deepEqual(errors, []);
  console.log(
    "PASS: copy session link/ID, toast/error states, keyboard focus, multi-server URI, archived open/unarchive, sort controls, and responsive overflow checks",
  );
} finally {
  await browser.close();
  await server.close();
}
