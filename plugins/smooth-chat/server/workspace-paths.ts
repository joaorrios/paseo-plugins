// Which files a chat may read on this host, the way Paseo's daemon decides it for a workspace
// client (file-explorer `resolveScopedPath` and `DaemonStateGuard`, Paseo 0.19): the real path
// (symlinks and `..` resolved) must be inside the chat's folder or the Git checkout that holds it,
// the managed worktrees folder, or one of the user-content folders under `$PASEO_HOME` (pasted
// uploads and attachments, plans). Anything else under `$PASEO_HOME` (config, logs, keys,
// credentials) is refused even when a workspace contains it. A path named in chat text is never
// permission on its own.
import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import path from "node:path";
import { paseoHome } from "./data-dir";

const TTL = 60_000;
const MAX_CACHED = 200;
const roots = new Map<string, { at: number; value: Promise<string[]> }>();

/** Folders under `$PASEO_HOME` the daemon serves to workspace clients (DaemonStateGuard). */
export const USER_CONTENT_DIRECTORIES = [
  "uploads",
  "paseo-attachments",
  "desktop-attachments",
  "plans",
];

/** True when `file` is `folder` or below it; both are real paths. */
export function inside(folder: string, file: string): boolean {
  return file === folder || file.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
}

/** The real path of `value`, or of its nearest existing parent with the rest appended. */
async function realOrNearest(value: string): Promise<string> {
  const resolved = path.resolve(value);
  const real = await realpath(resolved).catch(() => null);
  if (real) return real;
  const parent = path.dirname(resolved);
  if (parent === resolved) return resolved;
  return path.join(await realOrNearest(parent), path.basename(resolved));
}

function gitTop(cwd: string): Promise<string | null> {
  return new Promise((resolve) =>
    execFile("git", ["-C", cwd, "rev-parse", "--show-toplevel"], { timeout: 8_000 }, (error, out) =>
      resolve(error ? null : String(out).trim() || null),
    ),
  );
}

async function readRoots(cwd: string): Promise<string[]> {
  const real = await realpath(cwd).catch(() => null);
  if (!real || !(await stat(real).catch(() => null))?.isDirectory()) return [];
  const top = await gitTop(real);
  const realTop = top ? await realpath(top).catch(() => null) : null;
  return realTop && realTop !== real ? [real, realTop] : [real];
}

/** The real folders of the workspace a chat working in `cwd` belongs to; none without a `cwd`. */
export function workspaceRoots(cwd: string): Promise<string[]> {
  if (!cwd || !path.isAbsolute(cwd)) return Promise.resolve([]);
  const known = roots.get(cwd);
  if (known && Date.now() - known.at < TTL) return known.value;
  const value = readRoots(cwd).catch(() => []);
  roots.set(cwd, { at: Date.now(), value });
  if (roots.size > MAX_CACHED) roots.delete(roots.keys().next().value!);
  return value;
}

export interface DaemonScope {
  /** The real `$PASEO_HOME`. */
  home: string;
  /** Folders under (or beside) `$PASEO_HOME` that stay readable: worktrees and user content. */
  readable: string[];
}

/**
 * The daemon's guard for `home`. The worktrees root is Paseo's default (`<home>/worktrees`): the
 * plugin SDK does not expose a custom `worktrees.root`, and a chat in a custom worktree reads its
 * own files through its workspace root anyway.
 */
export async function daemonScope(home = paseoHome()): Promise<DaemonScope> {
  const realHome = await realOrNearest(home);
  const readable = await Promise.all(
    ["worktrees", ...USER_CONTENT_DIRECTORIES].map((name) => realOrNearest(path.join(home, name))),
  );
  // A readable folder set to the home itself, or above it, opens nothing (as in the daemon).
  return { home: realHome, readable: readable.filter((root) => !inside(root, realHome)) };
}

/**
 * The real path of `file` when it is a regular file the daemon would serve to this chat: inside
 * one of `workspace` or a readable daemon folder, and not other daemon state. Else null.
 */
export async function authorizedFile(
  workspace: string[],
  file: string,
  scope?: DaemonScope,
): Promise<string | null> {
  if (!path.isAbsolute(file) || file.split(/[\\/]/).includes("..")) return null;
  const real = await realpath(file).catch(() => null);
  if (!real) return null;
  const { home, readable } = scope ?? (await daemonScope());
  const inReadable = readable.some((root) => inside(root, real));
  if (inside(home, real) && !inReadable) return null;
  if (!inReadable && !workspace.some((root) => inside(root, real))) return null;
  return (await stat(real).catch(() => null))?.isFile() ? real : null;
}
