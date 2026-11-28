import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, it } from "node:test";
import { TAP_FILE, TAP_SOURCE } from "../server/claude-tap";
import { configureSuggestions, waitForSuggestion, writeTap } from "../server/prompt-suggestions";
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
): Promise<{ stdout: string; code: number | null }> {
  await writeFile(path.join(dir, TAP_FILE), TAP_SOURCE);
  await writeFile(path.join(dir, "tap.json"), JSON.stringify(config));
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
    const launcher = path.join(dir, "claude-tap.sh");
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

  it("takes over the launcher Chat Plus left under its old ID", async () => {
    const home = await temporary();
    const saved = process.env.PASEO_HOME;
    process.env.PASEO_HOME = home;
    try {
      const own = ["/opt/wrap/claude"];
      const legacy = path.join(home, "plugin-data", "session-comments", "prompt-suggestions");
      const dir = path.join(home, "plugin-data", "smooth-chat", "prompt-suggestions");
      // As the host migration leaves it: the tap settings copied, Paseo still on the old launcher.
      await mkdir(dir, { recursive: true });
      await writeFile(path.join(dir, "tap.json"), JSON.stringify({ enabled: true, next: own }));
      const { paseo, config } = fakePaseo({
        providers: { claude: { command: [path.join(legacy, "claude-tap.sh")] } },
      });
      assert.deepEqual(await configureSuggestions(paseo, true), {
        enabled: true,
        installed: true,
        error: null,
      });
      assert.deepEqual(config.providers.claude.command, [path.join(dir, "claude-tap.sh")]);
      assert.deepEqual(JSON.parse(await readFile(path.join(dir, "tap.json"), "utf8")).next, own);
      await configureSuggestions(paseo, false);
      assert.deepEqual(config.providers.claude.command, own);
    } finally {
      if (saved === undefined) delete process.env.PASEO_HOME;
      else process.env.PASEO_HOME = saved;
    }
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
