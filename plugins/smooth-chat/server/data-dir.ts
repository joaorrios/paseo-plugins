// Where this plugin keeps its data on the host: `<PASEO_HOME>/plugin-data/smooth-chat/<name>`.
import { homedir } from "node:os";
import path from "node:path";
import { PLUGIN_ID } from "../shared/comments";

export function paseoHome(env: Record<string, string | undefined> = process.env): string {
  return env.PASEO_HOME || path.join(env.HOME || homedir(), ".paseo");
}

export function pluginDataDir(name: string, home = paseoHome()): string {
  return path.join(home, "plugin-data", PLUGIN_ID, name);
}
