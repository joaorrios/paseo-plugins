// The Library: media, documents and links of one session, read from its timeline. The extraction
// is pure so it can be tested; the server resolves paths and checks they exist.
import { defineRpc } from "@getpaseo/plugin";
import { z } from "zod";

export type LibrarySection = "media" | "documents" | "links";
export type LibraryKind = "image" | "video" | "audio" | "file" | "link";
/** How the session touched the item, from weakest to strongest. */
export type MentionAction = "mentioned" | "read" | "fetched" | "used" | "edited" | "created";
export type MentionRole = "user" | "assistant" | "tool";

const mention = z.object({
  seq: z.number(),
  role: z.enum(["user", "assistant", "tool"]),
  action: z.enum(["mentioned", "read", "fetched", "used", "edited", "created"]),
  at: z.string(),
  /** The text as written in the conversation, used to find it on screen. */
  needle: z.string(),
});
export type Mention = z.infer<typeof mention>;

const item = z.object({
  id: z.string(),
  section: z.enum(["media", "documents", "links"]),
  kind: z.enum(["image", "video", "audio", "file", "link"]),
  /** Absolute path, or the URL of a link. */
  target: z.string(),
  name: z.string(),
  /** Path relative to the session's folder when inside it; the host for a link. */
  detail: z.string(),
  mentions: z.array(mention),
});
export type LibraryItem = z.infer<typeof item>;

export const libraryRpc = defineRpc({
  name: "library.list",
  input: z.object({ agentId: z.string() }),
  output: z.object({ cwd: z.string(), items: z.array(item) }),
});

export const libraryThumbnailRpc = defineRpc({
  name: "library.thumbnail",
  /** `size`: pixels on the image's shorter side, to cover a square tile; 192 when left out. */
  input: z.object({ agentId: z.string(), path: z.string(), size: z.number().optional() }),
  output: z.object({ uri: z.string().nullable() }),
});

/**
 * Thumbnail sizes the host makes, in pixels on the image's shorter side: a quick first paint at
 * the smallest, then the one that covers the tile at the screen's pixel ratio.
 */
export const THUMBNAIL_SIZES = [64, 128, 192, 288, 384, 480, 720] as const;
export const THUMBNAIL_PREVIEW = THUMBNAIL_SIZES[0];
/** The smallest size at least as large as asked (192 when not asked), so caches stay small. */
export function thumbnailSize(asked: number | undefined): number {
  const wanted = asked ?? 192;
  return THUMBNAIL_SIZES.find((size) => size >= wanted) ?? THUMBNAIL_SIZES.at(-1)!;
}

const IMAGE = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp", "heic"];
const VIDEO = ["mp4", "webm", "mov", "m4v", "mkv", "avi"];
const AUDIO = ["mp3", "wav", "m4a", "ogg", "oga", "flac", "aac", "opus"];
const DOCUMENT = new Set(
  (
    "md mdx txt pdf doc docx rtf odt xls xlsx csv tsv ppt pptx key pages numbers json jsonl " +
    "yaml yml toml xml html htm log zip tar gz sql ipynb har drawio excalidraw ts tsx js jsx " +
    "mjs cjs py go rs rb java kt swift c h cpp cs php sh zsh css scss vue svelte lua env"
  ).split(" "),
);

export function kindOf(path: string): Exclude<LibraryKind, "link"> | null {
  const extension = /\.([A-Za-z0-9]{1,10})$/.exec(path)?.[1]?.toLowerCase();
  if (!extension) return null;
  if (IMAGE.includes(extension)) return "image";
  if (VIDEO.includes(extension)) return "video";
  if (AUDIO.includes(extension)) return "audio";
  return DOCUMENT.has(extension) ? "file" : null;
}

const URL_PATTERN = /\bhttps?:\/\/[^\s<>()`"'\]]+(?:\([^\s<>()`"']*\)[^\s<>()`"'\]]*)*/g;
const TRAILING = /[.,;:!?*_~]+$/;
// A path: absolute, home-relative or with a folder, ending in an extension. Bare names count
// only inside backticks or a Markdown link, where they cannot be ordinary words.
const PATH_PATTERN =
  /(?:^|[\s(<[="'])((?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)+[\w@.+-]*\.[A-Za-z0-9]{1,10})(?=$|[\s)>\]"',:;!?]|\.(?:\s|$))/gm;
const QUOTED_PATTERN = /`([^`\s/]+\.[A-Za-z0-9]{1,10})`|\]\(([^)\s]+)\)/g;

export interface Found {
  kind: LibraryKind;
  /** A URL, or the path as written (relative paths are resolved by the server). */
  value: string;
  needle: string;
}

export function urlsIn(text: string): string[] {
  return [...text.matchAll(URL_PATTERN)].map((match) => match[0].replace(TRAILING, ""));
}

export function pathsIn(text: string): string[] {
  const withoutUrls = text.replace(URL_PATTERN, " ");
  const found = [...withoutUrls.matchAll(PATH_PATTERN)].map((match) => match[1]);
  for (const match of withoutUrls.matchAll(QUOTED_PATTERN)) {
    const value = match[1] ?? match[2];
    if (value && !/^[a-z]+:/i.test(value)) found.push(value.replace(/#.*$/, ""));
  }
  return found.filter((path) => kindOf(path) !== null);
}

export function found(text: string, files = true): Found[] {
  const result: Found[] = urlsIn(text).map((url) => ({ kind: "link", value: url, needle: url }));
  if (files)
    for (const path of pathsIn(text))
      result.push({ kind: kindOf(path)!, value: path, needle: path.split("/").pop() ?? path });
  return result;
}

interface TimelineEntry {
  seqStart: number;
  timestamp: string;
  item: { type: string };
}

export interface Raw {
  found: Found;
  mention: Mention;
}

/** Everything a timeline names, in order. Read-only tool reads of documents are left out. */
export function extract(entries: readonly TimelineEntry[]): Raw[] {
  const raws: Raw[] = [];
  const add = (
    entry: TimelineEntry,
    role: MentionRole,
    action: MentionAction,
    found: Found,
  ): void => {
    raws.push({
      found,
      mention: { seq: entry.seqStart, role, action, at: entry.timestamp, needle: found.needle },
    });
  };
  for (const entry of entries) {
    const item = entry.item as { type: string; [key: string]: unknown };
    if (item.type === "user_message" || item.type === "assistant_message") {
      const role = item.type === "user_message" ? "user" : "assistant";
      for (const each of found(String(item.text ?? ""))) add(entry, role, "mentioned", each);
      continue;
    }
    if (item.type !== "tool_call") continue;
    // A message from another agent or the CLI: a tool call that carries the message's text.
    const message = item.agentMessage as { text?: unknown } | undefined;
    if (typeof message?.text === "string") {
      for (const each of found(message.text)) add(entry, "user", "mentioned", each);
      continue;
    }
    const detail = (item.detail ?? {}) as { type?: string; [key: string]: unknown };
    const filePath = typeof detail.filePath === "string" ? detail.filePath : null;
    const file = (path: string): Found | null => {
      const kind = kindOf(path);
      return kind ? { kind, value: path, needle: path.split("/").pop() ?? path } : null;
    };
    if (detail.type === "write" || detail.type === "edit") {
      const each = filePath && file(filePath);
      if (each) add(entry, "tool", detail.type === "write" ? "created" : "edited", each);
    } else if (detail.type === "read") {
      const each = filePath && file(filePath);
      if (each && each.kind !== "file") add(entry, "tool", "read", each);
    } else if (detail.type === "fetch" && typeof detail.url === "string") {
      add(entry, "tool", "fetched", { kind: "link", value: detail.url, needle: detail.url });
    } else if (detail.type === "shell" && typeof detail.command === "string") {
      // Commands make screenshots and recordings; their documents are mostly noise.
      for (const each of found(`${detail.command}\n${String(detail.output ?? "")}`))
        if (each.kind !== "file" && each.kind !== "link") add(entry, "tool", "used", each);
    }
  }
  return raws;
}

const STRENGTH: MentionAction[] = ["mentioned", "read", "fetched", "used", "edited", "created"];

/** Groups mentions by target, newest item first. `resolve` returns null to drop an item. */
export function group(
  raws: readonly Raw[],
  resolve: (found: Found) => { target: string; name: string; detail: string } | null,
): LibraryItem[] {
  const byTarget = new Map<string, LibraryItem>();
  for (const raw of raws) {
    const resolved = resolve(raw.found);
    if (!resolved) continue;
    const id = `${raw.found.kind === "link" ? "link" : "file"}:${resolved.target}`;
    let entry = byTarget.get(id);
    if (!entry) {
      const kind = raw.found.kind;
      entry = {
        id,
        section: kind === "link" ? "links" : kind === "file" ? "documents" : "media",
        kind,
        ...resolved,
        mentions: [],
      };
      byTarget.set(id, entry);
    }
    const last = entry.mentions.at(-1);
    // One mention per timeline entry; keep the strongest action.
    if (last?.seq === raw.mention.seq) {
      if (STRENGTH.indexOf(raw.mention.action) > STRENGTH.indexOf(last.action))
        last.action = raw.mention.action;
    } else entry.mentions.push({ ...raw.mention });
  }
  return [...byTarget.values()].sort(
    (a, b) => (b.mentions.at(-1)?.seq ?? 0) - (a.mentions.at(-1)?.seq ?? 0),
  );
}
