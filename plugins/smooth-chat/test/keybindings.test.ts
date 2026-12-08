import assert from "node:assert/strict";
import test from "node:test";

// keyboard.web.ts reads these browser globals only when a key arrives.
class FakeElement {}
Object.assign(globalThis, {
  HTMLElement: FakeElement,
  document: { activeElement: null },
});
Object.defineProperty(globalThis, "navigator", {
  value: { platform: "MacIntel", userAgent: "" },
  configurable: true,
});

const { reserveKeybindings } = await import("../client/keyboard.web");

const key = (init: Partial<KeyboardEvent>) => ({
  key: "",
  code: "",
  shiftKey: false,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  ...init,
});

function registry() {
  const calls: unknown[] = [];
  const handled = { handled: true, preventDefault: true };
  const value = {
    step: 0,
    dispatchKeyDown(event: unknown, _context: unknown): unknown {
      calls.push(event);
      return handled;
    },
    getChordState() {
      return { step: value.step };
    },
  };
  return { value, calls, handled };
}

test("Paseo 0.20.0 registry: Cmd+L passes through only while a selection is shown", () => {
  const { value, calls, handled } = registry();
  let selection = true;
  const restore = reserveKeybindings(value, () => selection);
  const cmdL = key({ key: "l", code: "KeyL", metaKey: true });
  assert.equal((value.dispatchKeyDown(cmdL, {}) as { handled: boolean }).handled, false);
  assert.equal(calls.length, 0, "the registry never saw the key");
  selection = false;
  assert.equal(value.dispatchKeyDown(cmdL, {}), handled);
  assert.equal(calls.length, 1);
  selection = true;
  value.step = 1;
  assert.equal(value.dispatchKeyDown(cmdL, {}), handled, "a pending chord keeps the key");
  restore();
  value.step = 0;
  assert.equal(value.dispatchKeyDown(cmdL, {}), handled, "restored");
});

test("Paseo 0.20.0 registry: other keys and Shift+Tab outside an editor go to Paseo", () => {
  const { value, calls, handled } = registry();
  reserveKeybindings(value, () => true);
  assert.equal(value.dispatchKeyDown(key({ key: "Tab", shiftKey: true }), {}), handled);
  assert.equal(value.dispatchKeyDown(key({ key: "k", code: "KeyK", metaKey: true }), {}), handled);
  assert.equal(calls.length, 2);
});
