// Claude Code's own next-prompt suggestion. The CLI emits a `prompt_suggestion` message after
// each turn when it starts with `--prompt-suggestions`; Paseo neither passes that flag nor keeps
// the message. Turning suggestions on points Paseo's Claude command (agents.providers.claude.command
// in the daemon config) at a small tap in this plugin's data folder. The tap starts the real
// Claude with the flag and leaves the latest suggestion of each agent in `agents/<id>.json`,
// which `suggestions.wait` serves. Turning them off gives the provider its command back.
import { existsSync } from "node:fs";
import { chmod, mkdir, readdir, readFile, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import type { Suggestion, SuggestionStatus } from "../shared/prompt-suggestions";
import {
  AGENTS_DIR,
  LAUNCHER_FILE,
  TAP_CONFIG_FILE,
  TAP_FILE,
  TAP_SOURCE,
  launcherSource,
} from "./claude-tap";
import { LEGACY_PLUGIN_IDS } from "../shared/comments";
import { pluginDataDir } from "./legacy";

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
const STALE_MS = 7 * 24 * 60 * 60 * 1000;
const AGENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export function suggestionsDir(): string {
  return pluginDataDir("prompt-suggestions");
}

/** Launchers an earlier plugin ID installed; the Claude command may still point at one. */
function legacyLaunchers(dir: string): string[] {
  if (path.resolve(dir) !== path.resolve(suggestionsDir())) return [];
  return LEGACY_PLUGIN_IDS.map((id) =>
    path.join(pluginDataDir("prompt-suggestions", id), LAUNCHER_FILE),
  );
}

async function writeIfChanged(file: string, content: string): Promise<void> {
  const current = await readFile(file, "utf8").catch(() => null);
  if (current === content) return;
  const temporary = `${file}.${process.pid}.tmp`;
  await writeFile(temporary, content);
  await rename(temporary, file);
}

/** Writes the tap and its launcher; the launcher runs the tap with this plugin's own Node. */
export async function writeTap(dir = suggestionsDir()): Promise<string> {
  await mkdir(path.join(dir, AGENTS_DIR), { recursive: true });
  const tap = path.join(dir, TAP_FILE);
  const launcher = path.join(dir, LAUNCHER_FILE);
  await writeIfChanged(tap, TAP_SOURCE);
  await writeIfChanged(
    launcher,
    launcherSource(process.execPath, Boolean(process.versions.electron), tap),
  );
  await chmod(launcher, 0o755);
  return launcher;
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

export async function configureSuggestions(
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
      await writeTap(dir);
      // Keep a command the user set, so the tap runs it instead of `claude`.
      await writeTapConfig(dir, { enabled: true, next: ours ? tap.next : command });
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

/** Refreshes the tap after a plugin update and drops suggestions of agents long idle. */
export async function startSuggestions(dir = suggestionsDir()): Promise<void> {
  if (!existsSync(path.join(dir, TAP_CONFIG_FILE))) return;
  await writeTap(dir);
  const agents = path.join(dir, AGENTS_DIR);
  for (const name of await readdir(agents).catch(() => [] as string[])) {
    const file = path.join(agents, name);
    const info = await stat(file).catch(() => null);
    if (info && Date.now() - info.mtimeMs > STALE_MS) await unlink(file).catch(() => undefined);
  }
}
