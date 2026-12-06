import assert from "node:assert/strict";
import { test } from "node:test";
import { chipSubtitle } from "../client/chips.web";
import { appThemeColors } from "../client/native/mention-patches";
import { bubbleFill, CHIP, chipIconSvg, mixHex } from "../shared/chips";

test("the chip's type line names the comment and quotes the passage on one line", () => {
  assert.equal(chipSubtitle("Comment 1", "two\n  lines "), "Comment 1 · “two lines”");
});

test("without a quote the type line is the label alone", () => {
  assert.equal(chipSubtitle("Question 2", "  \n"), "Question 2");
});

test("the phone's chip icons are SVG Paseo accepts, at the pills' stroke", () => {
  for (const kind of ["comment", "question"] as const) {
    const svg = chipIconSvg(kind);
    // Paseo's own checks (findSvgIconProblem, 0.17.4): an <svg> document, no scripts, styles,
    // event handlers or external links.
    assert.match(svg, /^<svg\s/);
    assert.doesNotMatch(svg, /<script|<style|<foreignObject|\son[a-z]+=|href=/i);
    assert.match(svg, new RegExp(`stroke-width="${CHIP.iconStroke}"`));
    assert.match(svg, /stroke="currentColor"/);
  }
});

test("the app theme gives the phone chip borderAccent, and nothing when the module changed", () => {
  const theme = { colors: { foreground: "#000", border: "#e4e4e7", borderAccent: "#ececf1" } };
  const good = appThemeColors(null, () => ({ UnistylesRuntime: { getTheme: () => theme } }));
  assert.equal(good()?.borderAccent, "#ececf1");
  assert.equal(appThemeColors(null, () => undefined)(), null);
  const throws = appThemeColors(null, () => ({
    UnistylesRuntime: {
      getTheme: () => {
        throw new Error("changed");
      },
    },
  }));
  assert.equal(throws(), null);
});

test("the phone's sent bubble takes Paseo's surface3, not the faint surface2", () => {
  const light = { surface2: "#f4f4f5", foreground: "#18181b" };
  assert.equal(bubbleFill(light, { surface3: "#e4e4e7" }), "#e4e4e7");
  // Without the app's theme, surface2 a step toward the text comes close to surface3.
  assert.equal(bubbleFill(light, null), "#e2e2e4");
  assert.equal(bubbleFill({ surface2: "#272A29", foreground: "#fafafa" }, undefined), "#383b3a");
  assert.equal(mixHex("rgb(1, 2, 3)", "#000000", 0.5), "rgb(1, 2, 3)");
});
