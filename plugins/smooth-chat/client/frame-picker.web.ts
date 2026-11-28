import { buildBridgeScript } from "./frame-bridge";

type ExecuteJavaScript = (code: string, ...rest: unknown[]) => Promise<unknown>;

interface WebviewElement extends HTMLElement {
  executeJavaScript?: ExecuteJavaScript;
}

// Only Paseo's element selector script turns iframes off for the pick.
const SELECTOR_MARKER = "'.__paseo-select-mode iframe, ";

const patched = new Map<WebviewElement, { original: ExecuteJavaScript; own: boolean }>();

function patchWebview(webview: WebviewElement): void {
  const original = webview.executeJavaScript;
  if (patched.has(webview) || typeof original !== "function") return;
  patched.set(webview, { original, own: Object.hasOwn(webview, "executeJavaScript") });
  webview.executeJavaScript = function (code, ...rest) {
    const run = original.call(this, code, ...rest);
    if (typeof code !== "string" || !code.includes(SELECTOR_MARKER)) return run;
    return run.then(async (value) => {
      if ((value as { installed?: unknown } | null)?.installed === true) {
        await original.call(this, buildBridgeScript(code)).catch((error: unknown) => {
          console.warn("[smooth-chat] iframe bridge failed", error);
        });
      }
      return value;
    });
  };
}

function scan(root: ParentNode): void {
  root.querySelectorAll<WebviewElement>("webview").forEach(patchWebview);
}

// Paseo keeps browser webviews resident and reparents them, so watch the whole
// document instead of a single pane.
export function startFramePicker(): () => void {
  scan(document);
  const observer = new MutationObserver((records) => {
    for (const record of records) {
      record.addedNodes.forEach((node) => {
        if (node instanceof HTMLElement) {
          if (node.tagName === "WEBVIEW") patchWebview(node);
          else scan(node);
        }
      });
    }
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  return () => {
    observer.disconnect();
    patched.forEach(({ original, own }, webview) => {
      if (own) webview.executeJavaScript = original;
      else delete webview.executeJavaScript;
    });
    patched.clear();
  };
}
