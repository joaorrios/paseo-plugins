// Previews of files and GitHub links named in chat messages, read on this host when the user
// hovers one. Files must be inside the agent's workspace. GitHub goes through the host's own
// `gh` login, else the public API; tokens never leave the host, only the fields shown.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { open, readFile, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";
import {
  classifyMention,
  isImagePath,
  languageOf,
  PREVIEW_LINES,
  type FileMention,
  type GitHubMention,
  type GitHubPreview,
  type MentionPreview,
  type TextPreview,
} from "../shared/mentions";
import { imageDimensions, imageThumbnail } from "./library";

type PaseoApi = PluginHandlerContext["paseo"];

/** Files up to this size are read whole to count their lines. */
const COUNT_LIMIT = 2 * 1024 * 1024;
/** Past `COUNT_LIMIT` only this much is read for the first lines. */
const HEAD_BYTES = 256 * 1024;
const LINE_WIDTH = 160;
const COMMAND_TIMEOUT = 8_000;
const FILE_TTL = 10_000;
const GITHUB_TTL = 120_000;
const MAX_CACHED = 400;

function run(
  command: string,
  args: string[],
  options: { cwd?: string; maxBuffer?: number; encoding?: "buffer" } = {},
): Promise<Buffer | null> {
  return new Promise((resolve) =>
    execFile(
      command,
      args,
      {
        cwd: options.cwd,
        timeout: COMMAND_TIMEOUT,
        maxBuffer: options.maxBuffer ?? 4 * 1024 * 1024,
        encoding: "buffer",
        env: { ...process.env, GH_PROMPT_DISABLED: "1", GH_NO_UPDATE_NOTIFIER: "1", NO_COLOR: "1" },
      },
      (error, stdout) => resolve(error ? null : stdout),
    ),
  );
}

async function git(root: string, args: string[], maxBuffer?: number): Promise<Buffer | null> {
  return run("git", ["-C", root, ...args], { maxBuffer });
}

// ---- Workspace ----

interface Workspace {
  cwd: string;
  root: string;
  /** `owner/repo` of each GitHub remote, lowercase. */
  remotes: Set<string>;
}
const workspaces = new Map<string, { at: number; value: Promise<Workspace | null> }>();

async function readWorkspace(paseo: PaseoApi, agentId: string): Promise<Workspace | null> {
  const handle = paseo.agents.ref(agentId);
  if (!handle.cwd) await handle.refresh().catch(() => undefined);
  const cwd = handle.cwd;
  if (!cwd || !existsSync(cwd)) return null;
  return describe(cwd);
}

async function describe(cwd: string): Promise<Workspace> {
  const top = (await git(cwd, ["rev-parse", "--show-toplevel"]))?.toString().trim();
  const root = top || cwd;
  const remotes = new Set<string>();
  const listed = (await git(root, ["remote", "-v"]))?.toString() ?? "";
  for (const match of listed.matchAll(/github\.com[:/]([\w.-]+)\/([\w.-]+?)(?:\.git)?\s/gi))
    remotes.add(`${match[1]}/${match[2]}`.toLowerCase());
  return { cwd: await realpath(cwd), root: await realpath(root), remotes };
}

/** The workspace of the chat, by agent (web) or by the workspace folder the phone sent. */
function workspaceOf(
  paseo: PaseoApi,
  chat: { agentId?: string; workspace?: string },
): Promise<Workspace | null> {
  const key = chat.agentId ? `agent\0${chat.agentId}` : `folder\0${chat.workspace ?? ""}`;
  const known = workspaces.get(key);
  if (known && Date.now() - known.at < 60_000) return known.value;
  const value = (
    chat.agentId
      ? readWorkspace(paseo, chat.agentId)
      : chat.workspace
        ? readFolder(paseo, chat.workspace)
        : Promise.resolve(null)
  ).catch(() => null);
  workspaces.set(key, { at: Date.now(), value });
  if (workspaces.size > MAX_CACHED) workspaces.delete(workspaces.keys().next().value!);
  return value;
}

// The folders of this host's workspaces, so a folder the phone names is read only when the host
// has it (a phone asks every host it is connected to).
let folders: { at: number; value: Promise<string[]> } | null = null;
const FOLDER_PAGES = 10;

async function listFolders(paseo: PaseoApi): Promise<string[]> {
  const found = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < FOLDER_PAGES; page += 1) {
    const result = await paseo.workspaces.list({
      includeBackground: true,
      page: { limit: 200, ...(cursor ? { cursor } : {}) },
    });
    for (const workspace of result.entries)
      for (const folder of [workspace.workspaceDirectory, workspace.projectRootPath])
        if (folder) found.add(folder);
    const info = result.pageInfo as { hasMore?: boolean; nextCursor?: string | null } | undefined;
    cursor = info?.nextCursor ?? undefined;
    if (!info?.hasMore || !cursor) break;
  }
  const real = await Promise.all([...found].map((folder) => realpath(folder).catch(() => null)));
  return real.filter((folder): folder is string => !!folder);
}

function knownFolders(paseo: PaseoApi, fresh: boolean): Promise<string[]> {
  if (!folders || fresh || Date.now() - folders.at > 60_000) {
    const value = listFolders(paseo).catch(() => []);
    folders = { at: Date.now(), value };
  }
  return folders.value;
}

async function readFolder(paseo: PaseoApi, folder: string): Promise<Workspace | null> {
  if (!path.isAbsolute(folder)) return null;
  const real = await realpath(folder).catch(() => null);
  if (!real || !(await stat(real).catch(() => null))?.isDirectory()) return null;
  const has = (list: string[]) => list.some((known) => inside(known, real));
  // A workspace made a moment ago is not in the cached list yet.
  if (!has(await knownFolders(paseo, false)) && !has(await knownFolders(paseo, true))) return null;
  return describe(real);
}

function inside(folder: string, file: string): boolean {
  return file === folder || file.startsWith(folder.endsWith(path.sep) ? folder : folder + path.sep);
}

/** The file a mention names inside the workspace, or null. */
async function locate(workspace: Workspace, mention: FileMention): Promise<string | null> {
  // Paseo's Markdown links keep the percent-encoding of their href; other paths are as written.
  let decoded = mention.path;
  try {
    decoded = decodeURIComponent(mention.path);
  } catch {
    // Not encoded.
  }
  for (const value of new Set([mention.path, decoded])) {
    const found = await locatePath(workspace, value);
    if (found) return found;
  }
  return null;
}

async function locatePath(workspace: Workspace, value: string): Promise<string | null> {
  const candidates = value.startsWith("~/")
    ? [path.join(homedir(), value.slice(2))]
    : path.isAbsolute(value)
      ? [value]
      : [path.resolve(workspace.cwd, value), path.resolve(workspace.root, value)];
  for (const candidate of candidates) {
    const real = await realpath(candidate).catch(() => null);
    if (!real || !(inside(workspace.root, real) || inside(workspace.cwd, real))) continue;
    if ((await stat(real).catch(() => null))?.isFile()) return real;
  }
  if (path.isAbsolute(value) || value.startsWith("~/") || value.startsWith("..")) return null;
  // A bare name or a partial path: the shortest tracked file that ends with it.
  const listed = await git(workspace.root, [
    "ls-files",
    "-z",
    "--cached",
    "--others",
    "--exclude-standard",
    "--",
    `:(glob)**/${value.replace(/^\.\//, "").replace(/[*?[\]]/g, "\\$&")}`,
  ]);
  const found = (listed?.toString().split("\0").filter(Boolean) ?? []).sort(
    (a, b) => a.length - b.length,
  )[0];
  if (!found) return null;
  const real = await realpath(path.join(workspace.root, found)).catch(() => null);
  return real && inside(workspace.root, real) ? real : null;
}

// ---- Text ----

function isBinary(bytes: Buffer): boolean {
  return bytes.subarray(0, 8000).includes(0);
}

/** The lines to show from `text`: around `lineStart`, else from the top. */
export function textHead(
  text: string,
  file: string,
  lineStart: number | undefined,
  complete: boolean,
): TextPreview {
  const all = text.replace(/^﻿/, "").split(/\r\n|\r|\n/);
  if (!complete) all.pop();
  const firstLine = lineStart ? Math.max(1, Math.min(lineStart - 2, all.length)) : 1;
  const head = all
    .slice(firstLine - 1, firstLine - 1 + PREVIEW_LINES)
    .map((line) => {
      const flat = line.replace(/\t/g, "  ").trimEnd();
      return flat.length > LINE_WIDTH ? `${flat.slice(0, LINE_WIDTH)}…` : flat;
    })
    .join("\n");
  const count = text.endsWith("\n") ? all.length - 1 : all.length;
  return {
    head,
    firstLine,
    lines: complete ? Math.max(count, 0) : null,
    language: languageOf(file),
  };
}

async function readText(
  file: string,
  bytes: number,
  lineStart?: number,
): Promise<TextPreview | null> {
  const complete = bytes <= COUNT_LIMIT;
  let buffer: Buffer;
  if (complete) buffer = await readFile(file);
  else {
    const handle = await open(file, "r");
    try {
      buffer = Buffer.alloc(HEAD_BYTES);
      const { bytesRead } = await handle.read(buffer, 0, HEAD_BYTES, 0);
      buffer = buffer.subarray(0, bytesRead);
    } finally {
      await handle.close();
    }
  }
  if (isBinary(buffer)) return null;
  return textHead(buffer.toString("utf8"), file, lineStart, complete);
}

async function imageOf(file: string, size?: number) {
  const [uri, dimensions] = await Promise.all([imageThumbnail(file, size), imageDimensions(file)]);
  return uri ? { uri, width: dimensions?.width ?? null, height: dimensions?.height ?? null } : null;
}

async function previewFile(
  workspace: Workspace,
  mention: FileMention,
  size?: number,
): Promise<MentionPreview> {
  const file = await locate(workspace, mention);
  if (!file) return { kind: "missing" };
  const info = await stat(file);
  const image = isImagePath(file) ? await imageOf(file, size) : null;
  const text = isImagePath(file) ? null : await readText(file, info.size, mention.lineStart);
  const relative = path.relative(workspace.root, file);
  return {
    kind: "file",
    path: relative && !relative.startsWith("..") ? relative : file,
    absolute: file,
    bytes: info.size,
    image,
    text,
  };
}

// ---- GitHub ----

const GH_PATHS = ["gh", "/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh"];
let ghCommand: Promise<string | null> | null = null;

function findGh(): Promise<string | null> {
  ghCommand ??= (async () => {
    for (const candidate of GH_PATHS) {
      if (candidate !== "gh" && !existsSync(candidate)) continue;
      if (await run(candidate, ["--version"])) return candidate;
    }
    return null;
  })();
  return ghCommand;
}

type Json = Record<string, unknown>;

/** A GitHub REST resource through `gh api`, else the public API; null when neither answers. */
async function githubApi(resource: string): Promise<Json | null> {
  const gh = await findGh();
  if (gh) {
    const output = await run(gh, ["api", resource]);
    if (output) {
      try {
        return JSON.parse(output.toString()) as Json;
      } catch {
        // Fall through to the public API.
      }
    }
  }
  try {
    const response = await fetch(`https://api.github.com/${resource}`, {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "paseo-chat-plus" },
      signal: AbortSignal.timeout(COMMAND_TIMEOUT),
    });
    return response.ok ? ((await response.json()) as Json) : null;
  } catch {
    return null;
  }
}

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => (typeof value === "number" ? value : null);
const login = (value: unknown): string | null =>
  value && typeof value === "object" ? str((value as Json).login) : null;

function emptyGithub(mention: GitHubMention): GitHubPreview {
  return {
    kind: "github",
    type: mention.kind,
    repo: `${mention.owner}/${mention.repo}`,
    url: mention.url,
    number: "number" in mention ? mention.number : null,
    title: null,
    state: null,
    author: null,
    date: null,
    sha: mention.kind === "commit" ? mention.sha : null,
    path: mention.kind === "blob" || mention.kind === "tree" ? mention.path : null,
    description: null,
    additions: null,
    deletions: null,
    comments: null,
    unavailable: false,
  };
}

function pullState(pull: Json): GitHubPreview["state"] {
  if (pull.merged === true || str(pull.merged_at)) return "merged";
  if (pull.state === "open" && pull.draft === true) return "draft";
  return pull.state === "open" ? "open" : "closed";
}

async function previewIssue(base: GitHubPreview, repo: string): Promise<GitHubPreview> {
  const number = base.number!;
  let pull = base.type === "pull" ? await githubApi(`repos/${repo}/pulls/${number}`) : null;
  const issue = pull ? null : await githubApi(`repos/${repo}/issues/${number}`);
  if (issue?.pull_request && !pull) pull = await githubApi(`repos/${repo}/pulls/${number}`);
  const found = pull ?? issue;
  if (!found) return { ...base, unavailable: true };
  return {
    ...base,
    type: pull ? "pull" : "issue",
    title: str(found.title),
    state: pull ? pullState(pull) : found.state === "open" ? "open" : "closed",
    author: login(found.user),
    date: str(found.created_at),
    additions: pull ? num(pull.additions) : null,
    deletions: pull ? num(pull.deletions) : null,
    comments: num(found.comments),
  };
}

async function previewCommit(
  base: GitHubPreview,
  mention: Extract<GitHubMention, { kind: "commit" }>,
  local: string | null,
): Promise<GitHubPreview> {
  if (local) {
    const shown = (
      await git(local, ["show", "-s", "--format=%H%x1f%an%x1f%aI%x1f%s", `${mention.sha}^{commit}`])
    )?.toString();
    if (shown) {
      const [sha, author, date, subject] = shown.trim().split("\x1f");
      const stat = (await git(local, ["show", "--shortstat", "--format=", sha!]))?.toString() ?? "";
      return {
        ...base,
        sha: sha ?? mention.sha,
        title: subject ?? null,
        author: author ?? null,
        date: date ?? null,
        additions: Number(/(\d+) insertion/.exec(stat)?.[1] ?? 0),
        deletions: Number(/(\d+) deletion/.exec(stat)?.[1] ?? 0),
      };
    }
  }
  const commit = await githubApi(`repos/${base.repo}/commits/${mention.sha}`);
  if (!commit) return { ...base, unavailable: true };
  const detail = (commit.commit ?? {}) as Json;
  const author = (detail.author ?? {}) as Json;
  const stats = (commit.stats ?? {}) as Json;
  return {
    ...base,
    sha: str(commit.sha) ?? mention.sha,
    title: str(detail.message)?.split("\n")[0] ?? null,
    author: login(commit.author) ?? str(author.name),
    date: str(author.date),
    additions: num(stats.additions),
    deletions: num(stats.deletions),
  };
}

async function previewRepo(base: GitHubPreview): Promise<GitHubPreview> {
  const repo = await githubApi(`repos/${base.repo}`);
  if (!repo) return { ...base, unavailable: true };
  return {
    ...base,
    title: str(repo.full_name) ?? base.repo,
    description: str(repo.description),
    date: str(repo.pushed_at),
  };
}

async function previewGithub(
  workspace: Workspace | null,
  mention: GitHubMention,
): Promise<MentionPreview> {
  const base = emptyGithub(mention);
  const local = workspace && workspace.remotes.has(base.repo.toLowerCase()) ? workspace.root : null;
  switch (mention.kind) {
    case "pull":
    case "issue":
      return previewIssue(base, base.repo);
    case "commit":
      return previewCommit(base, mention, local);
    case "repo":
      return previewRepo(base);
    default:
      // A file or folder link shows only what its URL says: the clone here may differ from GitHub.
      return base;
  }
}

// ---- Entry ----

const previews = new Map<string, { expires: number; value: Promise<MentionPreview> }>();

export function mentionPreview(
  paseo: PaseoApi,
  input: { agentId?: string; workspace?: string; target: string; size?: number },
): Promise<MentionPreview> {
  const mention = classifyMention(input.target);
  const byFolder = !input.agentId;
  if (!mention) return Promise.resolve({ kind: byFolder ? "foreign" : "missing" });
  const chat = input.agentId ?? `folder:${input.workspace ?? ""}`;
  const key = `${chat}\0${input.target}\0${input.size ?? ""}`;
  const known = previews.get(key);
  if (known && known.expires > Date.now()) return known.value;
  const value = (async (): Promise<MentionPreview> => {
    const workspace = await workspaceOf(paseo, input);
    if (byFolder && !workspace) return { kind: "foreign" };
    if (mention.type === "github") return previewGithub(workspace, mention);
    return workspace ? previewFile(workspace, mention, input.size) : { kind: "missing" };
  })();
  const ttl = mention.type === "github" ? GITHUB_TTL : FILE_TTL;
  previews.set(key, { expires: Date.now() + ttl, value });
  // A failure is not kept: the next hover asks again.
  value.catch(() => previews.delete(key));
  if (previews.size > MAX_CACHED) previews.delete(previews.keys().next().value!);
  return value;
}
