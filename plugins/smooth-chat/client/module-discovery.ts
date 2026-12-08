// Finds Metro module IDs in the text of a Paseo web bundle by what each module exports,
// for builds whose SHA-256 is not in the approved table. Metro writes every module as
// `__d(function(...){...},<id>,[<deps>]);` and exports as `defineProperty(e,"Name",...)` or
// `e.Name=`. A spec that matches no module, or more than one, fails the whole search: the
// plugin only calls `__r` with an ID it is sure of, since requiring a module runs it.

export interface ModuleSpec {
  /** Every name the module must export; the first one locates candidates. */
  exports: readonly string[];
  /** A string literal the module must contain, when the export names alone repeat. */
  marker?: string;
  /** Accept a module that only re-exports the first name from another module. */
  reexport?: boolean;
}

const MODULE_START = "__d(function";
const MODULE_END = /\},(\d+),\[[\d,]*\]\);/g;

function escape(name: string): string {
  return name.replace(/[$]/g, "\\$&");
}

function exportsName(body: string, name: string): boolean {
  return (
    body.includes(`"${name}",{enumerable:!0`) ||
    new RegExp(`[,;(]_?\\w+\\.${escape(name)}=`).test(body)
  );
}

// Paseo 0.20.0 builds with inline requires: `return r(d[4]).Name` instead of `return t.Name`.
function reexportsName(body: string, name: string): boolean {
  return new RegExp(
    `"${escape(name)}",\\{enumerable:!0,get:function\\(\\)\\{return (?:\\w+|r\\(_?d\\[\\d+\\]\\))\\.${escape(name)}\\}`,
  ).test(body);
}

function candidates(source: string, name: string): Map<number, string> {
  const found = new Map<number, string>();
  const pattern = new RegExp(
    `"${escape(name)}",\\{enumerable:!0|[,;(]_?\\w+\\.${escape(name)}=`,
    "g",
  );
  for (let match = pattern.exec(source); match; match = pattern.exec(source)) {
    const start = source.lastIndexOf(MODULE_START, match.index);
    MODULE_END.lastIndex = match.index;
    const end = MODULE_END.exec(source);
    if (start < 0 || !end || source.lastIndexOf(MODULE_START, end.index) !== start) continue;
    found.set(Number(end[1]), source.slice(start, end.index + end[0].length));
  }
  return found;
}

export function findModuleIds<Key extends string>(
  source: string,
  specs: Record<Key, ModuleSpec>,
): Record<Key, number> | null {
  const ids = {} as Record<Key, number>;
  for (const key of Object.keys(specs) as Key[]) {
    const spec = specs[key];
    const [first] = spec.exports;
    if (!first) return null;
    const matches = [...candidates(source, first)].filter(
      ([, body]) =>
        spec.exports.every((name) => exportsName(body, name)) &&
        (spec.reexport || !reexportsName(body, first)) &&
        (!spec.marker || body.includes(`"${spec.marker}"`)),
    );
    if (matches.length !== 1) return null;
    ids[key] = matches[0]![0];
  }
  return ids;
}
