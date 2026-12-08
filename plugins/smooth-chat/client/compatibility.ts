import {
  INPUT_MARKED_SPEC,
  MODULE_IDS,
  MODULE_SPECS,
  OPTIONAL_MODULE_SPECS,
  type ModuleIds,
} from "./host-contracts";
import { findModuleIds } from "./module-discovery";
import { PLUGIN_ID } from "../shared/comments";

// Exact released assets: a version number alone cannot identify Metro module IDs.
export const RELEASES = {
  f1b93de7e0811820ee6b96c9caaac34c38daddfe0c3ab03b1ca2393b47747e68: "0.11.2",
  f420d2f7bf85d22207ea62dc54b5593e9dee8b4261874a83fa8e37f938872486: "0.11.4",
  "5a975098ad9ec6669f1a0178c5f83a8ab7b5975c65c346531237791534f84a22": "0.12.0",
  "269886d0638f3706f54eb706ede3bdb27046f532470d5dd59fe9cd155cb14bdf": "0.13.0",
  e34d305be181eda51066d03f7d1516b4603cc4661643e1ca3d818f2bba3e7363: "0.14.0",
  "345b53883b5dd0446db4291c11275c684f12e08ffd9a907602a2416bc01bf750": "0.15.0",
  "1f7ef9007c95f12dbe1df9f50e01de2c7645e864366d95448516c63dd8c35aa0": "0.15.1",
  "6446aac88feb9d7f5e2c343fafde51c4778465ce3496afc77b3a771da00ce4cd": "0.15.2",
  // docs/qa-evidence/paseo-0.16.0/module-discovery.txt: the IDs module discovery found.
  e88baceb30a1059e0f367007df56f5a0e616075aaa532771590e768367fa85b2: "0.16.0",
} as const;

/** `version` is null when the modules were found in a build no one has checked. */
export interface Release {
  version: string | null;
  ids: ModuleIds;
}

export type Identification = { kind: "release"; release: Release } | { kind: "incompatible" };

// Bundle names carry a content hash, so modules found once for a URL stay valid for it.
// A cache written before an optional module was added lacks it, so the bundle is searched again.
const DISCOVERED_KEY = `${PLUGIN_ID}:discovered-modules`;

export async function identifyRelease(): Promise<Identification | null> {
  // Paseo 0.20.0 adds lazy chunks named index-<hash>.js to <head>, ahead of the entry's
  // deferred tag, so the deferred one wins.
  const entries = Array.from(document.scripts).filter((script) =>
    /\/index-[a-f\d]+\.js(?:\?|$)/.test(script.src),
  );
  const url = (entries.find((script) => script.defer) ?? entries[0])?.src;
  if (!url) return null;
  const cached = readDiscovered(url);
  if (cached) return { kind: "release", release: { version: null, ids: cached } };
  const response = await fetch(url);
  if (!response.ok) return null;
  const bytes = await response.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hash = Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
  const version = RELEASES[hash as keyof typeof RELEASES];
  if (version) return { kind: "release", release: { version, ids: MODULE_IDS[version] } };
  const source = new TextDecoder().decode(bytes);
  const required =
    findModuleIds(source, MODULE_SPECS) ??
    findModuleIds(source, { ...MODULE_SPECS, input: INPUT_MARKED_SPEC });
  if (!required) return { kind: "incompatible" };
  const ids: ModuleIds = { ...required };
  for (const [key, spec] of Object.entries(OPTIONAL_MODULE_SPECS))
    Object.assign(ids, findModuleIds(source, { [key]: spec }));
  try {
    const searched = Object.keys(OPTIONAL_MODULE_SPECS);
    localStorage.setItem(DISCOVERED_KEY, JSON.stringify({ url, ids, searched }));
  } catch {
    // The next load searches again.
  }
  return { kind: "release", release: { version: null, ids } };
}

function readDiscovered(url: string): ModuleIds | null {
  try {
    const cached = JSON.parse(localStorage.getItem(DISCOVERED_KEY) ?? "null") as {
      url?: unknown;
      ids?: ModuleIds;
      searched?: unknown;
    } | null;
    const searched = Array.isArray(cached?.searched) ? cached.searched : [];
    const complete = Object.keys(OPTIONAL_MODULE_SPECS).every((key) => searched.includes(key));
    return cached?.url === url && cached.ids && complete ? cached.ids : null;
  } catch {
    return null;
  }
}
