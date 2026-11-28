import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  NO_CONTEXT,
  buildTranscript,
  clip,
  findPassage,
  earlierMentions,
  followUpPrompt,
  looksComplete,
  needleFor,
  numberCitations,
  parseAnswer,
  partialLines,
  transcriptMessages,
  transcriptSince,
  type Explanation,
} from "../shared/context";
import {
  configure,
  createContextJobs,
  listExplanations,
  readModel,
  removeExplanation,
  saveExplanation,
} from "../server/context";

const entry = (seqStart: number, type: string, text: string) => ({
  seqStart,
  item: { type, text },
});

const timeline = [
  entry(1, "user_message", "Update the five plugins on Personal."),
  entry(2, "assistant_message", "Updating **Sidebar Plus** first."),
  entry(3, "assistant_message", "All five are on revision 05567af."),
  entry(4, "tool_call", ""),
  entry(5, "user_message", "Now look at the side chat stall."),
  entry(6, "assistant_message", "Should I restart the isolated daemon on port 6932?"),
  entry(7, "user_message", "Not yet."),
];

test("one turn's assistant messages read as one; tool calls are skipped", () => {
  const messages = transcriptMessages(timeline);
  assert.deepEqual(
    messages.map((message) => [message.id, message.role]),
    [
      ["m1", "user"],
      ["m2", "assistant"],
      ["m5", "user"],
      ["m6", "assistant"],
      ["m7", "user"],
    ],
  );
  assert.match(messages[1]!.text, /Sidebar Plus\*\* first\.\n\nAll five/);
});

test("a prompt without a sender is the user's; a worker's report is background", () => {
  const messages = transcriptMessages([
    {
      seqStart: 9,
      item: {
        type: "tool_call",
        name: "agent_message",
        agentMessage: { text: "Please review the plugin" },
      },
    },
    {
      seqStart: 10,
      item: {
        type: "tool_call",
        name: "agent_message",
        agentMessage: { text: "Done: 19 findings", sender: { id: "w1", title: "Review" } },
      },
    },
  ]);
  assert.deepEqual(messages, [
    { id: "m9", role: "user", text: "Please review the plugin" },
    { id: "m10", role: "report", text: "Done: 19 findings", from: "Review" },
  ]);
  const built = buildTranscript(messages, "review the plugin");
  assert.ok(built);
  assert.deepEqual(built.ids, ["m9"]);
  assert.match(built.text, /\(Report to the Agent from worker "Review"; background, not citable\)/);
  assert.doesNotMatch(built.text, /\[m10\]/);
});

test("the passage is found through Markdown marks, newest message first", () => {
  const messages = transcriptMessages(timeline);
  assert.equal(findPassage(messages, "Updating Sidebar Plus first"), 1);
  assert.equal(findPassage(messages, "restart the isolated daemon"), 3);
  assert.equal(findPassage(messages, "nothing like this"), -1);
});

const limits = (total: number, after = 1) => ({
  total,
  message: 500,
  report: 200,
  around: 300,
  after,
  earlier: 0,
  earlierMessage: 300,
  grid: 100,
});

test("older messages that use the passage's rare words come before the recent window", () => {
  const filler = Array.from({ length: 40 }, (_, index) =>
    entry(
      index * 10 + 21,
      index % 2 ? "assistant_message" : "user_message",
      `routine update ${index} `.repeat(20),
    ),
  );
  const messages = transcriptMessages([
    entry(1, "user_message", "Let us call the new brand Smooth, for every plugin."),
    entry(11, "assistant_message", "Noted: Smooth replaces the Plus family."),
    ...filler,
    entry(500, "user_message", "Can I close the Plus family initiative? Smooth replaced it."),
  ]);
  const built = buildTranscript(messages, "Smooth replaced it", { ...limits(1500), earlier: 10 });
  assert.ok(built);
  assert.match(built.text, /^Earlier messages that use words of the passage/);
  assert.ok(built.ids.includes("m1") && built.ids.includes("m11"));
  assert.ok(built.text.indexOf("[m11]") < built.text.indexOf("[m500]"));
  assert.doesNotMatch(built.text, /routine update 0 /);
  assert.deepEqual(built.earlier, ["m1", "m11"]);
  // A kept runner's follow-up: messages it read are not sent again; the rest come as background.
  const before = messages.findIndex((message) => message.id === built.first);
  assert.equal(
    earlierMentions(messages, before, "Smooth replaced it", new Set(built.earlier)),
    null,
  );
  const again = earlierMentions(messages, before, "Smooth replaced it", new Set(["m1"]));
  assert.deepEqual(again?.sent, ["m11"]);
  const prompt = followUpPrompt(null, built, "Smooth replaced it", again);
  assert.match(prompt, /^Background: older messages/);
  assert.match(prompt, /The passage is in the chat you already have/);
});

test("the transcript runs to the chat's end and names the passage's message", () => {
  const messages = transcriptMessages(timeline);
  const built = buildTranscript(messages, "Updating Sidebar Plus", limits(10_000));
  assert.ok(built);
  assert.deepEqual(built.ids, ["m1", "m2", "m5", "m6", "m7"]);
  assert.equal(built.target, "m2");
  assert.equal(built.targetRole, "assistant");
  assert.equal(built.around, null);
  assert.match(built.text, /\[m2\] Agent\nUpdating/);
  assert.equal(buildTranscript(messages, "not in the chat"), null);
});

test("a passage older than the window gets a window that ends a few messages after it", () => {
  const long = Array.from({ length: 40 }, (_, index) =>
    entry(
      index * 10 + 1,
      index % 2 ? "assistant_message" : "user_message",
      `message ${index} `.repeat(20),
    ),
  );
  const messages = transcriptMessages(long);
  const built = buildTranscript(messages, "message 3 message 3", limits(1500, 2));
  assert.ok(built);
  assert.equal(built.target, "m31");
  assert.equal(built.last, "m51");
});

test("the newest window starts on the grid, so it stays put while the chat grows", () => {
  const long = Array.from({ length: 60 }, (_, index) =>
    entry(
      index * 10 + 1,
      index % 2 ? "assistant_message" : "user_message",
      `message ${index} `.repeat(20),
    ),
  );
  const messages = transcriptMessages(long);
  const built = buildTranscript(messages, "message 59", limits(4000));
  assert.ok(built);
  assert.equal(Number(built.first.slice(1)) % 100, 1);
  const grown = transcriptMessages([...long, entry(601, "user_message", "one more")]);
  assert.equal(buildTranscript(grown, "one more", limits(4000))!.first, built.first);
});

test("the oldest messages go first when the transcript is over its size", () => {
  const long = Array.from({ length: 20 }, (_, index) =>
    entry(
      index * 2 + 1,
      index % 2 ? "assistant_message" : "user_message",
      `message ${index} `.repeat(30),
    ),
  );
  const messages = transcriptMessages(long);
  const built = buildTranscript(messages, "message 19", { ...limits(1500, 0), message: 300 });
  assert.ok(built);
  assert.equal(built.ids.at(-1), "m39");
  assert.ok(built.ids.length < 20);
  assert.ok(built.text.length <= 1500 + 400);
});

test("a kept runner gets only the new messages, then the question", () => {
  const messages = transcriptMessages(timeline);
  const since = transcriptSince(messages, "m5");
  assert.deepEqual(since?.ids, ["m6", "m7"]);
  assert.equal(transcriptSince(messages, "m7"), null);
  const built = buildTranscript(messages, "restart the isolated daemon")!;
  const prompt = followUpPrompt(since, built, "restart the isolated daemon");
  assert.match(prompt, /^New messages in the chat since your last answer/);
  assert.match(prompt, /Selected passage, from \[m6\], an Agent message/);
  assert.doesNotMatch(followUpPrompt(null, built, "x"), /New messages/);
});

test("an answer being written shows without citations; it is complete once a line closes with them", () => {
  assert.deepEqual(partialLines("The 19 findings come from the review [m12, m1"), [
    "The 19 findings come from the review",
  ]);
  assert.deepEqual(partialLines("- First line [m1].\nSecond"), ["First line.", "Second"]);
  assert.deepEqual(partialLines("NO_CON"), []);
  assert.deepEqual(partialLines('"'), []);
  assert.deepEqual(partialLines("the last line each worker writes, `DEL"), [
    "the last line each worker writes, DEL",
  ]);
  assert.deepEqual(partialLines("**Board** and `state.md` and **bo"), [
    "**Board** and `state.md` and bo",
  ]);
  assert.equal(looksComplete("A line [m1, m2]"), true);
  assert.equal(looksComplete("A line [m1]."), true);
  assert.equal(looksComplete("A line [m1"), false);
  assert.equal(looksComplete(NO_CONTEXT), true);
});

test("clip keeps the start and the end", () => {
  const text = `${"a".repeat(100)}${"b".repeat(100)}`;
  const clipped = clip(text, 50);
  assert.ok(clipped.startsWith("a".repeat(30)));
  assert.ok(clipped.endsWith("b".repeat(20)));
  assert.match(clipped, /150 characters left out/);
});

test("only citations of given messages survive; a line left without one is dropped", () => {
  const parsed = parseAnswer(
    [
      "This is about Sidebar Plus on Personal [m1, m2].",
      "- The agent invented this [m99].",
      "You have not answered the restart question yet [m6; m7]",
      "A line with no source at all.",
    ].join("\n"),
    ["m1", "m2", "m5", "m6", "m7"],
  );
  assert.equal(parsed.found, true);
  assert.deepEqual(parsed.lines, [
    { text: "This is about Sidebar Plus on Personal.", ids: ["m1", "m2"] },
    {
      text: "You have not answered the restart question yet",
      ids: ["m6", "m7"],
    },
  ]);
});

test("NO_CONTEXT, an empty answer or only invented sources mean not found", () => {
  assert.equal(parseAnswer(NO_CONTEXT, ["m1"]).found, false);
  assert.equal(parseAnswer("", ["m1"]).found, false);
  assert.equal(parseAnswer("Something [m42].", ["m1"]).found, false);
});

test("citations are numbered by first use, with a needle and how many later messages repeat it", () => {
  const messages = [
    {
      id: "m1",
      role: "user" as const,
      text: "Please check **the release** of Chat Plus today",
    },
    {
      id: "m2",
      role: "assistant" as const,
      text: "Checked the release of Chat Plus today, all good.",
    },
    {
      id: "m3",
      role: "user" as const,
      text: "You said: Checked the release of Chat Plus today",
    },
  ];
  const numbered = numberCitations(
    [
      { text: "a", ids: ["m2"] },
      { text: "b", ids: ["m1", "m2"] },
    ],
    messages,
  );
  assert.deepEqual(numbered.lines, [
    { text: "a", cites: [1] },
    { text: "b", cites: [2, 1] },
  ]);
  assert.equal(numbered.citations[0]!.id, "m2");
  assert.equal(numbered.citations[0]!.needle, "Checked the release of Chat Plus today, all good.");
  assert.equal(numbered.citations[0]!.fromEnd, 0);
  assert.equal(numbered.citations[1]!.role, "user");
});

test("a needle is plain text from one run between Markdown marks", () => {
  assert.equal(
    needleFor("**Short.** The first long plain sentence of the reply."),
    "The first long plain sentence of the reply.",
  );
  assert.equal(needleFor("See [the docs](https://x.y) for more."), "for more.");
  assert.equal(
    needleFor(
      "![shot](file:///var/folders/T/paseo/shot.png)\n\nThe prototype is ready at file:///tmp/x for you to open.",
    ),
    "The prototype is ready at",
  );
  const long = needleFor(`${"word ".repeat(30)}`);
  assert.ok(long.length <= 60 && !long.endsWith(" "));
});

const explanation = (id: string, agentId = "agent-1"): Explanation => ({
  id,
  agentId,
  quote: "q",
  anchors: [],
  found: true,
  lines: [{ text: "line", cites: [1] }],
  citations: [{ id: "m1", role: "user", needle: "n", fromEnd: 0 }],
  model: "claude/claude-haiku-5-5",
  createdAt: "2026-11-27T00:00:00.000Z",
  elapsedMs: 5000,
});

test("answers are kept per chat, written one at a time, and removed by id", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "context-"));
  try {
    await Promise.all([
      saveExplanation(explanation("a"), dir),
      saveExplanation(explanation("b"), dir),
      saveExplanation(explanation("c", "agent-2"), dir),
    ]);
    assert.deepEqual(
      (await listExplanations("agent-1", dir)).map((item) => item.id),
      ["a", "b"],
    );
    assert.deepEqual(await removeExplanation("agent-1", "a", dir), {
      ok: true,
    });
    assert.deepEqual(await removeExplanation("agent-1", "zzz", dir), {
      ok: false,
    });
    assert.deepEqual(
      (await listExplanations("agent-1", dir)).map((item) => item.id),
      ["b"],
    );
    await assert.rejects(saveExplanation(explanation("x", "../escape"), dir));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("the model setting defaults to Haiku 5.5 and keeps a choice", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "context-"));
  try {
    assert.equal(await readModel(dir), "claude/claude-haiku-5-5");
    assert.deepEqual(await configure("chat", dir), { model: "chat" });
    assert.deepEqual(await configure(undefined, dir), { model: "chat" });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a job answers running, then done; the same passage joins the running job", async () => {
  let finish: (value: Explanation) => void = () => {};
  const jobs = createContextJobs(
    () =>
      new Promise<Explanation>((resolve) => {
        finish = resolve;
      }),
  );
  const request = { agentId: "agent-1", quote: "q", anchors: [], locale: "en" };
  const first = jobs.start(null as never, request);
  const second = jobs.start(null as never, request);
  assert.equal(first.jobId, second.jobId);
  assert.equal(jobs.status(first.jobId).state, "running");
  finish(explanation("a"));
  await new Promise((resolve) => setTimeout(resolve, 0));
  const done = jobs.status(first.jobId);
  assert.equal(done.state, "done");
  assert.equal(jobs.status("missing").state, "failed");
});
