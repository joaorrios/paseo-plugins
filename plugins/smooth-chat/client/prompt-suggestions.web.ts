// Claude Code's next-prompt suggestion for each chat on screen. Each host that has the feature
// on adds its `suggestions.wait` here; a composer watches its agent while it is mounted, and
// reads the suggestion to show as its placeholder. Tab takes it into the draft.
import type { Suggestion } from "../shared/prompt-suggestions";

export type WaitForSuggestion = (agentId: string, known: string) => Promise<Suggestion>;

interface Watch {
  count: number;
  /** Bumped to retire the running loop. */
  generation: number;
}

const RETRY_MS = 3000;
const key = (serverId: string, agentId: string) => `${serverId}\u0000${agentId}`;

export class SuggestionStore {
  private hosts = new Map<string, WaitForSuggestion>();
  private values = new Map<string, Suggestion>();
  /** Versions the user already took or sent; they stay hidden until the next one. */
  private used = new Map<string, string>();
  private watches = new Map<string, Watch>();
  private listeners = new Set<() => void>();
  private revision = 0;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  snapshot = () => this.revision;

  private notify() {
    this.revision += 1;
    for (const listener of this.listeners) listener();
  }

  addHost(serverId: string, wait: WaitForSuggestion): () => void {
    this.hosts.set(serverId, wait);
    for (const [watched, watch] of this.watches)
      if (watched.startsWith(`${serverId}\u0000`) && watch.count > 0) this.start(watched, watch);
    return () => {
      if (this.hosts.get(serverId) !== wait) return;
      this.hosts.delete(serverId);
      for (const stored of this.values.keys())
        if (stored.startsWith(`${serverId}\u0000`)) this.values.delete(stored);
      this.notify();
    };
  }

  get(serverId: string, agentId: string): string | null {
    const id = key(serverId, agentId);
    const value = this.values.get(id);
    if (!value?.suggestion || this.used.get(id) === value.version) return null;
    return value.suggestion;
  }

  /** Hides the current suggestion of the chat: taken into the draft, or a message was sent. */
  consume(serverId: string, agentId: string): void {
    const id = key(serverId, agentId);
    const value = this.values.get(id);
    if (!value?.suggestion || this.used.get(id) === value.version) return;
    this.used.set(id, value.version);
    this.notify();
  }

  watch(serverId: string, agentId: string): () => void {
    const id = key(serverId, agentId);
    let watch = this.watches.get(id);
    if (!watch) {
      watch = { count: 0, generation: 0 };
      this.watches.set(id, watch);
    }
    const current = watch;
    current.count += 1;
    if (current.count === 1) this.start(id, current);
    return () => {
      current.count -= 1;
      if (current.count > 0) return;
      current.generation += 1;
      if (this.watches.get(id) === current) this.watches.delete(id);
    };
  }

  private start(id: string, watch: Watch) {
    const generation = ++watch.generation;
    const [serverId, agentId] = id.split("\u0000") as [string, string];
    void this.loop(() => watch.generation !== generation, serverId, agentId, id);
  }

  private async loop(stopped: () => boolean, serverId: string, agentId: string, id: string) {
    while (!stopped()) {
      const wait = this.hosts.get(serverId);
      if (!wait) return;
      try {
        const known = this.values.get(id)?.version ?? "";
        const result = await wait(agentId, known);
        if (stopped()) return;
        const before = this.values.get(id);
        if (before?.version !== result.version || before?.suggestion !== result.suggestion) {
          this.values.set(id, result);
          this.notify();
        }
      } catch {
        if (stopped()) return;
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
      }
    }
  }
}
