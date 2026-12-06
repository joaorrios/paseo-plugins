// Opens web links from agent chats in Paseo's own browser, in the workspace's side pane.
// The first link splits the workspace to the right; later links become tabs in that pane,
// because Paseo's "open to the side" remembers the pane it created. Desktop app only: the
// browser pane is an Electron webview.

import type { LinkBrowserModules } from "./host-contracts";
import { chatLinksBridge, resolveChatLink, type ChatLink } from "./chat-links-bridge";
import { translate } from "../shared/i18n";
import { PLUGIN_ID } from "../shared/comments";

const CHAT_SELECTOR = '[data-testid="agent-chat-scroll"]';

interface DesktopHost {
  platform?: string;
  opener?: { openUrl?(url: string): Promise<void> };
}

function desktopHost(): DesktopHost | null {
  const host = (window as Window & { paseoDesktop?: unknown }).paseoDesktop;
  return host && typeof host === "object" ? (host as DesktopHost) : null;
}

function isMac(): boolean {
  const platform = desktopHost()?.platform?.toLowerCase() ?? navigator.platform.toLowerCase();
  return platform.includes("mac") || platform === "darwin";
}

/** The http(s) link under the pointer, when it sits in an agent chat. */
function chatLinkAt(target: EventTarget | null): ChatLink | null {
  if (!(target instanceof Element)) return null;
  const anchor = target.closest("a[href]");
  if (!anchor?.closest(CHAT_SELECTOR)) return null;
  // The raw attribute: file links are relative and would resolve against the app's origin.
  const href = anchor.getAttribute("href") ?? "";
  return /^https?:\/\//i.test(href) ? { url: href, anchor } : null;
}

/** Opens what the bridge's resolvers say this link should open; the link itself otherwise. */
function openResolved(link: ChatLink, open: (url: string) => void): void {
  const url = resolveChatLink(link);
  if (typeof url === "string") open(url);
  else void url.then(open);
}

export const LINK_MENU_STYLES = `
.psc-link-menu { position:fixed; z-index:2147483000; display:flex; flex-direction:column; min-width:220px; max-width:min(360px,calc(100vw - 24px)); padding:4px; box-sizing:border-box; color:var(--psc-fg,#202024); background:var(--psc-card,#fff); border:1px solid var(--psc-border,#8884); border-radius:8px; box-shadow:0 6px 16px #0000002e; font:13px/1.4 system-ui,sans-serif; }
.psc-link-menu button { display:flex; align-items:center; justify-content:space-between; gap:16px; padding:6px 8px; border:0; border-radius:5px; background:none; color:inherit; font:inherit; text-align:left; cursor:default; }
.psc-link-menu button:hover:not(:disabled),.psc-link-menu button:focus-visible { background:var(--psc-control,#8882); outline:none; }
.psc-link-menu button:disabled { color:var(--psc-muted,#6b6b70); }
.psc-link-menu kbd { color:var(--psc-muted,#6b6b70); font:inherit; }
`;

export function installLinkBrowser(modules: LinkBrowserModules): () => void {
  const host = desktopHost();
  if (!host) return () => {};
  const mac = isMac();
  let closeMenu: (() => void) | null = null;

  function workspaceKey(): string | null {
    const route = modules.parseHostWorkspaceRouteFromPathname(location.pathname);
    return route ? `${route.serverId}:${route.workspaceId}` : null;
  }

  function openInPaseo(url: string, key: string) {
    const { browserId } = modules.createWorkspaceBrowser({ initialUrl: url });
    modules.openWorkspaceTargetBeside({
      workspaceKey: key,
      target: { kind: "browser", browserId },
    });
  }

  function openExternally(url: string) {
    const opener = host?.opener?.openUrl;
    if (typeof opener === "function") void opener(url);
    else window.open(url, "_blank", "noopener,noreferrer");
  }

  function onClick(event: MouseEvent) {
    if (event.button !== 0 || event.altKey || event.shiftKey) return;
    if (!(mac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey)) return;
    const link = chatLinkAt(event.target);
    const key = link && workspaceKey();
    if (!link || !key) return;
    // Capture phase: Paseo's own handler and Electron's new-window path never see it.
    event.preventDefault();
    event.stopImmediatePropagation();
    openResolved(link, (url) => openInPaseo(url, key));
  }

  function onContextMenu(event: MouseEvent) {
    const link = chatLinkAt(event.target);
    if (!link) return;
    const url = link.url;
    event.preventDefault();
    event.stopImmediatePropagation();
    closeMenu?.();
    closeMenu = showMenu(event.clientX, event.clientY, [
      {
        label: translate("openInPaseo"),
        shortcut: translate("clickShortcut", { key: mac ? "⌘" : "Ctrl" }),
        run: () => {
          const key = workspaceKey();
          if (key) openResolved(link, (resolved) => openInPaseo(resolved, key));
        },
        disabled: !workspaceKey(),
      },
      { label: translate("openExternally"), run: () => openResolved(link, openExternally) },
      { label: translate("copyLink"), run: () => void navigator.clipboard.writeText(url) },
    ]);
  }

  const style = document.createElement("style");
  style.textContent = LINK_MENU_STYLES;
  document.head.append(style);
  // Tells resolvers (Ports Plus) that ⌘-click and the menu are ours; we ask them first.
  const bridge = chatLinksBridge();
  bridge.openers.add(PLUGIN_ID);
  window.addEventListener("click", onClick, true);
  window.addEventListener("contextmenu", onContextMenu, true);
  return () => {
    bridge.openers.delete(PLUGIN_ID);
    window.removeEventListener("click", onClick, true);
    window.removeEventListener("contextmenu", onContextMenu, true);
    closeMenu?.();
    style.remove();
  };

  function showMenu(
    x: number,
    y: number,
    items: { label: string; shortcut?: string; disabled?: boolean; run(): void }[],
  ): () => void {
    const menu = document.createElement("div");
    menu.className = "psc-link-menu";
    menu.setAttribute("role", "menu");
    const buttons = items.map((item) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.disabled = Boolean(item.disabled);
      button.append(item.label);
      if (item.shortcut) {
        const kbd = document.createElement("kbd");
        kbd.textContent = item.shortcut;
        button.append(kbd);
      }
      button.addEventListener("click", () => {
        close();
        item.run();
      });
      return button;
    });
    menu.append(...buttons);
    const restore = document.activeElement;
    document.body.append(menu);
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(8, Math.min(x, innerWidth - width - 8))}px`;
    menu.style.top = `${Math.max(8, y + height + 8 > innerHeight ? y - height : y)}px`;
    buttons.find((button) => !button.disabled)?.focus();

    function onPointerDown(event: PointerEvent) {
      if (!menu.contains(event.target as Node)) close();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const enabled = buttons.filter((button) => !button.disabled);
      const index = enabled.indexOf(document.activeElement as HTMLButtonElement);
      const step = event.key === "ArrowDown" ? 1 : -1;
      enabled[(index + step + enabled.length) % enabled.length]?.focus();
    }
    function close() {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
      document.removeEventListener("scroll", close, true);
      const focused = menu.contains(document.activeElement);
      menu.remove();
      if (closeMenu === close) closeMenu = null;
      if (focused && restore instanceof HTMLElement && restore.isConnected) restore.focus();
    }
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    document.addEventListener("scroll", close, true);
    return close;
  }
}
