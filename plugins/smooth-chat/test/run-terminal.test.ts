import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { cleanScript, shellFor, terminalLaunch, terminalName } from "../shared/run-terminal";
import { en, ptBR, zhCN } from "../shared/i18n";

const ESC = "\u001b";
const BEL = "\u0007";

// The terminal's process, run here without a terminal: SHELL is the shell the user gets after the
// block; `/usr/bin/true` ends the run at once.
function launch(script: string, shell: string, env: Record<string, string> = {}, input = "") {
  const { command, args } = terminalLaunch(script, shell);
  const cwd = mkdtempSync(path.join(tmpdir(), "psc-run-"));
  try {
    const result = spawnSync(command, args, {
      cwd,
      input,
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin", SHELL: "/usr/bin/true", ...env },
    });
    // Without the title and the dim color, as a reader of the terminal sees it.
    const titled = result.stdout.startsWith(`${ESC}]0;`);
    const plain = (titled ? result.stdout.slice(result.stdout.indexOf(BEL) + 1) : result.stdout)
      .replaceAll(`${ESC}[2m`, "")
      .replaceAll(`${ESC}[0m`, "");
    return { ...result, plain, cwd };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test("only shell fences get the action, each with its shell", () => {
  assert.equal(shellFor("bash"), "bash");
  assert.equal(shellFor("sh"), "sh");
  assert.equal(shellFor("zsh"), "zsh");
  assert.equal(shellFor(" Bash "), "bash");
  assert.equal(shellFor("shell"), "", "the user's own shell");
  for (const language of ["python", "console", "", null, undefined, "toString", "constructor"])
    assert.equal(shellFor(language), null, String(language));
});

test("the block keeps its text; an empty block runs nothing", () => {
  assert.equal(cleanScript("echo a\r\necho b\n\n"), "echo a\necho b");
  assert.equal(cleanScript("  \n\n"), null);
});

test("the tab is named after the first command line", () => {
  assert.equal(terminalName("# setup\n\nnpm ci\nnpm test"), "npm ci");
  assert.equal(terminalName("# only a comment"), "Run");
  const long = terminalName(`echo ${"x".repeat(80)}`);
  assert.equal(long.length, 40);
  assert.ok(long.endsWith("…"));
});

test("a multi-line block runs whole, as written, and shows what ran and its exit code", () => {
  const result = launch(
    '# comments are fine\necho "start"\nfor n in 1 2; do\n  echo "line $n"\ndone\nexit 3',
    "bash",
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    result.plain,
    [
      "$ # comments are fine",
      '$ echo "start"',
      "$ for n in 1 2; do",
      '$   echo "line $n"',
      "$ done",
      "$ exit 3",
      "start",
      "line 1",
      "line 2",
      "[exit 3]",
      "",
    ].join("\n"),
  );
});

test("the terminal titles its tab after the block", () => {
  const result = launch("# set up\nnpm ci", "sh");
  assert.ok(
    result.stdout.startsWith("\x1b]0;npm ci\x07"),
    JSON.stringify(result.stdout.slice(0, 30)),
  );
});

test("quotes, dollars and backslashes reach the shell untouched", () => {
  const script = `printf '%s|' "a b" '$HOME' "\\\\n"; echo`;
  const result = launch(script, "sh");
  assert.ok(result.plain.includes("a b|$HOME|\\n|\n"), result.plain);
});

test("the block reads from the terminal, not its own next lines", () => {
  const result = launch('read -r answer\necho "got $answer"', "sh", {}, "yes\n");
  assert.ok(result.plain.includes("got yes\n"), result.plain);
});

test("a `shell` fence runs with the user's shell, which then takes over", () => {
  // SHELL=/bin/sh: the block runs in sh, then `sh -l` reads the rest of the input as the user would.
  const result = launch('echo "in $0"', "", { SHELL: "/bin/sh" }, "echo after\n");
  assert.ok(result.plain.includes("in /bin/sh\n"), result.plain);
  assert.ok(result.plain.endsWith("[exit 0]\nafter\n"), result.plain);
});

test("every locale names the action", () => {
  for (const table of [en, ptBR, zhCN]) {
    assert.ok(table.runInTerminal);
    assert.ok(table.featureRunTerminalTitle);
    assert.ok(table.featureRunTerminalHint);
  }
});
