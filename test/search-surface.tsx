import { createRoot, createSignal, For, Show } from "solid-js";
import { render } from "solid-js/web";
import search from "../src/gui";
import { Panel, Style } from "@opencode/plugin/gui";

const ARCHIVED_ID = "ses_archived00000000000000001";
const ACTIVE_ID = "ses_active0000000000000000002";
const INVALID_ID = "legacy-invalid-id";

const calls: any[] = [];
const copied: string[] = [];
const openedTabs: any[] = [];
let archived = true;
let failUnarchive = false;
let failCopy = false;
let includeInvalid = false;

const [activeToast, setActiveToast] = createSignal<{
  variant?: string;
  title?: string;
  description?: string;
} | null>(null);

const iconGlyphs: Record<string, string> = {
  copy: "⧉",
  link: "⛓",
  refresh: "↻",
};

const client = {
  session: {
    async update(input: any) {
      calls.push(input);
      if (failUnarchive) throw new Error("Restore failed");
      archived = false;
    },
  },
  rpc: () => ({
    async query(input: any) {
      calls.push(input);
      const base = [
        {
          id: ARCHIVED_ID,
          title: "Archived architecture discussion",
          archived,
          contextTokens: 42000,
          totalTokens: 310000,
          timeCreated: 1_760_000_000_000,
          timeUpdated: 1_760_000_200_000,
          bestSnippet: "Verify opencode://session deep link preserves archive state.",
          matches: [
            {
              messageId: "msg_arch_1",
              role: "user",
              kind: "message",
              timeCreated: 1_760_000_180_000,
              snippet: "Verify opencode://session deep link preserves archive state.",
              matchedTerm: "archive",
            },
            {
              messageId: "msg_arch_2",
              role: "assistant",
              kind: "tool",
              toolName: "edit",
              timeCreated: 1_760_000_195_000,
              snippet: "[edit] src/gui.tsx: added Copy session link beside Copy session ID.",
              matchedTerm: "link",
            },
          ],
        },
        {
          id: ACTIVE_ID,
          title: "Active implementation",
          archived: false,
          contextTokens: 12000,
          totalTokens: 70000,
          timeCreated: 1_760_000_100_000,
          timeUpdated: 1_760_000_150_000,
          bestSnippet: "Full-text and regex search across local SQLite history.",
          matches: [
            {
              messageId: "msg_act_1",
              role: "assistant",
              kind: "message",
              timeCreated: 1_760_000_150_000,
              snippet: "Full-text and regex search across local SQLite history.",
              matchedTerm: "search",
            },
          ],
        },
      ];
      if (includeInvalid) {
        base.push({
          id: INVALID_ID,
          title: "Legacy malformed ID record",
          archived: false,
          contextTokens: 1000,
          totalTokens: 2000,
          timeCreated: 1_760_000_050_000,
          timeUpdated: 1_760_000_060_000,
          bestSnippet: "Session ID does not match OpenCode deep-link format.",
          matches: [],
        });
      }
      const results = base.map((s) => ({
        ...s,
        directory: "/example/project",
        directoryNorm: "/example/project",
        tools: ["edit"],
        files: ["src/gui.tsx"],
        entryCount: Math.max(1, s.matches.length),
        score: 1,
        bestRole: "user",
        bestMessageId: s.matches[0]?.messageId,
        totalMatches: s.matches.length,
        recentEntries: [
          {
            id: `${s.id}:1`,
            messageId: s.matches[0]?.messageId,
            role: "user",
            kind: "message",
            text: s.bestSnippet,
            timeCreated: s.timeUpdated,
          },
        ],
        matchBadge: "message",
      }));
      if (input.sort === "newest" || input.sort === "title") results.reverse();
      return {
        totalSessions: results.length,
        loadedAt: Date.now(),
        results,
        parsed: {
          raw: input.query ?? "",
          terms: input.query ? String(input.query).trim().split(/\s+/) : [],
          fuzzyTerms: [],
          role: "all",
          effectiveMode: "smart",
        },
      };
    },
  }),
};

const ui = {
  TextInput: (p: any) => (
    <input
      aria-label={p.label}
      placeholder={p.placeholder}
      value={p.value}
      onInput={(e) => p.onInput(e.currentTarget.value)}
    />
  ),
  Button: (p: any) => (
    <button type="button" disabled={p.busy} onClick={p.onClick}>
      {p.children}
    </button>
  ),
  IconButton: (p: any) => (
    <button
      type="button"
      aria-label={p.label ?? p.icon}
      title={p.label ?? p.icon}
      data-icon={p.icon}
      onClick={p.onClick}
    >
      {iconGlyphs[p.icon] ?? "·"}
    </button>
  ),
  Icon: () => <span aria-hidden="true">·</span>,
  Tooltip: (p: any) => p.children,
  Loader: () => <span>Loading</span>,
  Menu: (p: any) => (
    <details>
      <summary>{p.label}</summary>
      <div role="menu">
        <For each={p.items}>
          {(item) => (
            <button
              type="button"
              role="menuitem"
              onClick={(e) => {
                e.currentTarget.closest("details")!.open = false;
                item.onSelect?.();
              }}
            >
              {item.label}
            </button>
          )}
        </For>
      </div>
    </details>
  ),
};

const style = document.createElement("style");
style.textContent =
  "body{margin:0;background:#141417;color:#ededf0;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}" +
  "#app{height:100vh;position:relative}" +
  "button,input,summary{font:inherit;color:inherit}" +
  "button,summary{cursor:pointer;background:#25252c;border:1px solid #555;padding:6px 10px;border-radius:4px}" +
  "button:focus-visible,input:focus-visible,summary:focus-visible{outline:2px solid #3b82f6;outline-offset:1px}" +
  "input{box-sizing:border-box;width:100%;padding:8px 10px;background:#1c1c21;border:1px solid #555;border-radius:6px}" +
  "details{position:relative}details [role=menu]{position:absolute;z-index:20;background:#25252c;min-width:180px;display:flex;flex-direction:column}" +
  ".test-toast{position:fixed;right:14px;bottom:14px;z-index:50;max-width:min(420px,calc(100vw - 28px));padding:10px 12px;border-radius:8px;border:1px solid #3f3f46;background:#1c1c21;color:#ededf0;box-shadow:0 8px 24px rgba(0,0,0,.45);font-size:12px}" +
  ".test-toast--success{border-color:#22c55e}.test-toast--error{border-color:#ef4444}" +
  ".test-toast-title{font-weight:600;margin-bottom:2px}.test-toast-desc{color:#a1a1aa;word-break:break-all}";
document.head.append(style);

createRoot(() =>
  search.setup!({
    id: "search",
    ui,
    client,
    sessions: {
      current: () => ({
        id: "ses_current000000000000000000",
        server: { id: "https://remote.example", client },
      }),
    },
    appearance: { mode: () => "dark" },
    servers: {
      list: () => ["sidecar", "https://remote.example"],
      get: (id: string) =>
        id === "sidecar"
          ? { id, builtin: true, client }
          : { id, builtin: false, client },
    },
    system: {
      async copy(text: string) {
        if (failCopy) throw new Error("Clipboard permission denied");
        copied.push(text);
      },
    },
    tabs: {
      open(session: any, opts: any) {
        openedTabs.push({ session, opts });
      },
    },
    toast: {
      show: (message: any) => {
        calls.push(message);
        setActiveToast(message);
      },
    },
    layout: {},
    t: (s: string) => s,
    add(kind: any, value: any) {
      if (kind === Style) {
        const sheet = document.createElement("style");
        sheet.textContent = value;
        document.head.append(sheet);
      }
      if (kind === Panel) {
        render(
          () => (
            <>
              {value.render()}
              <Show when={activeToast()}>
                {(toast) => (
                  <div
                    role="status"
                    class={`test-toast test-toast--${toast().variant ?? "default"}`}
                  >
                    <div class="test-toast-title">{toast().title}</div>
                    <Show when={toast().description}>
                      <div class="test-toast-desc">{toast().description}</div>
                    </Show>
                  </div>
                )}
              </Show>
            </>
          ),
          document.getElementById("app")!,
        );
      }
    },
  } as any),
);

(window as any).surfaceTest = {
  ARCHIVED_ID,
  ACTIVE_ID,
  INVALID_ID,
  calls,
  copied,
  openedTabs,
  setFail(value: boolean) {
    failUnarchive = value;
  },
  setCopyFail(value: boolean) {
    failCopy = value;
  },
  setIncludeInvalid(value: boolean) {
    includeInvalid = value;
  },
  clearToast() {
    setActiveToast(null);
  },
};
