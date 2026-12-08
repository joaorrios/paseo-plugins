// Run in terminal: how a shell fence from an agent's reply becomes a Paseo terminal.
//
// The terminal's process is a small `/bin/sh` wrapper, not the user's shell with the block typed
// in. The wrapper shows the block, runs it whole with the fence's shell (`bash -c`, `zsh -c`...),
// prints the exit code and then hands the terminal to the user's login shell, in the workspace.
// So a multi-line block runs as a script, as written: comments, loops and heredocs work in any
// login shell (zsh without `interactivecomments`, fish), and the block reads from the terminal,
// so a prompt inside it waits for the user instead of eating the next lines.

/** Fence languages that get the action, and the shell that runs each; "" is the user's shell. */
export const SHELL_FENCES: Readonly<Record<string, string>> = {
  bash: "bash",
  sh: "sh",
  zsh: "zsh",
  shell: "",
};

/** The shell that runs a fence, or null when the fence gets no action. */
export function shellFor(language: string | null | undefined): string | null {
  const key = (language ?? "").trim().toLowerCase();
  return Object.hasOwn(SHELL_FENCES, key) ? SHELL_FENCES[key]! : null;
}

// $1 is the block, $2 the shell ("" for the user's), $3 the tab title. Paseo titles a terminal tab
// by what the terminal says (OSC 0), else by its process, which would read "sh -c printf…". The
// block is printed dimmed, each line after "$ ", so the terminal shows what ran; the user's shell
// then takes over in the same directory.
export const WRAPPER = [
  `printf '\\033]0;%s\\007' "$3"`,
  `printf '%s\\n' "$1" | while IFS= read -r line; do printf '\\033[2m$ %s\\033[0m\\n' "$line"; done`,
  `"\${2:-\${SHELL:-/bin/sh}}" -c "$1"`,
  `code=$?`,
  `printf '\\033[2m[exit %s]\\033[0m\\n' "$code"`,
  `exec "\${SHELL:-/bin/sh}" -l`,
].join("\n");

export interface TerminalLaunch {
  name: string;
  command: string;
  args: string[];
}

const NAME_LIMIT = 40;

/** The tab title: the block's first command line, shortened. */
export function terminalName(script: string): string {
  const line =
    script
      .split("\n")
      .map((text) => text.trim())
      .find((text) => text && !text.startsWith("#")) ?? "";
  if (!line) return "Run";
  return line.length > NAME_LIMIT ? `${line.slice(0, NAME_LIMIT - 1)}…` : line;
}

/** The fence text without the trailing newline Markdown leaves; null when nothing would run. */
export function cleanScript(text: string): string | null {
  const script = text.replace(/\r\n?/g, "\n").replace(/\n+$/, "");
  return script.trim() ? script : null;
}

/** What `terminals.create` gets for a block. */
export function terminalLaunch(script: string, shell: string): TerminalLaunch {
  const name = terminalName(script);
  return { name, command: "/bin/sh", args: ["-c", WRAPPER, "smooth-chat", script, shell, name] };
}
