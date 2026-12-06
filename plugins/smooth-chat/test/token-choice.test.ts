import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendedCommand,
  chooseToken,
  takeTokenChoice,
  tokenChoiceSelectionFits,
  withTokenChoice,
  type TokenChoice,
} from "../client/composer-tokens";

type Selection = { start: number; end: number };

// Paseo 0.18.1: the hook's setUserInput calls MessageInput.replaceText(text), which hands the
// input the caret it was given or, when none, the end of the text.
function paseo0181Write(text: string, given?: Selection): Selection {
  return given ?? { start: text.length, end: text.length };
}

// What Smooth Chat's bridge does with Paseo's write: the block, or plain text.
function bridgeWrite(choice: TokenChoice | null, text: string, selection?: Selection) {
  let shown: TokenChoice | null = null;
  withTokenChoice(choice, () => {
    const taken = takeTokenChoice(text);
    if (taken && tokenChoiceSelectionFits(taken, text, selection)) shown = taken;
  });
  return shown as TokenChoice | null;
}

// Options as Paseo 0.18.1's useAgentAutocomplete lists them.
const SKILL = { type: "provider_command", id: "advisor", label: "/advisor", icon: "skill" };
const README = { type: "workspace_entry", kind: "file", entryPath: "README.md" };

test("a skill picked from the / list on Paseo 0.18.1 becomes a block", () => {
  const next = "/advisor ";
  const choice = chooseToken("/advis", 6, next, [SKILL], (name) =>
    name === "advisor" ? "skill" : undefined,
  );
  assert.ok(choice, "the pick is told apart from typed text");
  const shown = bridgeWrite(choice, next, paseo0181Write(next));
  assert.equal(shown?.token.kind, "skill");
  assert.equal(shown?.token.text, "/advisor", "the agent gets the same text");
});

test("a file picked from the @ list on Paseo 0.18.1 becomes a block", () => {
  const next = '"README.md"';
  const choice = chooseToken("@READM", 6, next, [README], () => undefined);
  assert.ok(choice);
  const shown = bridgeWrite(choice, next, paseo0181Write(next));
  assert.equal(shown?.token.kind, "file");
  assert.equal(shown?.token.label, "@README.md");
});

test("Paseo 0.17 writes a pick without a caret, and it still becomes a block", () => {
  const next = "/advisor ";
  const choice = chooseToken("/advis", 6, next, [SKILL], () => "skill");
  assert.ok(bridgeWrite(choice, next));
});

test("a write that puts the caret anywhere but the end stays plain text", () => {
  const next = "/advisor and more";
  const choice = chooseToken("/advis and more", 6, next, [SKILL], () => "skill");
  assert.ok(choice);
  assert.equal(bridgeWrite(choice, next, { start: 3, end: 3 }), null);
});

test("an appended command still needs the caret after it", () => {
  const next = "/simplify ";
  assert.ok(bridgeWrite(appendedCommand("/simplify", "command"), next, paseo0181Write(next)));
  assert.equal(bridgeWrite(appendedCommand("/simplify", "command"), next), null);
});

test("typed text is never a block", () => {
  assert.equal(
    chooseToken("/advis", 6, "/advisx", [SKILL], () => "skill"),
    null,
  );
  assert.equal(bridgeWrite(null, "/advisor ", paseo0181Write("/advisor ")), null);
});
