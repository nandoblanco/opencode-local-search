"use strict";

export const SESSION_LINK_PREFIX = "opencode://session/";
const MAX_SESSION_ID_LENGTH = 256;
const SESSION_ID_PATTERN = /^ses[A-Za-z0-9._-]+$/;
const debug = false;

export function isValidSessionLinkId(sessionId: string): boolean {
  if (typeof sessionId !== "string") return false;
  if (sessionId.length === 0 || sessionId.length > MAX_SESSION_ID_LENGTH) return false;
  if (sessionId.includes("..")) return false;
  return SESSION_ID_PATTERN.test(sessionId);
}

export function buildSessionLink(sessionId: string): string | null {
  if (!isValidSessionLinkId(sessionId)) {
    if (debug) console.log("buildSessionLink: invalid session ID", sessionId);
    return null;
  }
  const uri = `${SESSION_LINK_PREFIX}${sessionId}`;
  try {
    const parsed = new URL(uri);
    if (
      parsed.protocol !== "opencode:" ||
      parsed.hostname !== "session" ||
      parsed.pathname !== `/${sessionId}` ||
      parsed.search !== "" ||
      parsed.hash !== ""
    ) {
      return null;
    }
  } catch {
    return null;
  }
  if (debug) console.log("buildSessionLink:", uri);
  return uri;
}

export interface TuiClipboardContext {
  readonly renderer?: {
    readonly isOsc52Supported?: () => boolean;
    readonly copyToClipboardOSC52?: (text: string, target?: number) => boolean;
  };
  readonly ui?: {
    readonly toast?: {
      readonly show?: (options: {
        readonly title?: string;
        readonly message: string;
        readonly variant?: "info" | "success" | "warning" | "error";
        readonly duration?: number;
      }) => void;
    };
  };
}

export type TuiCopyOutcome =
  | { readonly ok: true; readonly value: string }
  | {
      readonly ok: false;
      readonly reason: "invalid" | "unsupported" | "error";
      readonly value?: string;
      readonly error?: string;
    };

export function copyTextInTui(
  context: TuiClipboardContext | undefined,
  text: string,
): TuiCopyOutcome {
  const renderer = context?.renderer;
  if (!renderer || typeof renderer.copyToClipboardOSC52 !== "function") {
    if (debug) console.log("copyTextInTui: renderer OSC 52 clipboard API unavailable");
    return { ok: false, reason: "unsupported", value: text };
  }
  try {
    if (typeof renderer.isOsc52Supported === "function" && !renderer.isOsc52Supported()) {
      if (debug) console.log("copyTextInTui: terminal reported OSC 52 unsupported");
      return { ok: false, reason: "unsupported", value: text };
    }
    const copied = renderer.copyToClipboardOSC52(text);
    if (copied !== true) {
      if (debug) console.log("copyTextInTui: copyToClipboardOSC52 returned false");
      return { ok: false, reason: "unsupported", value: text };
    }
    if (debug) console.log("copyTextInTui: copied via OSC 52");
    return { ok: true, value: text };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (debug) console.error("copyTextInTui failed:", message);
    return { ok: false, reason: "error", value: text, error: message };
  }
}

export function copySessionValueInTui(
  context: TuiClipboardContext | undefined,
  sessionId: string,
  kind: "link" | "id",
): TuiCopyOutcome {
  const label = kind === "link" ? "session link" : "session ID";
  const value =
    kind === "link"
      ? buildSessionLink(sessionId)
      : typeof sessionId === "string"
        ? sessionId.trim()
        : "";
  const showToast = context?.ui?.toast?.show;

  if (!value) {
    showToast?.({
      title: `Unable to copy ${label}`,
      message: `Invalid session ID: ${sessionId || "(empty)"}`,
      variant: "error",
    });
    return { ok: false, reason: "invalid" };
  }

  const outcome = copyTextInTui(context, value);
  if (outcome.ok) {
    showToast?.({
      title: `Copied ${label}`,
      message: value,
      variant: "success",
    });
    return outcome;
  }

  if (outcome.reason === "unsupported") {
    showToast?.({
      title: "Clipboard unavailable",
      message: `Terminal host does not support OSC 52 clipboard copy. ${value}`,
      variant: "warning",
    });
    return outcome;
  }

  showToast?.({
    title: `Unable to copy ${label}`,
    message: outcome.error || "Clipboard copy failed",
    variant: "error",
  });
  return outcome;
}
