import assert from "node:assert/strict";
import { test } from "node:test";
import type { PluginClientContext } from "@getpaseo/plugin/client";
import { createNativeLibraryBridge } from "../client/native/library-bridge";

test("the Library's fallback chat skips Paseo 0.16 background agents", async () => {
  const agents = [
    { id: "chat", workspaceId: "w", lastActivityAt: "2026-11-16T10:00:00Z" },
    { id: "helper", workspaceId: "w", background: true, lastActivityAt: "2026-11-16T11:00:00Z" },
  ];
  const client = {
    paseo: {
      agents: {
        subscribe: () => () => {},
        list: async () => ({ entries: agents.map((agent) => ({ agent })) }),
      },
    },
  } as unknown as PluginClientContext;
  const { bridge, stop } = createNativeLibraryBridge(client, null, null);
  try {
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(bridge.focusedChat("srv", "w"), { serverId: "srv", agentId: "chat" });
  } finally {
    stop();
  }
});
