// A bridge in globalThis between plugins that touch links in agent chats. Smooth Chat decides HOW
// a link opens (⌘-click and its menu open Paseo's browser beside the chat); another plugin may
// decide WHAT opens. Ports Plus uses it for loopback links in the chat of an agent on another
// host: it answers with a page on this computer that forwards the port first.
//
// The same key and shape live in plugins/port-forward/client/links.ts; change both together.

export interface ChatLink {
  /** The raw href. */
  url: string;
  anchor: Element;
}
/** A replacement URL for the link, or null to leave it alone. */
export type ChatLinkResolver = (link: ChatLink) => string | Promise<string | null> | null;
export interface ChatLinksBridge {
  resolvers: Set<ChatLinkResolver>;
  /** Plugins that open modified clicks and menu choices themselves, after asking resolvers. */
  openers: Set<string>;
}

export const CHAT_LINKS_KEY = Symbol.for("paseo-plugins.chat-links.v1");

export function chatLinksBridge(): ChatLinksBridge {
  const scope = globalThis as unknown as Record<symbol, ChatLinksBridge | undefined>;
  const bridge = (scope[CHAT_LINKS_KEY] ??= { resolvers: new Set(), openers: new Set() });
  bridge.resolvers ??= new Set();
  bridge.openers ??= new Set();
  return bridge;
}

/**
 * The URL to open for a chat link: the first resolver's answer, or the link itself. A resolver
 * that throws or rejects is skipped.
 */
export function resolveChatLink(link: ChatLink): string | Promise<string> {
  for (const resolver of chatLinksBridge().resolvers) {
    let answer: ReturnType<ChatLinkResolver>;
    try {
      answer = resolver(link);
    } catch {
      continue;
    }
    if (answer === null || answer === undefined) continue;
    if (typeof answer === "string") return answer;
    return answer.then(
      (url) => url ?? link.url,
      () => link.url,
    );
  }
  return link.url;
}
