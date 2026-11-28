import assert from "node:assert/strict";
import { test } from "node:test";

// The bar's CSS, read as text: importing the module would need a DOM.
const source = await import("node:fs").then((fs) =>
  fs.readFileSync(new URL("../client/popover.web.ts", import.meta.url), "utf8"),
);

const rule = (selector: string) =>
  new RegExp(`\\${selector} \\{ background:([^;]+);`).exec(source)?.[1] ?? null;

/** sRGB channel of `share` of `ink` over `paper`, as color-mix with transparent paints it. */
const over = (paper: number, ink: number, share: number) => paper + (ink - paper) * share;

test("the selection bar's hover and pressed fills come from the text color, not surfaces", () => {
  const hover = rule(".psc-selection-button:hover");
  const pressed = rule(".psc-selection-button:active");
  assert.match(hover ?? "", /var\(--colors-foreground[^)]*\)+ 10%,transparent\)/);
  assert.match(pressed ?? "", /var\(--colors-foreground[^)]*\)+ 16%,transparent\)/);
  assert.doesNotMatch(`${hover} ${pressed}`, /surface/);
});

test("the hover differs from the bar by about the same step in every theme", () => {
  // [bar (surface0), text (foreground)], red channel: Claude Code Light, default light, dark.
  for (const [bar, text] of [
    [0xfc, 0x0b],
    [0xff, 0x1a],
    [0x18, 0xfa],
  ]) {
    const step = Math.abs(over(bar!, text!, 0.1) - bar!);
    assert.ok(step >= 20, `step ${step} on ${bar}`);
  }
});
