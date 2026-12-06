// Smooth Chat was Chat Plus, ID `session-comments`, until Smooth Chat 1.0.0. Paseo keys a plugin's host data by
// its ID, so on start this copies what the old ID left on the host to the new one: the comment
// store (plugin settings) and plugin data (context answers, next-message suggestions and the
// Claude launcher). It copies only what the new ID does not have yet, and never deletes the old
// copy, which stays as the way back. It runs synchronously, before the settings are registered.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { LEGACY_PLUGIN_IDS, PLUGIN_ID } from "../shared/comments";

export function paseoHome(env: Record<string, string | undefined> = process.env): string {
  return env.PASEO_HOME || path.join(env.HOME || homedir(), ".paseo");
}

/** `<PASEO_HOME>/plugin-data/<id>/<name>`. */
export function pluginDataDir(name: string, id = PLUGIN_ID, home = paseoHome()): string {
  return path.join(home, "plugin-data", id, name);
}

/** True when a settings file is missing, unreadable or holds only empty values. */
function settingsEmpty(file: string): boolean {
  try {
    const { values } = JSON.parse(readFileSync(file, "utf8")) as { values?: unknown };
    if (!values || typeof values !== "object") return true;
    return Object.values(values).every(
      (value) =>
        value == null || (typeof value === "object" && Object.keys(value as object).length === 0),
    );
  } catch {
    return true;
  }
}

export interface MigrationReport {
  from: string;
  copied: string[];
  kept: string[];
}

/** Copies the legacy IDs' settings and data to `PLUGIN_ID` where it has none. */
export function migrateLegacyData(home = paseoHome()): MigrationReport[] {
  const reports: MigrationReport[] = [];
  for (const legacy of LEGACY_PLUGIN_IDS) {
    const report: MigrationReport = { from: legacy, copied: [], kept: [] };
    // Settings: one JSON file per settings ID, in Paseo's `{ version, values }` format.
    const oldSettings = path.join(home, "plugin-settings", legacy);
    const newSettings = path.join(home, "plugin-settings", PLUGIN_ID);
    if (existsSync(oldSettings)) {
      for (const name of readdirSync(oldSettings).filter((each) => each.endsWith(".json"))) {
        const target = path.join(newSettings, name);
        if (!settingsEmpty(target)) {
          report.kept.push(`plugin-settings/${name}`);
          continue;
        }
        mkdirSync(newSettings, { recursive: true });
        // Through a temporary name, so Paseo never reads half a file.
        const temporary = `${target}.${process.pid}.migrating`;
        cpSync(path.join(oldSettings, name), temporary);
        renameSync(temporary, target);
        report.copied.push(`plugin-settings/${name}`);
      }
    }
    // Plugin data: whole folders, each copied only when the new ID has none of it.
    const oldData = path.join(home, "plugin-data", legacy);
    const newData = path.join(home, "plugin-data", PLUGIN_ID);
    if (existsSync(oldData)) {
      for (const name of readdirSync(oldData)) {
        const source = path.join(oldData, name);
        const target = path.join(newData, name);
        if (existsSync(target)) {
          report.kept.push(`plugin-data/${name}`);
          continue;
        }
        mkdirSync(newData, { recursive: true });
        cpSync(source, target, {
          recursive: statSync(source).isDirectory(),
          preserveTimestamps: true,
        });
        report.copied.push(`plugin-data/${name}`);
      }
    }
    if (report.copied.length || report.kept.length) reports.push(report);
  }
  return reports;
}
