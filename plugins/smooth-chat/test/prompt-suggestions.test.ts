import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { TAP_FILE, TAP_SOURCE } from "../server/claude-tap";
import {
  configureSuggestions,
  markStopped,
  releaseCommand,
  syncSuggestions,
  waitForSuggestion,
  writeTap,
} from "../server/prompt-suggestions";
import { SuggestionStore } from "../client/prompt-suggestions.web";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function temporary(): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "psc-suggest-"));
  dirs.push(dir);
  return dir;
}

/** A stand-in for Claude Code: records its arguments and prints the given lines. */
async function fakeClaude(dir: string, lines: string[], exitCode = 0): Promise<string> {
  const file = path.join(dir, "fake-claude");
  await writeFile(
    file,
    [
      `#!${process.execPath}`,
      `require("node:fs").writeFileSync(${JSON.stringify(path.join(dir, "args.json"))}, JSON.stringify(process.argv.slice(2)));`,
      `process.stdout.write(${JSON.stringify(lines.map((line) => `${line}\n`).join(""))});`,
      `process.exitCode = ${exitCode};`,
    ].join("\n"),
  );
  await chmod(file, 0o755);
  return file;
}

async function runTap(
  dir: string,
  config: object,
  args: string[],
  agentId = "agent-1",
  /** The plugin process the tap checks; null leaves no `active.json`. */
  pluginPid: number | null = process.pid,
): Promise<{ stdout: string; code: number | null }> {
  await writeFile(path.join(dir, TAP_FILE), TAP_SOURCE);
  await writeFile(path.join(dir, "tap.json"), JSON.stringify(config));
  if (pluginPid === null) await rm(path.join(dir, "active.json"), { force: true });
  else await writeFile(path.join(dir, "active.json"), JSON.stringify({ pid: pluginPid }));
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(dir, TAP_FILE), ...args], {
      env: { ...process.env, PASEO_AGENT_ID: agentId },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let stdout = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.on("error", reject);
    child.on("close", (code) => resolve({ stdout, code }));
  });
}

const SESSION = ["--output-format", "stream-json", "--input-format", "stream-json", "--verbose"];
const lines = {
  init: JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }),
  result: JSON.stringify({ type: "result", subtype: "success", session_id: "s1" }),
  suggestion: JSON.stringify({
    type: "prompt_suggestion",
    suggestion: "run the tests",
    uuid: "u-1",
    session_id: "s1",
  }),
  idle: JSON.stringify({ type: "system", subtype: "session_state_changed", state: "idle" }),
  stream: JSON.stringify({ type: "stream_event", event: { type: "message_start" } }),
};

describe("claude tap", () => {
  it("adds the flag, passes the output through unchanged and keeps the suggestion", async () => {
    const dir = await temporary();
    const output = [lines.init, lines.result, lines.suggestion, lines.idle];
    const claude = await fakeClaude(dir, output);
    const { stdout, code } = await runTap(dir, { enabled: true, next: [claude] }, SESSION);
    assert.equal(code, 0);
    assert.equal(stdout, output.map((line) => `${line}\n`).join(""));
    const args = JSON.parse(await readFile(path.join(dir, "args.json"), "utf8")) as string[];
    assert.deepEqual(args, [...SESSION, "--prompt-suggestions"]);
    const saved = JSON.parse(await readFile(path.join(dir, "agents", "agent-1.json"), "utf8"));
    assert.equal(saved.suggestion, "run the tests");
    assert.equal(saved.uuid, "u-1");
  });

  it("drops the suggestion when the agent works again", async () => {
    const dir = await temporary();
    let claude = await fakeClaude(dir, [lines.result, lines.suggestion]);
    await runTap(dir, { enabled: true, next: [claude] }, SESSION);
    await stat(path.join(dir, "agents", "agent-1.json"));
    claude = await fakeClaude(dir, [lines.init, lines.stream]);
    await runTap(dir, { enabled: true, next: [claude] }, SESSION);
    await assert.rejects(stat(path.join(dir, "agents", "agent-1.json")));
  });

  it("runs Claude untouched while off, outside a session, and keeps the exit code", async () => {
    const dir = await temporary();
    const claude = await fakeClaude(dir, ["2.1.319 (Claude Code)"], 3);
    const version = await runTap(dir, { enabled: true, next: [claude] }, ["--version"]);
    assert.equal(version.stdout, "2.1.319 (Claude Code)\n");
    assert.equal(version.code, 3);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, "args.json"), "utf8")), [
      "--version",
    ]);
    await runTap(dir, { enabled: false, next: [claude] }, SESSION);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, "args.json"), "utf8")), SESSION);
  });

  it("runs Claude untouched once the plugin has stopped or its process is gone", async () => {
    const dir = await temporary();
    const output = [lines.result, lines.suggestion];
    const claude = await fakeClaude(dir, output);
    const args = async () => JSON.parse(await readFile(path.join(dir, "args.json"), "utf8"));
    const stopped = await runTap(dir, { enabled: true, next: [claude] }, SESSION, "a", null);
    assert.equal(stopped.stdout, output.map((line) => `${line}\n`).join(""));
    assert.deepEqual(await args(), SESSION);
    // A pid no process has (the plugin crashed or the host restarted without it).
    await runTap(dir, { enabled: true, next: [claude] }, SESSION, "a", 2 ** 22 + 7);
    assert.deepEqual(await args(), SESSION);
    await assert.rejects(stat(path.join(dir, "agents", "a.json")));
  });
});

interface FakeConfig {
  providers: Record<string, Record<string, unknown>>;
}

function fakePaseo(initial: FakeConfig) {
  const patches: unknown[] = [];
  const config = structuredClone(initial);
  const paseo = {
    config: {
      get: async () => ({ requestId: "r", config: structuredClone(config) }),
      patch: async (patch: {
        removeProviders?: string[];
        providers?: Record<string, Record<string, unknown>>;
      }) => {
        patches.push(patch);
        for (const id of patch.removeProviders ?? []) delete config.providers[id];
        for (const [id, value] of Object.entries(patch.providers ?? {}))
          config.providers[id] = { ...config.providers[id], ...value };
        return { requestId: "r", config: structuredClone(config) };
      },
    },
  };
  return { paseo: paseo as never, config, patches };
}

describe("configureSuggestions", () => {
  it("points Claude at the tap and gives a provider without a command its default back", async () => {
    const dir = await temporary();
    const { paseo, config } = fakePaseo({
      providers: { claude: { label: "Claude", enabled: true } },
    });
    const on = await configureSuggestions(paseo, true, dir);
    assert.deepEqual(on, { enabled: true, installed: true, error: null });
    const launcher = path.join(dir, "bin", "claude");
    assert.deepEqual(config.providers.claude, {
      label: "Claude",
      enabled: true,
      command: [launcher],
    });
    assert.match(await readFile(launcher, "utf8"), /exec .*claude-tap\.cjs' "\$@"/);
    assert.equal((await stat(launcher)).mode & 0o111, 0o111);
    await configureSuggestions(paseo, true, dir);
    assert.deepEqual(config.providers.claude.command, [launcher]);
    const off = await configureSuggestions(paseo, false, dir);
    assert.deepEqual(off, { enabled: false, installed: false, error: null });
    assert.deepEqual(config.providers.claude, { label: "Claude", enabled: true });
    assert.equal(JSON.parse(await readFile(path.join(dir, "tap.json"), "utf8")).enabled, false);
  });

  it("runs and restores a command the user had set", async () => {
    const dir = await temporary();
    const own = ["/opt/wrap/claude", "--flag"];
    const { paseo, config } = fakePaseo({ providers: { claude: { command: own } } });
    await configureSuggestions(paseo, true, dir);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, "tap.json"), "utf8")), {
      enabled: true,
      next: own,
    });
    await configureSuggestions(paseo, false, dir);
    assert.deepEqual(config.providers.claude.command, own);
  });

  it("names the launcher claude with no arguments, so Paseo reads Claude's own login", async () => {
    const dir = await temporary();
    const { paseo, config } = fakePaseo({ providers: { claude: {} } });
    await configureSuggestions(paseo, true, dir);
    const command = config.providers.claude.command as string[];
    // Paseo's claude-usage-source `isWrapperLaunch`: any argument, or a basename other than
    // `claude` (less .exe/.cmd/.bat/.ps1), marks a wrapper and hides the Claude usage source.
    assert.equal(command.length, 1);
    const base = command[0]!.replaceAll("\\", "/").split("/").pop()!.toLowerCase();
    assert.equal(base.replace(/\.(?:exe|cmd|bat|ps1)$/, ""), "claude");
    assert.equal((await stat(command[0]!)).mode & 0o111, 0o111);
  });

  it("moves a command still on claude-tap.sh to bin/claude and restores the user's on off", async () => {
    const dir = await temporary();
    const own = ["/opt/wrap/claude", "--flag"];
    const old = path.join(dir, "claude-tap.sh");
    await writeFile(path.join(dir, "tap.json"), JSON.stringify({ enabled: true, next: own }));
    const { paseo, config } = fakePaseo({ providers: { claude: { command: [old] } } });
    assert.deepEqual(await configureSuggestions(paseo, true, dir), {
      enabled: true,
      installed: true,
      error: null,
    });
    assert.deepEqual(config.providers.claude.command, [path.join(dir, "bin", "claude")]);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, "tap.json"), "utf8")).next, own);
    // The old launcher stays and runs the same tap, for a Claude started before the move.
    assert.equal(
      await readFile(old, "utf8"),
      await readFile(path.join(dir, "bin", "claude"), "utf8"),
    );
    assert.equal((await stat(old)).mode & 0o111, 0o111);
    await configureSuggestions(paseo, false, dir);
    assert.deepEqual(config.providers.claude.command, own);
  });

  it("moves a provider on claude-tap.sh with no command of its own and drops it on off", async () => {
    const dir = await temporary();
    await writeFile(path.join(dir, "tap.json"), JSON.stringify({ enabled: true, next: null }));
    const { paseo, config } = fakePaseo({
      providers: { claude: { label: "Claude", command: [path.join(dir, "claude-tap.sh")] } },
    });
    await configureSuggestions(paseo, true, dir);
    assert.deepEqual(config.providers.claude.command, [path.join(dir, "bin", "claude")]);
    await configureSuggestions(paseo, false, dir);
    assert.deepEqual(config.providers.claude, { label: "Claude" });
  });
});

describe("bin/claude launcher", () => {
  it("finds the real Claude on PATH past its own folder and adds the flag", async () => {
    const dir = await temporary();
    const realDir = path.join(dir, "real");
    await mkdir(realDir);
    const claude = await fakeClaude(realDir, [lines.result, lines.suggestion]);
    await rename(claude, path.join(realDir, "claude"));
    const data = path.join(dir, "data");
    const launcher = await writeTap(data);
    await writeFile(path.join(data, "tap.json"), JSON.stringify({ enabled: true, next: null }));
    await writeFile(path.join(data, "active.json"), JSON.stringify({ pid: process.pid }));
    const bin = path.dirname(launcher);
    const run = () =>
      new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
        const child = spawn(launcher, SESSION, {
          // The launcher's own folder comes first: a lookup that did not skip it would loop.
          env: {
            ...process.env,
            PATH: [bin, realDir, process.env.PATH].join(path.delimiter),
            PASEO_AGENT_ID: "agent-2",
            HOME: dir,
          },
          stdio: ["ignore", "pipe", "inherit"],
        });
        let stdout = "";
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stdout }));
      });
    const result = await run();
    assert.equal(result.code, 0);
    assert.match(result.stdout, /prompt_suggestion/);
    const args = JSON.parse(await readFile(path.join(realDir, "args.json"), "utf8")) as string[];
    assert.deepEqual(args, [...SESSION, "--prompt-suggestions"]);
    const saved = JSON.parse(await readFile(path.join(data, "agents", "agent-2.json"), "utf8"));
    assert.equal(saved.suggestion, "run the tests");
    // A saved command that is the launcher itself is ignored rather than run in a loop.
    await rm(path.join(realDir, "args.json"));
    await writeFile(
      path.join(data, "tap.json"),
      JSON.stringify({ enabled: true, next: [launcher] }),
    );
    assert.equal((await run()).code, 0);
    await stat(path.join(realDir, "args.json"));
  });
});

describe("launcher without Smooth Chat's files", () => {
  it("runs the previous command, else the real Claude from PATH, without the flag", async () => {
    const dir = await temporary();
    const realDir = path.join(dir, "real");
    const ownDir = path.join(dir, "own");
    await mkdir(realDir);
    await mkdir(ownDir);
    await rename(await fakeClaude(realDir, ["from PATH"]), path.join(realDir, "claude"));
    const own = await fakeClaude(ownDir, ["from the user's command"]);
    const data = path.join(dir, "data");
    const run = (launcher: string) =>
      new Promise<{ code: number | null; stdout: string }>((resolve, reject) => {
        const child = spawn(launcher, SESSION, {
          env: {
            ...process.env,
            PATH: [path.dirname(launcher), realDir, "/usr/bin", "/bin"].join(path.delimiter),
            HOME: dir,
          },
          stdio: ["ignore", "pipe", "inherit"],
        });
        let stdout = "";
        child.stdout.on("data", (chunk) => (stdout += chunk));
        child.on("error", reject);
        child.on("close", (code) => resolve({ code, stdout }));
      });
    // The plugin data folder lost its tap (removed by hand, or by a cleanup tool).
    let launcher = await writeTap(data, [own]);
    await rm(path.join(data, TAP_FILE));
    assert.deepEqual(await run(launcher), { code: 0, stdout: "from the user's command\n" });
    assert.deepEqual(JSON.parse(await readFile(path.join(ownDir, "args.json"), "utf8")), SESSION);
    launcher = await writeTap(data, null);
    await rm(path.join(data, TAP_FILE));
    assert.deepEqual(await run(launcher), { code: 0, stdout: "from PATH\n" });
    assert.deepEqual(JSON.parse(await readFile(path.join(realDir, "args.json"), "utf8")), SESSION);
  });
});

describe("a plugin that stops", () => {
  it("gives Claude its command back, keeps the choice and takes the launcher again on start", async () => {
    const dir = await temporary();
    const own = ["/opt/wrap/claude"];
    const { paseo, config } = fakePaseo({ providers: { claude: { command: own } } });
    await configureSuggestions(paseo, true, dir);
    const launcher = path.join(dir, "bin", "claude");
    assert.deepEqual(config.providers.claude.command, [launcher]);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, "active.json"), "utf8")), {
      pid: process.pid,
    });
    markStopped(dir);
    assert.equal(await releaseCommand(paseo, dir), true);
    assert.deepEqual(config.providers.claude.command, own);
    await assert.rejects(stat(path.join(dir, "active.json")));
    assert.equal(JSON.parse(await readFile(path.join(dir, "tap.json"), "utf8")).enabled, true);
    // Nothing of ours to give back a second time.
    assert.equal(await releaseCommand(paseo, dir), false);
    // The next start: on again, with the user's command still the one the tap runs.
    await syncSuggestions(paseo, dir);
    assert.deepEqual(config.providers.claude.command, [launcher]);
    assert.deepEqual(JSON.parse(await readFile(path.join(dir, "tap.json"), "utf8")).next, own);
  });

  it("leaves a provider without a command of its own without one, and off stays off", async () => {
    const dir = await temporary();
    const { paseo, config } = fakePaseo({ providers: { claude: { env: { A: "1" } } } });
    await configureSuggestions(paseo, true, dir);
    assert.equal(await releaseCommand(paseo, dir), true);
    assert.deepEqual(config.providers.claude, { env: { A: "1" } });
    await configureSuggestions(paseo, false, dir);
    await syncSuggestions(paseo, dir);
    assert.deepEqual(config.providers.claude, { env: { A: "1" } });
  });
});

describe("waitForSuggestion", () => {
  it("answers when the agent's suggestion changes", async () => {
    const dir = await temporary();
    await writeTap(dir);
    const none = await waitForSuggestion(
      { agentId: "a", known: "x", timeoutMs: 0 },
      undefined,
      dir,
    );
    assert.deepEqual(none, { version: "", suggestion: null });
    const pending = waitForSuggestion({ agentId: "a", known: "", timeoutMs: 5000 }, undefined, dir);
    await writeFile(
      path.join(dir, "agents", "a.json"),
      JSON.stringify({ suggestion: " fix it ", uuid: "v2" }),
    );
    assert.deepEqual(await pending, { version: "v2", suggestion: "fix it" });
  });
});

describe("SuggestionStore", () => {
  it("serves the watched chat and hides a used suggestion until the next one", async () => {
    const store = new SuggestionStore();
    const answers = [
      { version: "v1", suggestion: "first" },
      { version: "v2", suggestion: "second" },
    ];
    let release: (() => void) | undefined;
    store.addHost("srv", async (_agent, known) => {
      const next = answers.find((answer) => answer.version > known);
      if (next) return next;
      await new Promise<void>((resolve) => (release = resolve));
      return { version: known, suggestion: null };
    });
    const stop = store.watch("srv", "agent");
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(store.get("srv", "agent"), "second");
    store.consume("srv", "agent");
    assert.equal(store.get("srv", "agent"), null);
    stop();
    release?.();
  });
});
