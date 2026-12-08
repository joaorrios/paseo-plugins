// The program Paseo runs in place of `claude` while prompt suggestions are on. It starts the
// real Claude Code with `--prompt-suggestions` and copies its output to Paseo unchanged. Paseo
// drops the `prompt_suggestion` lines it does not know; the tap keeps the latest one per agent
// in a file the plugin reads. The plugin writes this source next to its data, outside the plugin
// folder, so Claude keeps working if the plugin is removed while the provider still points here.
//
// It is plain CommonJS with no dependencies, kept as text so the daemon's plugin bundler leaves
// it alone. `test/prompt-suggestions.test.ts` runs it against a fake Claude.
import path from "node:path";

export const TAP_FILE = "claude-tap.cjs";
/**
 * The launcher is named `claude` and the provider command is just its path: Paseo's Claude usage
 * source treats any other name, or a command with arguments, as a wrapper with its own login and
 * stops reading the local one, which hides Claude from the usage display.
 */
export const LAUNCHER_FILE = path.join("bin", "claude");
/** The launcher up to Smooth Chat 1.1.1; still written so a provider not yet moved keeps working. */
export const LEGACY_LAUNCHER_FILE = "claude-tap.sh";
export const TAP_CONFIG_FILE = "tap.json";
/**
 * Written while the plugin runs (`{ pid }`) and removed when it stops. Without it, or with its
 * process gone, the tap runs Claude untouched: a disabled or removed plugin changes nothing.
 */
export const ACTIVE_FILE = "active.json";
export const AGENTS_DIR = "agents";

export const TAP_SOURCE = String.raw`"use strict";
// Written by Smooth Chat. Runs Claude Code and keeps its prompt suggestions.
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { StringDecoder } = require("node:string_decoder");

const DIR = __dirname;
const AGENTS = path.join(DIR, "agents");
const LINE_LIMIT = 64 * 1024;
const MARK = '"type":"prompt_suggestion"';
const ACTIVITY = /"type":"(?:assistant|user|stream_event|result)"|"subtype":"init"/;

let config = {};
try {
  config = JSON.parse(fs.readFileSync(path.join(DIR, "tap.json"), "utf8")) || {};
} catch {}

// Smooth Chat is running on this host: its process wrote active.json and is still alive.
function pluginRunning() {
  try {
    const { pid } = JSON.parse(fs.readFileSync(path.join(DIR, "active.json"), "utf8")) || {};
    if (!Number.isInteger(pid) || pid <= 0) return false;
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return Boolean(error && error.code === "EPERM");
  }
}

const env = { ...process.env };
if (env.PSC_TAP_ELECTRON === "1") {
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.PSC_TAP_ELECTRON;
}
const args = process.argv.slice(2);

// The launcher in bin/ is named "claude"; the lookup skips this folder so it never runs itself.
let REAL_DIR = DIR;
try {
  REAL_DIR = fs.realpathSync(DIR);
} catch {}

function insideTap(file) {
  try {
    const real = fs.realpathSync(file);
    return real === REAL_DIR || real.startsWith(REAL_DIR + path.sep);
  } catch {
    return false;
  }
}

// One of this folder's own launchers, which run this tap again.
function launcher(file) {
  try {
    const real = fs.realpathSync(file);
    return real === path.join(REAL_DIR, "bin", "claude") || real === path.join(REAL_DIR, "claude-tap.sh");
  } catch {
    return false;
  }
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile() && !insideTap(file);
  } catch {
    return false;
  }
}

// Paseo looks for "claude" on the daemon's PATH; the tap gets the same PATH.
function findClaude() {
  const names = process.platform === "win32" ? ["claude.exe", "claude.cmd", "claude"] : ["claude"];
  for (const dir of (env.PATH || "").split(path.delimiter)) {
    if (!dir) continue;
    for (const name of names) {
      const file = path.join(dir, name);
      if (executable(file)) return file;
    }
  }
  const home = env.HOME || require("node:os").homedir();
  for (const file of [path.join(home, ".local", "bin", "claude"), path.join(home, ".claude", "local", "claude")])
    if (executable(file)) return file;
  return null;
}

function pair(flag, value) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] === flag && args[i + 1] === value) return true;
    if (args[i] === flag + "=" + value) return true;
  }
  return false;
}

const next = Array.isArray(config.next) && config.next.length > 0 && config.next.every((part) => typeof part === "string") && !launcher(config.next[0]) ? config.next : null;
const command = next ? next[0] : findClaude();
if (!command) {
  process.stderr.write("Smooth Chat: Claude Code was not found on PATH.\n");
  process.exit(127);
}
const agentId = typeof env.PASEO_AGENT_ID === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(env.PASEO_AGENT_ID) ? env.PASEO_AGENT_ID : null;
const session = pair("--output-format", "stream-json") && pair("--input-format", "stream-json");
const capture = config.enabled === true && session && agentId !== null && pluginRunning();
const childArgs = [...(next ? next.slice(1) : []), ...args];
if (capture && !childArgs.includes("--prompt-suggestions")) childArgs.push("--prompt-suggestions");

const child = spawn(command, childArgs, {
  env,
  stdio: ["inherit", capture ? "pipe" : "inherit", "inherit"],
  windowsHide: true,
});

const forwarded = ["SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT"];
const relay = (signal) => {
  try {
    child.kill(signal);
  } catch {}
};
for (const signal of forwarded) process.on(signal, relay);

child.on("error", (error) => {
  process.stderr.write("Smooth Chat: could not start Claude Code: " + error.message + "\n");
  process.exit(127);
});
child.on("close", (code, signal) => {
  for (const name of forwarded) process.off(name, relay);
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 1;
});

if (capture) {
  const file = path.join(AGENTS, agentId + ".json");
  let held = false;
  try {
    held = fs.existsSync(file);
  } catch {}
  const save = (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || message.type !== "prompt_suggestion" || typeof message.suggestion !== "string") return;
    const text = message.suggestion.trim();
    if (!text) return;
    const record = {
      agentId,
      suggestion: text,
      uuid: typeof message.uuid === "string" ? message.uuid : String(Date.now()),
      sessionId: typeof message.session_id === "string" ? message.session_id : null,
      at: Date.now(),
    };
    try {
      fs.mkdirSync(AGENTS, { recursive: true });
      const temporary = file + "." + process.pid + ".tmp";
      fs.writeFileSync(temporary, JSON.stringify(record));
      fs.renameSync(temporary, file);
      held = true;
    } catch {}
  };
  // A suggestion stands until the agent works again.
  const clear = () => {
    if (!held) return;
    held = false;
    try {
      fs.unlinkSync(file);
    } catch {}
  };
  const decoder = new StringDecoder("utf8");
  let line = "";
  let head = "";
  let long = false;
  const finish = () => {
    const text = long ? head : line;
    if (!long && text.includes(MARK)) save(text);
    else if (ACTIVITY.test(text.slice(0, 200))) clear();
    line = "";
    head = "";
    long = false;
  };
  const scan = (text) => {
    let start = 0;
    for (;;) {
      const end = text.indexOf("\n", start);
      const part = end === -1 ? text.slice(start) : text.slice(start, end);
      if (!long) {
        if (line.length + part.length > LINE_LIMIT) {
          head = (line + part).slice(0, 200);
          line = "";
          long = true;
        } else line += part;
      }
      if (end === -1) return;
      finish();
      start = end + 1;
    }
  };
  process.stdout.on("error", () => relay("SIGTERM"));
  child.stdout.on("data", (chunk) => {
    try {
      scan(decoder.write(chunk));
    } catch {}
  });
  child.stdout.on("end", () => {
    try {
      scan(decoder.end());
      if (line || head) finish();
    } catch {}
  });
  child.stdout.pipe(process.stdout);
}
`;

/**
 * The executable Paseo starts, a shell script so the provider command is one absolute path. It
 * runs the tap with the plugin's Node. When the tap or that Node is gone, it runs Claude Code
 * itself: `next` (the command the provider had before) if it is still there, else `claude` from
 * PATH past the launcher's own folder, else Claude Code's usual install paths.
 */
export function launcherSource(
  runtime: string,
  electron: boolean,
  tap: string,
  next: string[] | null = null,
): string {
  const quote = (value: string) => `'${value.replaceAll("'", `'\\''`)}'`;
  const environment = electron ? "PSC_TAP_ELECTRON=1 ELECTRON_RUN_AS_NODE=1 " : "";
  return [
    "#!/bin/sh",
    "# Written by Smooth Chat: Claude Code with prompt suggestions. Without Smooth Chat's files it",
    "# runs Claude Code directly. To undo, turn Prompt suggestions off in Smooth Chat's settings, or",
    "# remove agents.providers.claude.command from Paseo's config.json.",
    `if [ -f ${quote(tap)} ] && [ -x ${quote(runtime)} ]; then`,
    `  ${environment}exec ${quote(runtime)} ${quote(tap)} "$@"`,
    "fi",
    ...(next?.length
      ? [`if [ -x ${quote(next[0]!)} ]; then exec ${next.map(quote).join(" ")} "$@"; fi`]
      : []),
    'self=$(cd "$(dirname "$0")" 2>/dev/null && pwd -P)',
    "IFS=:",
    "for dir in $PATH; do",
    '  [ -n "$dir" ] || continue',
    '  real=$(cd "$dir" 2>/dev/null && pwd -P) || continue',
    '  [ "$real" = "$self" ] && continue',
    '  if [ -f "$dir/claude" ] && [ -x "$dir/claude" ]; then exec "$dir/claude" "$@"; fi',
    "done",
    'for file in "$HOME/.local/bin/claude" "$HOME/.claude/local/claude"; do',
    '  if [ -x "$file" ]; then exec "$file" "$@"; fi',
    "done",
    'echo "Smooth Chat: Claude Code was not found on PATH." >&2',
    "exit 127",
    "",
  ].join("\n");
}
