import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ATTACHMENT_SEPARATOR,
  holdAttachmentSeparator,
  separateAttachments,
} from "../client/attachment-separator";

const text = (value: string) => ({ type: "text", mimeType: "text/plain", title: "t", text: value });

test("each text attachment starts with the rule, once", () => {
  const issue = { type: "forge_issue", number: 1 };
  const once = separateAttachments([text("Workspace file: a.ts"), issue]);
  assert.equal((once[0] as { text: string }).text, `${ATTACHMENT_SEPARATOR}Workspace file: a.ts`);
  assert.equal(once[1], issue);
  assert.deepEqual(separateAttachments(once), once);
});

test("the wrap is shared by every hold and undone by the last release", () => {
  const original = (attachments: unknown[]) => ({ images: ["img"], attachments });
  const module: Record<string, unknown> = { splitComposerAttachmentsForSubmit: original };
  const first = holdAttachmentSeparator(module);
  const wrapped = module.splitComposerAttachmentsForSubmit;
  const second = holdAttachmentSeparator(module);
  assert.equal(module.splitComposerAttachmentsForSubmit, wrapped);
  const split = (wrapped as typeof original)([text("body")]);
  assert.deepEqual(split.images, ["img"]);
  assert.equal((split.attachments[0] as { text: string }).text, `${ATTACHMENT_SEPARATOR}body`);
  first();
  first();
  assert.equal(module.splitComposerAttachmentsForSubmit, wrapped);
  second();
  assert.equal(module.splitComposerAttachmentsForSubmit, original);
  assert.doesNotThrow(holdAttachmentSeparator({}));
});
