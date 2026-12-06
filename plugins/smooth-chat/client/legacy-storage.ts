// Smooth Chat was Chat Plus, ID `session-comments`, until Smooth Chat 1.0.0. This client's own values (feature
// switches, the command and file blocks of each draft) live in localStorage under that ID. On the
// first start they are copied to the new keys, only where the new key is still missing; the old
// keys stay as the way back. Native clients keep these values for the session only: nothing to copy.
import { LEGACY_PLUGIN_IDS, PLUGIN_ID } from "../shared/comments";

interface KeyStorage {
  readonly length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function storage(): KeyStorage | null {
  try {
    return (globalThis as { localStorage?: KeyStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** The new key for an old one, or null when the key is not this plugin's. */
export function renamedKey(key: string): string | null {
  for (const legacy of LEGACY_PLUGIN_IDS) {
    if (key.startsWith(`paseo-plugin:${legacy}:`))
      return `paseo-plugin:${PLUGIN_ID}:${key.slice(`paseo-plugin:${legacy}:`.length)}`;
    if (key === `${legacy}:composer-tokens`) return `${PLUGIN_ID}:composer-tokens`;
  }
  return null;
}

/** Copies the old ID's keys to the new ones; returns the keys it copied. */
export function migrateLegacyStorage(store: KeyStorage | null = storage()): string[] {
  if (!store) return [];
  const copied: string[] = [];
  try {
    const keys: string[] = [];
    for (let index = 0; index < store.length; index += 1) {
      const key = store.key(index);
      if (key) keys.push(key);
    }
    for (const key of keys) {
      const target = renamedKey(key);
      if (!target || store.getItem(target) !== null) continue;
      const value = store.getItem(key);
      if (value === null) continue;
      store.setItem(target, value);
      copied.push(target);
    }
  } catch (error) {
    console.warn("[smooth-chat] copying the old ID's local values", error);
  }
  if (copied.length) console.info("[smooth-chat] copied from the old ID", copied.join(", "));
  return copied;
}
