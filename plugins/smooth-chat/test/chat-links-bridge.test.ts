import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { CHAT_LINKS_KEY, chatLinksBridge, resolveChatLink } from "../client/chat-links-bridge";

const anchor = {} as Element;

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CHAT_LINKS_KEY];
});

test("a link without resolvers opens as written", () => {
  assert.equal(
    resolveChatLink({ url: "http://localhost:5173/", anchor }),
    "http://localhost:5173/",
  );
});

test("the first resolver that answers wins; null and throwing resolvers are skipped", () => {
  const bridge = chatLinksBridge();
  bridge.resolvers.add(() => null);
  bridge.resolvers.add(() => {
    throw new Error("broken");
  });
  bridge.resolvers.add(({ url }) => `http://127.0.0.1:4000/open?u=${encodeURIComponent(url)}`);
  bridge.resolvers.add(() => "http://never/");
  assert.equal(
    resolveChatLink({ url: "http://localhost:5173/", anchor }),
    "http://127.0.0.1:4000/open?u=http%3A%2F%2Flocalhost%3A5173%2F",
  );
});

test("a pending answer resolves, and falls back to the link when it fails or gives up", async () => {
  const bridge = chatLinksBridge();
  bridge.resolvers.add(async () => "http://127.0.0.1:4000/wait");
  assert.equal(await resolveChatLink({ url: "http://a/", anchor }), "http://127.0.0.1:4000/wait");
  bridge.resolvers.clear();
  bridge.resolvers.add(async () => null);
  assert.equal(await resolveChatLink({ url: "http://a/", anchor }), "http://a/");
  bridge.resolvers.clear();
  bridge.resolvers.add(() => Promise.reject(new Error("no")));
  assert.equal(await resolveChatLink({ url: "http://a/", anchor }), "http://a/");
});

test("copies of the bridge share one object through globalThis", () => {
  const first = chatLinksBridge();
  first.openers.add("smooth-chat");
  assert.ok(chatLinksBridge().openers.has("smooth-chat"));
});
