// Vendored from ui-kit/ in paseo-plugins. Edit there, then run `npm run sync:ui-kit`.
// Per-client values: what one app (this browser, this desktop window, this phone) remembers for
// itself, such as the last tab or which features are on. Never synced through the host.
// Web and desktop keep them in localStorage; native clients keep them for the session only,
// because plugins have no native persistent store.
import { Platform } from "react-native";

type Listener = () => void;

interface WebStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function webStorage(): WebStorage | null {
  if (Platform.OS !== "web") return null;
  try {
    return (globalThis as { localStorage?: WebStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

const memory = new Map<string, string>();
const listeners = new Map<string, Set<Listener>>();

export interface ClientStore {
  get<T>(key: string, fallback: T, accept?: (value: unknown) => value is T): T;
  set(key: string, value: unknown): void;
  subscribe(key: string, listener: Listener): () => void;
}

/** A store namespaced by plugin ID, so two plugins never share keys. */
export function clientStore(pluginId: string): ClientStore {
  const full = (key: string) => `paseo-plugin:${pluginId}:${key}`;
  return {
    get(key, fallback, accept) {
      const raw = webStorage()?.getItem(full(key)) ?? memory.get(full(key)) ?? null;
      if (raw === null) return fallback;
      try {
        const value: unknown = JSON.parse(raw);
        if (accept ? accept(value) : typeof value === typeof fallback)
          return value as typeof fallback;
      } catch {
        // A damaged value falls back to the default.
      }
      return fallback;
    },
    set(key, value) {
      const raw = JSON.stringify(value);
      memory.set(full(key), raw);
      try {
        webStorage()?.setItem(full(key), raw);
      } catch {
        // Quota or privacy mode: the memory copy still holds for this session.
      }
      for (const listener of listeners.get(full(key)) ?? []) listener();
    },
    subscribe(key, listener) {
      const set = listeners.get(full(key)) ?? new Set<Listener>();
      set.add(listener);
      listeners.set(full(key), set);
      return () => {
        set.delete(listener);
      };
    },
  };
}
