import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { classifyMention, findTextMentions, parseGitHubUrl } from "../shared/mentions";
import { mentionPreview, textHead } from "../server/mentions";
import { tokenize } from "../client/mention-highlight";
import { githubHasDetails, githubHeader } from "../client/mention-format";
import { translate } from "../shared/i18n";
import { samplePngPath } from "./sample-image";

test("classifies file links as Paseo writes them", () => {
  assert.deepEqual(classifyMention("client/state.ts"), { type: "file", path: "client/state.ts" });
  assert.deepEqual(classifyMention("client/state.ts:12-20"), {
    type: "file",
    path: "client/state.ts",
    lineStart: 12,
    lineEnd: 20,
  });
  assert.deepEqual(classifyMention("src/a.tsx#L5"), {
    type: "file",
    path: "src/a.tsx",
    lineStart: 5,
  });
  assert.deepEqual(classifyMention("file:///Users/me/repo/shot%201.png"), {
    type: "file",
    path: "/Users/me/repo/shot 1.png",
  });
  assert.deepEqual(classifyMention("`docs/a.png`"), { type: "file", path: "docs/a.png" });
  assert.equal(classifyMention("Node.js"), null);
  assert.equal(classifyMention("src/"), null);
  assert.equal(classifyMention("README"), null);
  assert.equal(classifyMention("mailto:a@b.c"), null);
  assert.equal(classifyMention("https://example.com/a.png"), null);
});

test("parses GitHub links", () => {
  const base = { type: "github", owner: "acme", repo: "api" };
  assert.deepEqual(parseGitHubUrl("https://github.com/acme/api/pull/42/files"), {
    ...base,
    url: "https://github.com/acme/api/pull/42/files",
    kind: "pull",
    number: 42,
  });
  assert.equal(parseGitHubUrl("https://github.com/acme/api/issues/7")?.kind, "issue");
  assert.deepEqual(parseGitHubUrl("https://github.com/acme/api/blob/main/src/a%20b.ts#L10-L12"), {
    ...base,
    url: "https://github.com/acme/api/blob/main/src/a%20b.ts#L10-L12",
    kind: "blob",
    ref: "main",
    path: "src/a b.ts",
    lineStart: 10,
    lineEnd: 12,
  });
  const commit = parseGitHubUrl("https://github.com/acme/api/pull/3/commits/abc1234");
  assert.equal(commit?.kind === "commit" && commit.sha, "abc1234");
  assert.equal(parseGitHubUrl("https://github.com/acme/api.git")?.kind, "repo");
  assert.deepEqual(parseGitHubUrl("https://github.com/acme/api/tree/dev/src/deep"), {
    ...base,
    url: "https://github.com/acme/api/tree/dev/src/deep",
    kind: "tree",
    ref: "dev",
    path: "src/deep",
  });
  const top = parseGitHubUrl("https://github.com/acme/api/tree/main");
  assert.equal(top?.kind === "tree" && top.path, "");
  assert.equal(parseGitHubUrl("https://github.com/acme/api/actions/runs/1")?.kind, "other");
  assert.equal(parseGitHubUrl("https://gitlab.com/acme/api"), null);
});

test("finds file names in plain text, not inside URLs", () => {
  const text =
    "Saved docs/qa/shot.png and logo.svg; see https://x.dev/a/b.png, Node.js, v1.2.3 and src/app.tsx:40.";
  assert.deepEqual(
    findTextMentions(text).map((found) => found.text),
    ["docs/qa/shot.png", "logo.svg", "src/app.tsx:40"],
  );
  assert.deepEqual(findTextMentions("no dots here"), []);
});

test("highlights without losing text", () => {
  const code = 'import x from "y"; // note\nconst n = 42;';
  const tokens = tokenize(code, "ts");
  assert.equal(tokens.map((token) => token.text).join(""), code);
  assert.deepEqual(
    tokens.filter((token) => token.kind).map((token) => [token.kind, token.text]),
    [
      ["keyword", "import"],
      ["keyword", "from"],
      ["string", '"y"'],
      ["comment", "// note"],
      ["keyword", "const"],
      ["number", "42"],
    ],
  );
  assert.equal(tokenize("plain", "plain")[0]?.text, "plain");
});

test("takes the lines around the mentioned one", () => {
  const text = Array.from({ length: 40 }, (_, index) => `line ${index + 1}`).join("\n") + "\n";
  const top = textHead(text, "a.ts", undefined, true);
  assert.equal(top.firstLine, 1);
  assert.equal(top.lines, 40);
  assert.equal(top.head.split("\n").length, 12);
  const around = textHead(text, "a.ts", 30, true);
  assert.equal(around.firstLine, 28);
  assert.ok(around.head.startsWith("line 28"));
  assert.equal(textHead("a\nb", "a.py", undefined, false).lines, null);
});

/** A host whose agent works in `cwd`, in a workspace of that folder. */
function fakePaseo(cwd: string) {
  return {
    agents: { ref: () => ({ cwd, refresh: async () => undefined }) },
    workspaces: {
      list: async () => ({
        entries: [{ workspaceDirectory: cwd, projectRootPath: cwd }],
        pageInfo: { hasMore: false, nextCursor: null },
      }),
    },
  } as never;
}

test("reads files of the workspace and nothing outside it", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "mentions-test-"));
  try {
    const repo = path.join(folder, "repo");
    await mkdir(path.join(repo, "src", "deep"), { recursive: true });
    await writeFile(path.join(repo, "src", "deep", "util.ts"), "export const a = 1;\n");
    await copyFile(samplePngPath(), path.join(repo, "shot.png"));
    await writeFile(path.join(folder, "secret.txt"), "outside\n");
    execFileSync("git", ["init", "-q"], { cwd: repo });
    const paseo = fakePaseo(repo);

    const code = await mentionPreview(paseo, { agentId: "a1", target: "src/deep/util.ts:1" });
    assert.equal(code.kind, "file");
    assert.ok(code.kind === "file" && code.text?.head.includes("export const a"));
    assert.equal(code.kind === "file" && code.text?.lines, 1);

    // A bare name is looked up among the repository's files.
    const bare = await mentionPreview(paseo, { agentId: "a1", target: "util.ts" });
    assert.equal(bare.kind === "file" && bare.path, path.join("src", "deep", "util.ts"));

    const image = await mentionPreview(paseo, { agentId: "a1", target: "shot.png", size: 64 });
    assert.ok(image.kind === "file" && image.image?.uri.startsWith("data:image/"));
    assert.equal(image.kind === "file" && image.text, null);

    for (const target of ["../secret.txt", path.join(folder, "secret.txt"), "missing.ts"])
      assert.deepEqual(await mentionPreview(paseo, { agentId: "a1", target }), { kind: "missing" });

    // The phone names the workspace folder; a host without that workspace says so.
    const byFolder = await mentionPreview(paseo, { workspace: repo, target: "util.ts" });
    assert.equal(byFolder.kind === "file" && byFolder.path, path.join("src", "deep", "util.ts"));
    assert.deepEqual(await mentionPreview(paseo, { workspace: folder, target: "secret.txt" }), {
      kind: "foreign",
    });
    assert.deepEqual(await mentionPreview(paseo, { workspace: "relative", target: "a.ts" }), {
      kind: "foreign",
    });
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});

test("a GitHub card says what its link opens", () => {
  const head = (url: string) => {
    const mention = parseGitHubUrl(url);
    assert.ok(mention);
    return githubHeader(mention);
  };
  const plain = { repo: "acme/api", ref: null, lines: null };
  assert.deepEqual(head("https://github.com/acme/api/blob/main/src/deep/a.ts#L10-L12"), {
    repo: "acme/api",
    type: translate("mentionFile"),
    target: "src/deep/a.ts",
    ref: "main",
    lines: "L10-L12",
  });
  const sha = "0123456789abcdef0123456789abcdef01234567";
  assert.deepEqual(head(`https://github.com/acme/api/blob/${sha}/a.ts#L4`), {
    repo: "acme/api",
    type: translate("mentionFile"),
    target: "a.ts",
    ref: "0123456",
    lines: "L4",
  });
  assert.deepEqual(head(`https://github.com/acme/api/commit/${sha}`), {
    ...plain,
    type: translate("mentionCommit"),
    target: "0123456",
  });
  assert.deepEqual(head("https://github.com/acme/api/pull/42/files"), {
    ...plain,
    type: translate("mentionPull"),
    target: "#42",
  });
  assert.deepEqual(head("https://github.com/acme/api/issues/7"), {
    ...plain,
    type: translate("mentionIssue"),
    target: "#7",
  });
  assert.deepEqual(head("https://github.com/acme/api/tree/dev/src"), {
    ...plain,
    type: translate("mentionFolder"),
    target: "src",
    ref: "dev",
  });
  assert.deepEqual(head("https://github.com/acme/api/tree/dev"), {
    ...plain,
    type: translate("mentionRepo"),
    target: null,
    ref: "dev",
  });
  assert.deepEqual(head("https://github.com/acme/api"), {
    ...plain,
    type: translate("mentionRepo"),
    target: null,
  });

  const kinds = (url: string) => githubHasDetails(parseGitHubUrl(url)!);
  assert.equal(kinds("https://github.com/acme/api/pull/42"), true);
  assert.equal(kinds(`https://github.com/acme/api/commit/${sha}`), true);
  assert.equal(kinds("https://github.com/acme/api/blob/main/a.ts"), false);
  assert.equal(kinds("https://github.com/acme/api/tree/main/src"), false);
});

test("a GitHub file link reads neither the local clone nor the network", async () => {
  const folder = await mkdtemp(path.join(tmpdir(), "mentions-test-"));
  const realFetch = globalThis.fetch;
  let fetched = 0;
  globalThis.fetch = (async () => {
    fetched += 1;
    throw new Error("offline");
  }) as typeof fetch;
  try {
    execFileSync("git", ["init", "-q"], { cwd: folder });
    execFileSync("git", ["remote", "add", "origin", "git@github.com:acme/api.git"], {
      cwd: folder,
    });
    await writeFile(path.join(folder, "a.ts"), "local only\n");
    const paseo = fakePaseo(folder);
    for (const target of [
      "https://github.com/acme/api/blob/main/a.ts#L1",
      "https://github.com/acme/api/tree/main/src",
    ]) {
      const preview = await mentionPreview(paseo, { agentId: "gh", target });
      assert.equal(preview.kind, "github");
      assert.ok(preview.kind === "github" && !("text" in preview) && !("image" in preview));
      assert.equal(preview.kind === "github" && preview.title, null);
    }
    assert.equal(fetched, 0);
  } finally {
    globalThis.fetch = realFetch;
    await rm(folder, { recursive: true, force: true });
  }
});

test("a GitHub link whose owner or repository is a dot segment is not a mention", () => {
  assert.equal(parseGitHubUrl("https://github.com/../user/pull/1"), null);
  assert.equal(parseGitHubUrl("https://github.com/./x"), null);
  assert.equal(parseGitHubUrl("https://github.com/acme/.."), null);
  assert.equal(parseGitHubUrl("https://github.com/acme/.github")?.repo, ".github");
});
