// Runs Paseo's real element selector (taken from the installed app bundle)
// plus the frame bridge on a page with a same-origin iframe, clicks points
// inside the frame and prints what Paseo would receive.
//
// PLAYWRIGHT_MODULE=/path/to/node_modules/playwright \
// CHROMIUM_PATH=/path/to/chrome \
//   node scripts/check-frame-bridge.mjs [url] [x,y ...]
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { buildBridgeScript } from "../client/frame-bridge.ts";

const BUNDLE_DIR = "/Applications/Paseo.app/Contents/Resources/app-dist/_expo/static/js/web";
// Paseo 0.12 to 0.15 build the selector from a template that starts like this.
const SELECTOR_MARK = /var sessionToken = \$\{JSON\.stringify\((\w+)\)\}/;

function readSelectorBuilder() {
  const sources = readdirSync(BUNDLE_DIR)
    .filter((file) => /^index-.*\.js$/.test(file))
    .map((file) => readFileSync(join(BUNDLE_DIR, file), "utf8"));
  const source = sources.find((text) => SELECTOR_MARK.test(text));
  const match = source && SELECTOR_MARK.exec(source);
  if (!match) throw new Error("selector script not found in the Paseo bundle");
  const start = source.lastIndexOf("`", match.index);
  const end = source.indexOf("`}", start);
  return new Function(match[1], `return ${source.slice(start, end + 1)}`);
}

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE ?? "playwright");
const url = process.argv[2] ?? "https://hive-nav25-navbars.vercel.app/lab/navbars";
const points = (
  process.argv.length > 3 ? process.argv.slice(3) : ["640,172", "597,479", "503,299", "520,832"]
).map((pair) => pair.split(",").map(Number));
const buildSelector = readSelectorBuilder();

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    const page = await context.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    let sequence = 0;
    for (const [x, y] of points) {
      const token = `check:${sequence++}`;
      const selector = buildSelector(token);
      await page.evaluate((code) => (0, eval)(code), selector);
      const bridged = await page.evaluate((code) => (0, eval)(code), buildBridgeScript(selector));
      if (sequence === 1)
        console.log(
          "see-through layers",
          await page.evaluate(() =>
            JSON.stringify(
              [document, ...[...document.querySelectorAll("iframe")].map((f) => f.contentDocument)]
                .filter(Boolean)
                .flatMap((doc) =>
                  [...doc.querySelectorAll(".__paseo-frame-pe-none")].map((el) => {
                    const r = el.getBoundingClientRect();
                    const w = doc.defaultView;
                    return `${doc === document ? "top" : "frame"} ${el.tagName}#${el.id}.${[...el.classList].join(".")} ${Math.round(r.width)}x${Math.round(r.height)} of ${w.innerWidth}x${w.innerHeight}`;
                  }),
                ),
            ),
          ),
        );
      await page.mouse.move(x, y);
      await page.mouse.click(x, y);
      await page.waitForTimeout(200);
      const result = await page.evaluate(() => {
        const value = window.__paseoSelectorResult;
        window.__paseoSelectorResult = null;
        return value;
      });
      console.log(
        `${x},${y}`,
        `bridged=${bridged.bridged}`,
        result
          ? `${result.tag} ${JSON.stringify(result.text.slice(0, 40))} ${JSON.stringify(result.boundingRect)} ${result.url}`
          : "no result",
      );
    }
    const leftovers = await page.evaluate(() => ({
      selectors: [
        window,
        ...[...document.querySelectorAll("iframe")].map((f) => f.contentWindow),
      ].filter((w) => w.__paseoSelector).length,
      marks: document.querySelectorAll(".__paseo-frame-bridged").length,
    }));
    console.log("leftovers", JSON.stringify(leftovers));
  } finally {
    await context.close();
  }
} finally {
  await browser.close();
}
