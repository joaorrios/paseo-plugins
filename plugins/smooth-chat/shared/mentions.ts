// Mention previews: a file of the workspace or a GitHub link named in a chat message shows a
// preview card on hover. Detection is pure and shared: the web addon finds mentions in the text
// and the host classifies the same string again before it reads anything.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "avif",
  "bmp",
  "heic",
  "ico",
]);

/** Extensions a bare file name needs to count as a mention; paths with a slash need one too. */
const FILE_EXTENSIONS = new Set([
  ...IMAGE_EXTENSIONS,
  ..."ts tsx js jsx mjs cjs mts cts json jsonc jsonl md mdx txt yml yaml toml ini env xml html htm css scss sass less py rb go rs java kt kts swift c h cc cpp hpp cs php sh bash zsh fish sql lua vue svelte astro graphql gql proto gradle lock log csv tsv pdf mp4 mov webm mp3 wav".split(
    " ",
  ),
]);

export type FileMention = {
  type: "file";
  path: string;
  lineStart?: number;
  lineEnd?: number;
};

export type GitHubMention = {
  type: "github";
  url: string;
  owner: string;
  repo: string;
} & (
  | { kind: "pull" | "issue"; number: number }
  | { kind: "commit"; sha: string }
  | { kind: "blob"; ref: string; path: string; lineStart?: number; lineEnd?: number }
  /** A folder at a branch, tag or commit; an empty path is the repository's top. */
  | { kind: "tree"; ref: string; path: string }
  | { kind: "repo" }
  | { kind: "other"; section: string }
);

export type Mention = FileMention | GitHubMention;

const GITHUB = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(.*))?$/i;
const LINE_HASH = /^L(\d+)(?:C\d+)?(?:-L?(\d+)(?:C\d+)?)?$/i;
const LINE_SUFFIX = /^(.*?):(\d+)(?::\d+)?(?:-(\d+)(?::\d+)?)?$/;

function lines(start?: string, end?: string): { lineStart?: number; lineEnd?: number } {
  const lineStart = start ? Number(start) : undefined;
  const lineEnd = end ? Number(end) : undefined;
  return {
    ...(lineStart ? { lineStart } : {}),
    ...(lineEnd && lineStart && lineEnd > lineStart ? { lineEnd } : {}),
  };
}

function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function parseGitHubUrl(raw: string): GitHubMention | null {
  const url = raw.trim();
  const [withoutHash, hash = ""] = url.split("#", 2);
  const match = GITHUB.exec(withoutHash!.split("?")[0]!);
  if (!match) return null;
  const [, owner, repo, rest = ""] = match;
  // Only `.` and `-`, as GitHub allows, but never a path segment of dots: `gh api` would resolve it.
  if (!owner || !repo || /^\.+$/.test(owner) || /^\.+$/.test(repo)) return null;
  const base = { type: "github" as const, url, owner, repo };
  const parts = rest.split("/").filter(Boolean).map(decode);
  const [section, first, ...more] = parts;
  if (!section) return { ...base, kind: "repo" };
  if ((section === "pull" || section === "pulls") && /^\d+$/.test(first ?? "")) {
    // A commit inside a pull request reads as that commit.
    if (more[0] === "commits" && /^[0-9a-f]{7,40}$/i.test(more[1] ?? ""))
      return { ...base, kind: "commit", sha: more[1]! };
    return { ...base, kind: "pull", number: Number(first) };
  }
  if (section === "issues" && /^\d+$/.test(first ?? ""))
    return { ...base, kind: "issue", number: Number(first) };
  if (section === "commit" && /^[0-9a-f]{7,40}$/i.test(first ?? ""))
    return { ...base, kind: "commit", sha: first! };
  if (section === "blob" && first && more.length) {
    const hashLines = LINE_HASH.exec(hash);
    return {
      ...base,
      kind: "blob",
      ref: first,
      path: more.join("/"),
      ...lines(hashLines?.[1], hashLines?.[2]),
    };
  }
  if (section === "tree" && first)
    return { ...base, kind: "tree", ref: first, path: more.join("/") };
  return { ...base, kind: "other", section };
}

function extensionOf(path: string): string {
  const name = path.slice(path.lastIndexOf("/") + 1);
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

/** Product names written like files ("Node.js", "Next.js") are not mentions. */
function looksLikeName(path: string): boolean {
  return !path.includes("/") && /^[A-Z][a-z]+\.js$/.test(path);
}

/**
 * The file or GitHub link a link target or a piece of text names, or null. Accepts what Paseo
 * puts in a chat link's href: a path relative to the workspace, an absolute path, `file://`, a
 * line suffix (`:12`, `:12-20`, `#L12-L20`), or a URL.
 */
export function classifyMention(raw: string): Mention | null {
  let value = raw.trim().replace(/^['"`]+|['"`]+$/g, "");
  if (!value) return null;
  if (/^https?:\/\//i.test(value)) return parseGitHubUrl(value);
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^file:/i.test(value)) return null;
  if (/\s/.test(value)) return null;
  const fileUrl = /^file:/i.test(value);
  if (fileUrl) value = value.replace(/^file:\/\/(?:localhost)?/i, "");
  let range: { lineStart?: number; lineEnd?: number } = {};
  const hash = value.indexOf("#");
  if (hash >= 0) {
    const found = LINE_HASH.exec(value.slice(hash + 1));
    range = lines(found?.[1], found?.[2]);
    value = value.slice(0, hash);
  }
  const suffix = LINE_SUFFIX.exec(value);
  if (suffix && !/^[A-Za-z]$/.test(suffix[1]!)) {
    value = suffix[1]!;
    range = lines(suffix[2], suffix[3]);
  }
  value = value.replace(/\\/g, "/").replace(/[.,;:!?)\]]+$/, "");
  if (fileUrl) value = decode(value);
  if (!value || value.endsWith("/")) return null;
  if (!FILE_EXTENSIONS.has(extensionOf(value)) || looksLikeName(value)) return null;
  return { type: "file", path: value, ...range };
}

const PATH_CHAR = String.raw`[\w@+%~-]`;
const SEGMENT = String.raw`${PATH_CHAR}[\w@.+%~-]*`;
const EXTENSIONS = [...FILE_EXTENSIONS].sort((a, b) => b.length - a.length).join("|");
// A path: optional prefix, segments, a file name with a known extension, an optional line suffix.
// It must not touch other path characters on either side, so a URL is never split.
const TEXT_MENTION = new RegExp(
  String.raw`(?<![\w@.%+~:/\\-])((?:~\/|\.{1,2}\/|\/)?(?:${SEGMENT}\/)*${SEGMENT}\.(?:${EXTENSIONS}))(?::\d+(?:-\d+)?)?(?![\w@%+/\\-]|\.[\w])`,
  "gi",
);

export interface TextMention {
  start: number;
  end: number;
  text: string;
}

/** File mentions in plain text, as offsets into it. */
export function findTextMentions(text: string): TextMention[] {
  if (!text.includes(".")) return [];
  const found: TextMention[] = [];
  for (const match of text.matchAll(TEXT_MENTION)) {
    const value = match[0];
    if (!classifyMention(value)) continue;
    found.push({ start: match.index, end: match.index + value.length, text: value });
  }
  return found;
}

export function isImagePath(path: string): boolean {
  return IMAGE_EXTENSIONS.has(extensionOf(path));
}

const textPreview = z.object({
  /** Up to `PREVIEW_LINES` lines, from `firstLine`. */
  head: z.string(),
  firstLine: z.number(),
  /** Lines in the whole file; null when it is too large to count. */
  lines: z.number().nullable(),
  /** The language for highlighting, from the extension. */
  language: z.string(),
});
export type TextPreview = z.infer<typeof textPreview>;

const imagePreview = z.object({
  uri: z.string(),
  width: z.number().nullable(),
  height: z.number().nullable(),
});

const filePreview = z.object({
  kind: z.literal("file"),
  /** Relative to the workspace when inside it. */
  path: z.string(),
  /** For opening the file in Paseo. */
  absolute: z.string(),
  bytes: z.number(),
  image: imagePreview.nullable(),
  text: textPreview.nullable(),
});

const githubPreview = z.object({
  kind: z.literal("github"),
  type: z.enum(["pull", "issue", "commit", "blob", "tree", "repo", "other"]),
  repo: z.string(),
  url: z.string(),
  number: z.number().nullable(),
  title: z.string().nullable(),
  state: z.enum(["open", "closed", "merged", "draft"]).nullable(),
  author: z.string().nullable(),
  date: z.string().nullable(),
  sha: z.string().nullable(),
  path: z.string().nullable(),
  description: z.string().nullable(),
  additions: z.number().nullable(),
  deletions: z.number().nullable(),
  comments: z.number().nullable(),
  /** Why the details are missing: the host has no access to the repository, or no network. */
  unavailable: z.boolean(),
});

export const mentionPreview = z.discriminatedUnion("kind", [
  filePreview,
  githubPreview,
  z.object({ kind: z.literal("missing") }),
  // The phone asks every host it knows; a host that does not have the workspace says so.
  z.object({ kind: z.literal("foreign") }),
]);
export type MentionPreview = z.infer<typeof mentionPreview>;
export type FilePreview = z.infer<typeof filePreview>;
export type GitHubPreview = z.infer<typeof githubPreview>;

export const PREVIEW_LINES = 12;

export const mentionPreviewRpc = defineRpc({
  name: "mentions.preview",
  /**
   * `target`: the link's href or the text as written; `size`: thumbnail pixels, shorter side.
   * The chat is named by `agentId` (web) or by its workspace folder (`workspace`, the phone, which
   * knows the folder but not the agent); the host reads only inside a workspace it has.
   */
  input: z.object({
    agentId: z.string().optional(),
    workspace: z.string().optional(),
    target: z.string(),
    size: z.number().optional(),
  }),
  output: mentionPreview,
});

// ---- Phone ----

const caseless = (word: string) =>
  word.replace(/[a-z]/g, (letter) => `[${letter}${letter.toUpperCase()}]`);
const NATIVE_EXTENSIONS = [...FILE_EXTENSIONS]
  .sort((a, b) => b.length - a.length)
  .map(caseless)
  .join("|");
const NATIVE_CHAR = String.raw`[a-zA-Z0-9_@%~\x2d]`;
const NATIVE_SEGMENT = String.raw`${NATIVE_CHAR}[a-zA-Z0-9_@.%~\x2d]*`;
/**
 * `TEXT_MENTION` for the app's Markdown engine, which runs Paseo's link pattern natively
 * (java.util.regex on Android): no flags, case spelled out, and `+` and `-` as hex escapes, since
 * the engine drops a pattern whose first lookbehind holds a literal `+`. Appended to Paseo's
 * pattern as another alternative, so text Paseo already links keeps Paseo's match.
 */
export const NATIVE_TEXT_MENTION = String.raw`(?<![a-zA-Z0-9_@.%\x2b~:/\\\x2d])(?:~/|\.{1,2}/|/)?(?:${NATIVE_SEGMENT}/)*${NATIVE_SEGMENT}\.(?:${NATIVE_EXTENSIONS})(?::\d+(?:\x2d\d+)?)?(?![a-zA-Z0-9_@%\x2b/\\\x2d]|\.[a-zA-Z0-9_])`;

const LANGUAGES: Record<string, string> = {
  ts: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  js: "ts",
  jsx: "ts",
  mjs: "ts",
  cjs: "ts",
  json: "json",
  jsonc: "ts",
  jsonl: "json",
  py: "hash",
  rb: "hash",
  sh: "hash",
  bash: "hash",
  zsh: "hash",
  fish: "hash",
  yml: "hash",
  yaml: "hash",
  toml: "hash",
  ini: "hash",
  env: "hash",
  go: "c",
  rs: "c",
  java: "c",
  kt: "c",
  kts: "c",
  swift: "c",
  c: "c",
  h: "c",
  cc: "c",
  cpp: "c",
  hpp: "c",
  cs: "c",
  php: "c",
  css: "css",
  scss: "c",
  sass: "c",
  less: "c",
  gradle: "c",
  proto: "c",
  graphql: "hash",
  gql: "hash",
  sql: "sql",
  lua: "sql",
  html: "markup",
  htm: "markup",
  xml: "markup",
  vue: "markup",
  svelte: "markup",
  astro: "markup",
  md: "markdown",
  mdx: "markdown",
};

/** The highlighting family of a file: how comments and strings are written in it. */
export function languageOf(path: string): string {
  return LANGUAGES[extensionOf(path)] ?? "plain";
}

/** A whole code span that names a file, for the engine's inline code links (same rules). */
export const NATIVE_CODE_MENTION = String.raw`^(?:~/|\.{1,2}/|/)?(?:${NATIVE_SEGMENT}/)*${NATIVE_SEGMENT}\.(?:${NATIVE_EXTENSIONS})(?::\d+(?:\x2d\d+)?)?$`;
