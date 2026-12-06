"use strict";

import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import {
  buildSessionLink,
  copySessionValueInTui,
  copyTextInTui,
  isValidSessionLinkId,
  SESSION_LINK_PREFIX,
} from "../src/session-link.ts";

describe("buildSessionLink & isValidSessionLinkId", () => {
  it("builds valid opencode://session/<id> URIs for actual OpenCode session IDs", () => {
    const validIds = [
      "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f",
      "ses_01JXYZ9876543210ABCDEFGHJK",
      "ses_aut_01abc_1",
      "ses_abc.1-2_3",
      `ses_${"a".repeat(252)}`,
    ];

    for (const id of validIds) {
      assert.equal(isValidSessionLinkId(id), true, `expected valid: ${id}`);
      const uri = buildSessionLink(id);
      assert.equal(uri, `${SESSION_LINK_PREFIX}${id}`);
      const parsed = new URL(uri!);
      assert.equal(parsed.protocol, "opencode:");
      assert.equal(parsed.hostname, "session");
      assert.equal(parsed.pathname, `/${id}`);
      assert.equal(parsed.search, "");
      assert.equal(parsed.hash, "");
    }
  });

  it("rejects empty, non-session, malformed, overlong, and traversal IDs", () => {
    const invalidIds = [
      "",
      "   ",
      "ses",
      "msg_2f4a8c9b1d3e5f6a7b8c9d0e1f",
      "archived",
      "ses_abc/extra",
      "ses_abc\\extra",
      "ses_abc%2Fextra",
      "ses_abc%00",
      "ses..abc",
      "ses_..",
      "ses_abc?server=remote",
      "ses_abc#msg_1",
      "ses_abc def",
      " ses_abc",
      "ses_abc\n",
      "ses_abc\u202e",
      `ses_${"a".repeat(253)}`,
    ];

    for (const id of invalidIds) {
      assert.equal(isValidSessionLinkId(id), false, `expected invalid: ${JSON.stringify(id)}`);
      assert.equal(buildSessionLink(id), null, `expected null URI for: ${JSON.stringify(id)}`);
    }
  });
});

describe("TUI clipboard helpers (OSC 52)", () => {
  it("copies session links and raw IDs via renderer.copyToClipboardOSC52 with success toasts", () => {
    const copied: string[] = [];
    const toasts: Array<{ title?: string; message: string; variant?: string }> = [];
    const context = {
      renderer: {
        isOsc52Supported: () => true,
        copyToClipboardOSC52: (text: string) => {
          copied.push(text);
          return true;
        },
      },
      ui: {
        toast: {
          show: (opts: { title?: string; message: string; variant?: string }) => toasts.push(opts),
        },
      },
    };

    const linkResult = copySessionValueInTui(context, "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f", "link");
    assert.deepEqual(linkResult, {
      ok: true,
      value: "opencode://session/ses_2f4a8c9b1d3e5f6a7b8c9d0e1f",
    });

    const idResult = copySessionValueInTui(context, "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f", "id");
    assert.deepEqual(idResult, {
      ok: true,
      value: "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f",
    });

    assert.deepEqual(copied, [
      "opencode://session/ses_2f4a8c9b1d3e5f6a7b8c9d0e1f",
      "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f",
    ]);
    assert.equal(toasts[0]?.title, "Copied session link");
    assert.equal(toasts[0]?.message, "opencode://session/ses_2f4a8c9b1d3e5f6a7b8c9d0e1f");
    assert.equal(toasts[0]?.variant, "success");
    assert.equal(toasts[1]?.title, "Copied session ID");
    assert.equal(toasts[1]?.message, "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f");
    assert.equal(toasts[1]?.variant, "success");
  });

  it("shows a clear warning toast with the link when OSC 52 is unsupported or absent", () => {
    const toasts: Array<{ title?: string; message: string; variant?: string }> = [];
    let called = false;

    const unsupportedRes = copySessionValueInTui(
      {
        renderer: {
          isOsc52Supported: () => false,
          copyToClipboardOSC52: () => {
            called = true;
            return true;
          },
        },
        ui: { toast: { show: (opts) => toasts.push(opts) } },
      },
      "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f",
      "link",
    );
    assert.equal(called, false);
    assert.equal(unsupportedRes.ok, false);
    assert.equal(unsupportedRes.reason, "unsupported");
    assert.equal(toasts[0]?.variant, "warning");
    assert.equal(toasts[0]?.title, "Clipboard unavailable");
    assert.ok(toasts[0]?.message.includes("opencode://session/ses_2f4a8c9b1d3e5f6a7b8c9d0e1f"));

    const missingApiRes = copyTextInTui({}, "opencode://session/ses_2f4a8c9b1d3e5f6a7b8c9d0e1f");
    assert.equal(missingApiRes.ok, false);
    assert.equal(missingApiRes.reason, "unsupported");

    const returnedFalseRes = copyTextInTui(
      { renderer: { copyToClipboardOSC52: () => false } },
      "opencode://session/ses_2f4a8c9b1d3e5f6a7b8c9d0e1f",
    );
    assert.equal(returnedFalseRes.ok, false);
    assert.equal(returnedFalseRes.reason, "unsupported");
  });

  it("reports error toasts on clipboard exceptions and invalid session IDs", () => {
    const toasts: Array<{ title?: string; message: string; variant?: string }> = [];
    const context = {
      renderer: {
        isOsc52Supported: () => true,
        copyToClipboardOSC52: () => {
          throw new Error("terminal disconnected");
        },
      },
      ui: { toast: { show: (opts) => toasts.push(opts) } },
    };

    const errRes = copySessionValueInTui(context, "ses_2f4a8c9b1d3e5f6a7b8c9d0e1f", "link");
    assert.equal(errRes.ok, false);
    assert.equal(errRes.reason, "error");
    assert.equal(toasts[0]?.variant, "error");
    assert.equal(toasts[0]?.title, "Unable to copy session link");
    assert.ok(toasts[0]?.message.includes("terminal disconnected"));

    const invalidRes = copySessionValueInTui(context, "msg_not_a_session", "link");
    assert.equal(invalidRes.ok, false);
    assert.equal(invalidRes.reason, "invalid");
    assert.equal(toasts[1]?.variant, "error");
    assert.equal(toasts[1]?.title, "Unable to copy session link");
  });
});

interface MockNode {
  tag: string;
  props: Record<string, unknown>;
  children: Array<MockNode | string>;
}

function collectText(node: unknown): string {
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(collectText).join("");
  if (node && typeof node === "object") {
    const n = node as MockNode;
    if (Array.isArray(n.children)) return n.children.map(collectText).join("");
  }
  return "";
}

function findNode(node: unknown, pred: (n: MockNode) => boolean): MockNode | undefined {
  if (!node || typeof node !== "object") return undefined;
  if (Array.isArray(node)) {
    for (const item of node) {
      const hit = findNode(item, pred);
      if (hit) return hit;
    }
    return undefined;
  }
  const n = node as MockNode;
  if (typeof n.tag === "string" && pred(n)) return n;
  if (Array.isArray(n.children)) {
    for (const child of n.children) {
      const hit = findNode(child, pred);
      if (hit) return hit;
    }
  }
  return undefined;
}

describe("src/tui.ts integration (keyboard, focus, clipboard, archive preservation)", () => {
  it("copies links and raw IDs in TUI without unarchiving or stealing focus, and preserves open/unarchive", async () => {
    const solidClientUrl = pathToFileURL(
      join(process.cwd(), "node_modules", "solid-js", "dist", "solid.js"),
    ).href;
    const mockCoreUrl = "mock://opentui-core";
    const mockSolidUrl = "mock://opentui-solid";

    const hooks = registerHooks({
      resolve(specifier, context, nextResolve) {
        if (specifier === "solid-js") return { url: solidClientUrl, shortCircuit: true };
        if (specifier === "@opentui/core") return { url: mockCoreUrl, shortCircuit: true };
        if (specifier === "@opentui/solid") return { url: mockSolidUrl, shortCircuit: true };
        return nextResolve(specifier, context);
      },
      load(url, context, nextLoad) {
        if (url === mockCoreUrl) {
          return {
            format: "module",
            shortCircuit: true,
            source: "export const TextAttributes = { BOLD: 1 };",
          };
        }
        if (url === mockSolidUrl) {
          return {
            format: "module",
            shortCircuit: true,
            source: `
              import { createEffect, createComponent } from "solid-js";
              export { createComponent };
              export function createElement(tag) {
                return { tag, props: {}, children: [], requestRender() {} };
              }
              export function createTextNode(text) {
                return { tag: "#text", props: {}, children: [String(text)] };
              }
              export function setProp(node, key, val) {
                node.props[key] = val;
                node[key] = val;
              }
              export function use(fn, node) {
                fn(node);
              }
              export function effect(fn) {
                let prev;
                createEffect(() => { prev = fn(prev); });
              }
              export function insertNode(parent, child) {
                parent.children.push(child);
              }
              export function insert(parent, accessor) {
                const slot = { tag: "#slot", props: {}, children: [] };
                parent.children.push(slot);
                const apply = (val) => {
                  if (val === undefined || val === null || val === false) {
                    slot.children = [];
                  } else if (Array.isArray(val)) {
                    slot.children = val;
                  } else if (typeof val === "string" || typeof val === "number") {
                    slot.children = [String(val)];
                  } else {
                    slot.children = [val];
                  }
                };
                if (typeof accessor === "function") {
                  createEffect(() => apply(accessor()));
                } else {
                  apply(accessor);
                }
              }
            `,
          };
        }
        return nextLoad(url, context);
      },
    });

    const tempDir = mkdtempSync(join(tmpdir(), "opencode-local-search-tui-"));
    const dbPath = join(tempDir, "opencode.db");
    const prevDbEnv = process.env.OPENCODE_DB_PATH;
    process.env.OPENCODE_DB_PATH = dbPath;

    let disposeRoot: (() => void) | undefined;
    try {
      const db = new DatabaseSync(dbPath);
      db.exec(`
        CREATE TABLE session_v2 (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          workspace_directory TEXT,
          root_directory TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          time_updated INTEGER NOT NULL,
          time_archived INTEGER
        );
        CREATE TABLE session_message (
          id TEXT PRIMARY KEY,
          session_id TEXT NOT NULL,
          type TEXT NOT NULL,
          time_created INTEGER NOT NULL,
          data TEXT NOT NULL
        );
      `);
      const now = Date.now();
      db.prepare(
        "INSERT INTO session_v2 (id, title, workspace_directory, root_directory, time_created, time_updated, time_archived) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(
        "ses_archived00000000000000001",
        "Archived Migration Thread",
        "/workspace/app",
        "/workspace/app",
        now - 10_000,
        now,
        now - 1_000,
      );
      db.prepare(
        "INSERT INTO session_v2 (id, title, workspace_directory, root_directory, time_created, time_updated, time_archived) VALUES (?, ?, ?, ?, ?, ?, ?)",
      ).run(
        "ses_active0000000000000000002",
        "Active Deep Link Work",
        "/workspace/app",
        "/workspace/app",
        now - 20_000,
        now - 5_000,
        null,
      );
      db.prepare(
        "INSERT INTO session_message (id, session_id, type, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run(
        "msg_a1",
        "ses_archived00000000000000001",
        "user",
        now - 2_000,
        JSON.stringify({ type: "user", text: "preserve archive state when copying link" }),
      );
      db.prepare(
        "INSERT INTO session_message (id, session_id, type, time_created, data) VALUES (?, ?, ?, ?, ?)",
      ).run(
        "msg_b1",
        "ses_active0000000000000000002",
        "assistant",
        now - 6_000,
        JSON.stringify({ type: "assistant", text: "deep link copy action ready" }),
      );
      db.close();

      const solid = (await import("solid-js")) as typeof import("solid-js");
      const tuiModule = await import("../src/tui.ts");
      const tuiPlugin = tuiModule.default;

      const keyInput = new EventEmitter();
      const copied: string[] = [];
      const toasts: Array<{ title?: string; message: string; variant?: string }> = [];
      const navigated: Array<{ type: string; sessionID?: string }> = [];
      const syncedMessages: string[] = [];
      const sessionUpdates: Array<{ sessionID: string; archived?: boolean }> = [];
      let osc52Supported = true;
      let dialogCleared = 0;
      let activeDialogRender: (() => unknown) | null = null;
      let throwDialogShow = false;
      let capturedSelectOptions: {
        actions?: Array<{ bind: string; title: string; onTrigger: (val: string) => void }>;
      } | null = null;

      let searchCommandRun: ((input?: string) => void) | undefined;

      const themeSurface = {
        background: {
          base: "#111",
          raised: { base: "#181818" },
          action: { primary: { focused: "#2563eb" } },
        },
        text: {
          base: "#eee",
          muted: "#999",
          action: { primary: { base: "#60a5fa", focused: "#fff" } },
          formfield: { focused: "#fff" },
          feedback: { success: { base: "#22c55e" }, error: { base: "#ef4444" } },
        },
        border: { base: "#333" },
      };

      const context = {
        options: {},
        location: { directory: "/workspace/app" },
        renderer: {
          keyInput,
          root: { getChildren: () => [] },
          isOsc52Supported: () => osc52Supported,
          copyToClipboardOSC52: (text: string) => {
            copied.push(text);
            return osc52Supported;
          },
          requestRender: () => {},
        },
        client: {
          session: {
            async update(input: { sessionID: string; archived?: boolean }) {
              sessionUpdates.push(input);
            },
          },
        },
        data: {
          session: {
            message: {
              async sync(sessionId: string) {
                syncedMessages.push(sessionId);
              },
              list: () => [],
            },
          },
        },
        theme: { surface: () => themeSurface },
        keymap: {
          layer(factory: () => { commands: Array<{ id: string; run: (input?: string) => void }> }) {
            const layer = factory();
            searchCommandRun = layer.commands.find((c) => c.id === "session.history.search")?.run;
          },
        },
        ui: {
          slot(claim: { render: () => unknown }) {
            claim.render();
          },
          format: { path: (p: string) => p },
          toast: {
            show(opts: { title?: string; message: string; variant?: string }) {
              toasts.push(opts);
            },
          },
          router: {
            navigate(dest: { type: string; sessionID?: string }) {
              navigated.push(dest);
            },
          },
          dialog: {
            show(render: () => unknown) {
              if (throwDialogShow) throw new Error("custom dialog unavailable");
              activeDialogRender = render;
            },
            set() {},
            clear() {
              dialogCleared++;
            },
            async select(opts: {
              actions?: Array<{ bind: string; title: string; onTrigger: (val: string) => void }>;
            }) {
              capturedSelectOptions = opts;
              return undefined;
            },
          },
        },
      };

      await tuiPlugin.setup(context as never);
      assert.equal(typeof searchCommandRun, "function");

      searchCommandRun!("");
      assert.equal(typeof activeDialogRender, "function");

      let tree: MockNode | undefined;
      solid.createRoot((dispose) => {
        disposeRoot = dispose;
        tree = activeDialogRender!() as MockNode;
      });

      // Wait for async SQLite loadSessionIndex to populate reactive signals
      await new Promise((r) => setTimeout(r, 120));

      const renderedText = collectText(tree);
      assert.ok(
        renderedText.includes("ID: ses_archived00000000000000001"),
        `expected session ID in preview: ${renderedText}`,
      );
      assert.ok(renderedText.includes("Copy link"), "expected Copy link pill in TUI preview");
      assert.ok(renderedText.includes("Copy ID"), "expected Copy ID pill in TUI preview");

      const inputNode = findNode(tree, (n) => n.props.id === "session-search-input");
      const previewNode = findNode(tree, (n) => n.props.id === "session-search-preview");
      assert.ok(inputNode, "expected search input node");
      assert.ok(previewNode, "expected preview scrollbox node");
      assert.equal(inputNode.props.focused, true);

      const emitKey = (key: Record<string, unknown>) => {
        let prevented = false;
        let stopped = false;
        keyInput.emit("keypress", {
          ...key,
          preventDefault: () => {
            prevented = true;
          },
          stopPropagation: () => {
            stopped = true;
          },
        });
        return { prevented, stopped };
      };

      // 1. Ctrl+Y copies session link, keeps focus in search input, never unarchives
      const copyLinkKey = emitKey({ ctrl: true, shift: false, name: "y" });
      assert.equal(copyLinkKey.prevented, true);
      assert.deepEqual(copied, ["opencode://session/ses_archived00000000000000001"]);
      assert.equal(toasts.at(-1)?.title, "Copied session link");
      assert.equal(toasts.at(-1)?.variant, "success");
      assert.equal(inputNode.props.focused, true);
      assert.equal(dialogCleared, 0);
      assert.equal(sessionUpdates.length, 0);

      // 2. Tab twice to preview pane, then Ctrl+Shift+Y copies raw ID and preserves preview focus
      emitKey({ name: "tab", shift: false });
      emitKey({ name: "tab", shift: false });
      assert.equal(inputNode.props.focused, false);
      assert.equal(previewNode.props.focused, true);

      emitKey({ ctrl: true, shift: true, name: "y" });
      assert.equal(copied.at(-1), "ses_archived00000000000000001");
      assert.equal(toasts.at(-1)?.title, "Copied session ID");
      assert.equal(previewNode.props.focused, true);
      assert.equal(sessionUpdates.length, 0);

      // 3. Unsupported terminal host reports warning toast with URI via pill click
      osc52Supported = false;
      const copyLinkPill = findNode(
        tree,
        (n) =>
          n.tag === "box" &&
          typeof n.props.onMouseUp === "function" &&
          collectText(n).includes("Copy link"),
      );
      assert.ok(copyLinkPill, "expected clickable Copy link pill");
      (copyLinkPill.props.onMouseUp as () => void)();
      assert.equal(toasts.at(-1)?.title, "Clipboard unavailable");
      assert.equal(toasts.at(-1)?.variant, "warning");
      assert.ok(
        toasts.at(-1)?.message.includes("opencode://session/ses_archived00000000000000001"),
      );
      assert.equal(sessionUpdates.length, 0);

      // 4. Enter opens archived session with matched message sync and NEVER calls unarchive
      emitKey({ name: "return" });
      assert.deepEqual(navigated, [
        { type: "session", sessionID: "ses_archived00000000000000001" },
      ]);
      assert.deepEqual(syncedMessages, ["ses_archived00000000000000001"]);
      assert.equal(sessionUpdates.length, 0);

      // 5. Explicit Ctrl+Shift+A unarchives the selected archived session
      emitKey({ ctrl: true, shift: true, name: "a" });
      await new Promise((r) => setTimeout(r, 80));
      assert.deepEqual(sessionUpdates, [
        { sessionID: "ses_archived00000000000000001", archived: false },
      ]);

      // 6. Fallback select dialog exposes ctrl+y and ctrl+shift+y actions
      osc52Supported = true;
      throwDialogShow = true;
      searchCommandRun!("");
      await new Promise((r) => setTimeout(r, 80));
      assert.ok(capturedSelectOptions?.actions, "expected fallback select actions");
      const linkAction = capturedSelectOptions!.actions!.find((a) => a.bind === "ctrl+y");
      const idAction = capturedSelectOptions!.actions!.find((a) => a.bind === "ctrl+shift+y");
      assert.ok(linkAction && idAction);
      linkAction.onTrigger("ses_active0000000000000000002");
      idAction.onTrigger("ses_active0000000000000000002");
      assert.equal(copied.at(-2), "opencode://session/ses_active0000000000000000002");
      assert.equal(copied.at(-1), "ses_active0000000000000000002");
    } finally {
      disposeRoot?.();
      hooks.deregister();
      if (prevDbEnv === undefined) {
        delete process.env.OPENCODE_DB_PATH;
      } else {
        process.env.OPENCODE_DB_PATH = prevDbEnv;
      }
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});
