// Reads a session's timeline for the Library and keeps what it read, so a refresh fetches only
// the new entries. Paths are resolved against the session's folder and must exist. A preview reads
// only files Paseo's daemon would serve to this chat (`./workspace-paths`).
import { execFile } from "node:child_process";
import { statSync } from "node:fs";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import type { PluginHandlerContext } from "@getpaseo/plugin/server";

type PaseoApi = PluginHandlerContext["paseo"];
import {
  extract,
  group,
  THUMBNAIL_PREVIEW,
  thumbnailSize,
  type Found,
  type LibraryItem,
  type Raw,
} from "../shared/library";
import { authorizedFile, workspaceRoots } from "./workspace-paths";

const PAGE = 400;
/** Older history past this many entries is left out of a first read. */
const MAX_ENTRIES = 12_000;
/** Images up to this size are scaled down; past it they keep the icon. */
const MAX_SOURCE = 64 * 1024 * 1024;
/** Sent as they are when the host cannot scale images (no `sips`) or for SVG. */
const MAX_UNSCALED = 256 * 1024;

type Cursor = { epoch: string; seq: number };
interface Cached {
  epoch: string;
  end: Cursor | null;
  cwd: string;
  raws: Raw[];
}
const cache = new Map<string, Cached>();

type Page = Awaited<ReturnType<ReturnType<PaseoApi["agents"]["ref"]>["timeline"]["refetch"]>>;

async function read(paseo: PaseoApi, agentId: string): Promise<Cached> {
  const timeline = paseo.agents.ref(agentId).timeline;
  const known = cache.get(agentId);
  if (known?.end) {
    const raws = [...known.raws];
    let end: Cursor | null = known.end;
    let page: Page;
    let replaced = false;
    do {
      page = await timeline.refetch({ direction: "after", cursor: end, limit: PAGE });
      if (page.reset || page.staleCursor || page.epoch !== known.epoch) {
        replaced = true;
        break;
      }
      raws.push(...extract(page.entries));
      end = page.endCursor ?? end;
    } while (page.hasNewer && page.entries.length);
    if (!replaced) {
      const next = { ...known, end, raws, cwd: page.agent?.cwd ?? known.cwd };
      cache.set(agentId, next);
      return next;
    }
  }
  let page = await timeline.refetch({ direction: "tail", limit: PAGE });
  const epoch = page.epoch;
  const end = page.endCursor;
  const cwd = page.agent?.cwd ?? "";
  const pages: Raw[][] = [extract(page.entries)];
  let count = page.entries.length;
  while (page.hasOlder && page.startCursor && count < MAX_ENTRIES) {
    page = await timeline.refetch({ direction: "before", cursor: page.startCursor, limit: PAGE });
    if (page.epoch !== epoch || !page.entries.length) break;
    pages.unshift(extract(page.entries));
    count += page.entries.length;
  }
  const next = { epoch, end, cwd, raws: pages.flat() };
  cache.set(agentId, next);
  return next;
}

function absolute(cwd: string, value: string): string {
  if (value.startsWith("~/")) return path.join(homedir(), value.slice(2));
  return path.resolve(cwd || homedir(), value);
}

function isFile(file: string): boolean {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export async function listLibrary(
  paseo: PaseoApi,
  agentId: string,
): Promise<{ cwd: string; items: LibraryItem[] }> {
  const { cwd, raws } = await read(paseo, agentId);
  const exists = new Map<string, boolean>();
  const items = group(raws, (found: Found) => {
    if (found.kind === "link") {
      if (!URL.canParse(found.value)) return null;
      const name = found.value.replace(/^https?:\/\//, "").replace(/\/$/, "");
      return { target: found.value, name, detail: "" };
    }
    const target = absolute(cwd, found.value);
    let present = exists.get(target);
    if (present === undefined) {
      present = isFile(target);
      exists.set(target, present);
    }
    if (!present) return null;
    const relative = cwd ? path.relative(cwd, target) : target;
    return {
      target,
      name: path.basename(target),
      detail: relative.startsWith("..") ? target.replace(homedir(), "~") : relative,
    };
  });
  return { cwd, items };
}

const MIME: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".bmp": "image/bmp",
  ".heic": "image/heic",
  ".svg": "image/svg+xml",
};

// Thumbnails by file, change time, size and thumbnail size; a few KB to 50 KB each.
const scaled = new Map<string, Promise<string | null>>();
const MAX_SCALED = 1200;
/** Files this small go as they are: scaling them saves nothing worth a process. */
const SMALL = 48 * 1024;
// `sips` runs at most this many at once; the rest wait in order.
const PARALLEL = 2;
let running = 0;
const waiting: (() => void)[] = [];

async function slot<T>(work: () => Promise<T>): Promise<T> {
  if (running >= PARALLEL) await new Promise<void>((resolve) => waiting.push(resolve));
  running += 1;
  try {
    return await work();
  } finally {
    running -= 1;
    waiting.shift()?.();
  }
}

function sips(args: string[]): Promise<string> {
  return new Promise((resolve, reject) =>
    execFile("/usr/bin/sips", args, { timeout: 15_000 }, (error, stdout) =>
      error ? reject(error) : resolve(String(stdout)),
    ),
  );
}

/** Writes `file` scaled by `args` in `format` and returns it as a data URI. */
async function scaledUri(file: string, args: string[], png: boolean): Promise<string> {
  const folder = await mkdtemp(path.join(tmpdir(), "smooth-chat-thumb-"));
  const out = path.join(folder, png ? "thumb.png" : "thumb.jpg");
  try {
    const format = png
      ? ["-s", "format", "png"]
      : ["-s", "format", "jpeg", "-s", "formatOptions", "80"];
    await slot(() => sips([...args, ...format, file, "--out", out]));
    return `data:${png ? "image/png" : "image/jpeg"};base64,${(await readFile(out)).toString("base64")}`;
  } finally {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined);
  }
}

interface Dimensions {
  width: number;
  height: number;
  alpha: boolean;
}
const dimensions = new Map<string, Promise<Dimensions | null>>();

function dimensionsOf(file: string, key: string): Promise<Dimensions | null> {
  let known = dimensions.get(key);
  if (!known) {
    known = slot(() => sips(["-g", "pixelWidth", "-g", "pixelHeight", "-g", "hasAlpha", file]))
      .then((info) => {
        const width = Number(/pixelWidth: (\d+)/.exec(info)?.[1]);
        const height = Number(/pixelHeight: (\d+)/.exec(info)?.[1]);
        return width && height ? { width, height, alpha: /hasAlpha: yes/.test(info) } : null;
      })
      .catch(() => null);
    dimensions.set(key, known);
    if (dimensions.size > MAX_SCALED) dimensions.delete(dimensions.keys().next().value!);
  }
  return known;
}

/** Formats that may carry transparency stay PNG in the first pass, which reads no dimensions. */
const MAY_BE_CLEAR = new Set([".png", ".gif", ".webp", ".bmp"]);

/**
 * The first pass (`THUMBNAIL_PREVIEW`) is one `sips` run on the original, 2x the preview on the
 * longer side, so the tiles fill as fast as a single pass did. Later passes read the image's
 * dimensions once and scale it to `size` pixels on its shorter side, so it covers a square tile
 * of that many pixels (the longer side stops at four times that); JPEG unless it is transparent.
 */
async function scale(
  file: string,
  key: string,
  size: number,
  bytes: number,
): Promise<string | null> {
  const extension = path.extname(file).toLowerCase();
  const raw = async () =>
    `data:${MIME[extension]};base64,${(await readFile(file)).toString("base64")}`;
  if (extension === ".svg") return bytes <= MAX_UNSCALED ? raw() : null;
  const rawFits = extension !== ".heic";
  if (process.platform !== "darwin") return rawFits && bytes <= MAX_UNSCALED ? raw() : null;
  if (rawFits && bytes <= SMALL) return raw();
  if (size === THUMBNAIL_PREVIEW)
    return scaledUri(file, ["-Z", String(size * 2)], MAY_BE_CLEAR.has(extension));
  const known = await dimensionsOf(file, key);
  if (!known) return null;
  const { width, height } = known;
  const ratio = Math.min(1, size / Math.min(width, height), (size * 4) / Math.max(width, height));
  return scaledUri(
    file,
    [
      "-z",
      String(Math.max(1, Math.round(height * ratio))),
      String(Math.max(1, Math.round(width * ratio))),
    ],
    known.alpha,
  );
}

/**
 * A small data URI for an image the session named, `size` pixels on its shorter side (one of
 * `THUMBNAIL_SIZES`); null for anything else. Paseo carries RPC results over its socket, so a
 * screenshot sent whole (megabytes in base64) held up the others and was decoded at full size.
 */
export async function libraryThumbnail(
  paseo: PaseoApi,
  agentId: string,
  file: string,
  size?: number,
): Promise<string | null> {
  if (!MIME[path.extname(file).toLowerCase()]) return null;
  const { raws, cwd } = cache.get(agentId) ?? (await read(paseo, agentId));
  // Only images this session named, so the RPC cannot ask for any path...
  if (!raws.some((raw) => raw.found.kind === "image" && absolute(cwd, raw.found.value) === file))
    return null;
  // ...and a name in chat text is no permission: the daemon's own rule decides (./workspace-paths).
  const real = await authorizedFile(await workspaceRoots(cwd), file);
  if (!real || !MIME[path.extname(real).toLowerCase()]) return null;
  return imageThumbnail(real, size);
}

/** The pixel size of an image the caller already checked it may read; null where unknown. */
export async function imageDimensions(
  file: string,
): Promise<{ width: number; height: number } | null> {
  if (process.platform !== "darwin" || path.extname(file).toLowerCase() === ".svg") return null;
  const info = await stat(file).catch(() => null);
  if (!info?.isFile() || info.size > MAX_SOURCE) return null;
  const known = await dimensionsOf(file, `${file}\0${info.mtimeMs}\0${info.size}`);
  return known && { width: known.width, height: known.height };
}

/**
 * A data URI of an image the caller already checked it may read, `size` pixels on its shorter
 * side (one of `THUMBNAIL_SIZES`); null when it is not an image or is too large.
 */
export async function imageThumbnail(file: string, size?: number): Promise<string | null> {
  if (!MIME[path.extname(file).toLowerCase()]) return null;
  const info = await stat(file).catch(() => null);
  if (!info?.isFile() || info.size > MAX_SOURCE) return null;
  const pixels = thumbnailSize(size);
  const source = `${file}\0${info.mtimeMs}\0${info.size}`;
  const key = `${source}\0${pixels}`;
  let result = scaled.get(key);
  if (!result) {
    result = scale(file, source, pixels, info.size).catch(() => null);
    scaled.set(key, result);
    if (scaled.size > MAX_SCALED) scaled.delete(scaled.keys().next().value!);
  }
  return result;
}
