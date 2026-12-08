import assert from "node:assert/strict";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { authorizedFile, daemonScope } from "../server/workspace-paths";

test("file access follows the daemon: workspace, worktrees and user content, never daemon state", async () => {
  const base = await realpath(await mkdtemp(path.join(tmpdir(), "workspace-paths-test-")));
  try {
    const home = path.join(base, ".paseo");
    const workspace = path.join(base, "project");
    const files = {
      config: path.join(home, "config.json"),
      keypair: path.join(home, "daemon-keypair.json"),
      attachment: path.join(home, "paseo-attachments", "x", "shot.png"),
      upload: path.join(home, "uploads", "file.pdf"),
      desktop: path.join(home, "desktop-attachments", "pic.jpg"),
      plan: path.join(home, "plans", "plan.md"),
      worktree: path.join(home, "worktrees", "abc", "repo", "a.png"),
      inside: path.join(workspace, "src", "a.ts"),
      outside: path.join(base, "elsewhere", "b.png"),
    };
    for (const file of Object.values(files)) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, "x");
    }
    const scope = await daemonScope(home);
    const allowed = async (file: string, roots = [workspace]) =>
      (await authorizedFile(roots, file, scope)) !== null;
    assert.equal(await allowed(files.inside), true, "a workspace file");
    for (const name of ["attachment", "upload", "desktop", "plan", "worktree"] as const)
      assert.equal(await allowed(files[name]), true, name);
    assert.equal(await allowed(files.config), false, "~/.paseo/config.json");
    assert.equal(await allowed(files.keypair), false, "a daemon secret");
    assert.equal(await allowed(files.outside), false, "outside every root");
    assert.equal(
      await allowed(path.join(workspace, "..", "elsewhere", "b.png")),
      false,
      "a .. traversal",
    );
    // A link inside the workspace into daemon state follows the daemon's rule.
    const link = path.join(workspace, "config-link.json");
    await symlink(files.config, link);
    assert.equal(await allowed(link), false, "a symlink into daemon state");
    // A workspace that contains $PASEO_HOME (a chat in the home folder) still cannot read it.
    assert.equal(await allowed(files.config, [base]), false, "daemon state inside a workspace");
    assert.equal(await allowed(files.outside, [base]), true, "the rest of that workspace");
  } finally {
    await rm(base, { recursive: true, force: true });
  }
});
