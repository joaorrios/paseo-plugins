// Claude Code's own next-prompt suggestion. The CLI emits a `prompt_suggestion` message after
// each turn when it starts with `--prompt-suggestions`; Paseo neither passes that flag nor keeps
// the message. Turning suggestions on points Paseo's Claude command (agents.providers.claude.command
// in the daemon config) at a small tap in this plugin's data folder. The tap starts the real
// Claude with the flag and leaves the latest suggestion of each agent in `agents/<id>.json`,
// which `suggestions.wait` serves. Turning them off gives the provider its command back.
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { Suggestion, SuggestionStatus } from "../shared/prompt-suggestions";
import {
  ACTIVE_FILE,
  AGENTS_DIR,
  LAUNCHER_FILE,
  LEGACY_LAUNCHER_FILE,
  TAP_CONFIG_FILE,
  TAP_FILE,
  TAP_SOURCE,
  launcherSource,
} from "./claude-tap";
import { pluginDataDir } from "./data-dir";

type PaseoApi = PluginHandlerContext["paseo"];

interface TapConfig {
  enabled: boolean;
  /** The Claude command the provider had before the tap, run in place of `claude`. */
  next: string[] | null;
}

interface ProviderOverride {
  command?: unknown;
  [key: string]: unknown;
}

const POLL_MS = 300;

// One change of the Claude command at a time: the user's switch, the sync on start and the
// release on stop all read the config and then write it.
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(work: () => Promise<T>): Promise<T> {
  const pending = queue.then(work);
  queue = pending.catch(() => undefined);
  return pending;
}
const STALE_MS = 7 * 24 * 60 * 60 * 1000;
const AGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function suggestionsDir(): string {
  return pluginDataDir("prompt-suggestions");
}

/**
 * The launcher Smooth Chat 1.1.1 and earlier installed; the Claude command may still point at it.
 * Turning suggestions on moves the command to the current launcher, and off restores it.
 */
function legacyLaunchers(dir: string): string[] {
  return [path.join(dir, LEGACY_LAUNCHER_FILE)];
}

async function writeIfChanged(file: string, content: string): Promise<void> {
  const current = await readFile(file, "utf8").catch(() => null);
  if (current === content) return;
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

/**
 * Writes the tap and its launchers; a launcher runs the tap with this plugin's own Node. The old
 * `claude-tap.sh` stays beside the current `bin/claude`, so a Claude command not yet moved still
 * starts Claude.
 */
export async function writeTap(dir = suggestionsDir(), next?: string[] | null): Promise<string> {
  await mkdir(path.join(dir, AGENTS_DIR), { recursive: true });
  const tap = path.join(dir, TAP_FILE);
  await writeIfChanged(tap, TAP_SOURCE);
  const fallback = next === undefined ? (await readTapConfig(dir)).next : next;
  const source = launcherSource(
    process.execPath,
    Boolean(process.versions.electron),
    tap,
    fallback,
  );
  for (const file of [LEGACY_LAUNCHER_FILE, LAUNCHER_FILE]) {
    const launcher = path.join(dir, file);
    await mkdir(path.dirname(launcher), { recursive: true });
    await writeIfChanged(launcher, source);
    await chmod(launcher, 0o755);
  }
  return path.join(dir, LAUNCHER_FILE);
}

async function readTapConfig(dir: string): Promise<TapConfig> {
  try {
    const parsed = JSON.parse(
      await readFile(path.join(dir, TAP_CONFIG_FILE), "utf8"),
    ) as Partial<TapConfig>;
    const next =
      Array.isArray(parsed.next) && parsed.next.every((part) => typeof part === "string")
        ? parsed.next
        : null;
    return { enabled: parsed.enabled === true, next: next?.length ? next : null };
  } catch {
    return { enabled: false, next: null };
  }
}

async function writeTapConfig(dir: string, config: TapConfig): Promise<void> {
  await mkdir(dir, { recursive: true });
  await writeIfChanged(path.join(dir, TAP_CONFIG_FILE), `${JSON.stringify(config, null, 2)}\n`);
}

async function claudeOverride(paseo: PaseoApi): Promise<ProviderOverride> {
  const { config } = await paseo.config.get();
  return (config as { providers?: Record<string, ProviderOverride> }).providers?.claude ?? {};
}

function commandOf(override: ProviderOverride): string[] | null {
  const { command } = override;
  return Array.isArray(command) &&
    command.length > 0 &&
    command.every((part) => typeof part === "string")
    ? command
    : null;
}

/**
 * The config API merges provider fields and has no way to drop one, so a provider that had no
 * command of its own is removed and written back without it. The second patch puts the same
 * entry back in the running config, which the removal leaves without it until a reload.
 */
async function dropCommand(paseo: PaseoApi, override: ProviderOverride): Promise<void> {
  const { command: _command, ...rest } = override;
  await paseo.config.patch({ removeProviders: ["claude"], providers: { claude: rest } } as never);
  await paseo.config.patch({ providers: { claude: rest } } as never);
}

async function configureNow(
  paseo: PaseoApi,
  enabled: boolean,
  dir = suggestionsDir(),
): Promise<SuggestionStatus> {
  const launcher = path.join(dir, LAUNCHER_FILE);
  try {
    const tap = await readTapConfig(dir);
    const override = await claudeOverride(paseo);
    const command = commandOf(override);
    const current = command?.length === 1 && command[0] === launcher;
    const ours =
      current || (command?.length === 1 && legacyLaunchers(dir).includes(command[0] as string));
    if (enabled) {
      // Keep a command the user set, so the tap runs it instead of `claude`.
      const next = ours ? tap.next : command;
      await writeTap(dir, next);
      await writeTapConfig(dir, { enabled: true, next });
      markRunning(dir);
      if (!current)
        await paseo.config.patch({ providers: { claude: { command: [launcher] } } } as never);
      return { enabled: true, installed: true, error: null };
    }
    // Off first: a Claude started before the config changes runs without the flag.
    await writeTapConfig(dir, { ...tap, enabled: false });
    if (ours) {
      if (tap.next)
        await paseo.config.patch({ providers: { claude: { command: tap.next } } } as never);
      else await dropCommand(paseo, override);
    }
    return { enabled: false, installed: false, error: null };
  } catch (error) {
    const command = commandOf(await claudeOverride(paseo).catch(() => ({})));
    return {
      enabled,
      installed: command?.length === 1 && command[0] === launcher,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

async function readSuggestion(dir: string, agentId: string): Promise<Suggestion> {
  try {
    const record = JSON.parse(
      await readFile(path.join(dir, AGENTS_DIR, `${agentId}.json`), "utf8"),
    ) as { suggestion?: unknown; uuid?: unknown };
    if (typeof record.suggestion !== "string" || !record.suggestion.trim())
      return { version: "", suggestion: null };
    return {
      version: typeof record.uuid === "string" && record.uuid ? record.uuid : record.suggestion,
      suggestion: record.suggestion.trim(),
    };
  } catch {
    return { version: "", suggestion: null };
  }
}

export async function waitForSuggestion(
  input: { agentId: string; known: string; timeoutMs: number },
  signal?: AbortSignal,
  dir = suggestionsDir(),
): Promise<Suggestion> {
  if (!AGENT_ID.test(input.agentId)) return { version: "", suggestion: null };
  const deadline = Date.now() + input.timeoutMs;
  for (;;) {
    const current = await readSuggestion(dir, input.agentId);
    if (current.version !== input.known || Date.now() >= deadline || signal?.aborted)
      return current;
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

/**
 * Gives the Claude provider its own command back when it points at the launcher, and leaves the
 * user's choice (on or off) as it is. For a plugin that stops: disabled, removed, reloaded or the
 * daemon closing. True when the command was changed.
 */
async function releaseNow(paseo: PaseoApi, dir: string): Promise<boolean> {
  const tap = await readTapConfig(dir);
  const override = await claudeOverride(paseo);
  const command = commandOf(override);
  const launcher = path.join(dir, LAUNCHER_FILE);
  const ours =
    command?.length === 1 &&
    (command[0] === launcher || legacyLaunchers(dir).includes(command[0] as string));
  if (!ours) return false;
  if (tap.next) await paseo.config.patch({ providers: { claude: { command: tap.next } } } as never);
  else await dropCommand(paseo, override);
  return true;
}

/**
 * Makes the Claude command match the user's choice once the plugin can reach Paseo: on points it
 * at the launcher (again, after `releaseCommand`), off gives the provider its own back.
 */
export function syncSuggestions(paseo: PaseoApi, dir = suggestionsDir()): Promise<void> {
  return serial(async () => {
    if (!existsSync(path.join(dir, TAP_CONFIG_FILE))) return;
    const { enabled } = await readTapConfig(dir);
    if (enabled) await configureNow(paseo, true, dir);
    else await releaseNow(paseo, dir);
  });
}

/** Turns prompt suggestions on or off, pointing the Claude command at the launcher or back. */
export function configureSuggestions(
  paseo: PaseoApi,
  enabled: boolean,
  dir = suggestionsDir(),
): Promise<SuggestionStatus> {
  return serial(() => configureNow(paseo, enabled, dir));
}

export function releaseCommand(paseo: PaseoApi, dir = suggestionsDir()): Promise<boolean> {
  return serial(() => releaseNow(paseo, dir));
}

/** `active.json` while this plugin process runs; the tap captures nothing without it. */
export function markRunning(dir = suggestionsDir(), pid = process.pid): void {
  if (!existsSync(path.join(dir, TAP_CONFIG_FILE))) return;
  writeFileSync(path.join(dir, ACTIVE_FILE), JSON.stringify({ pid }));
}

export function markStopped(dir = suggestionsDir()): void {
  rmSync(path.join(dir, ACTIVE_FILE), { force: true });
}

/** Refreshes the tap after a plugin update and drops suggestions of agents long idle. */
export async function startSuggestions(dir = suggestionsDir()): Promise<void> {
  if (!existsSync(path.join(dir, TAP_CONFIG_FILE))) return;
  await writeTap(dir);
  markRunning(dir);
  const agents = path.join(dir, AGENTS_DIR);
  for (const name of await readdir(agents).catch(() => [] as string[])) {
    const file = path.join(agents, name);
    const info = await stat(file).catch(() => null);
    if (info && Date.now() - info.mtimeMs > STALE_MS) await unlink(file).catch(() => undefined);
  }
}
