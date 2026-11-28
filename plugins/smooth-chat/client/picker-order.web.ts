// Paseo 0.15.2's new workspace screen lists the project picker before the host picker, but the
// host decides which projects exist. This puts the host first, with CSS `order` on the row
// Paseo already marks with `data-testid`. React keeps its own tree and state, so the draft and
// the pickers are untouched; a Paseo without these test IDs just keeps its own order.
// Several host connections load this module, so the style is shared and reference counted.

const STYLE_ID = "session-comments-picker-order";
const ROW = '[data-testid="new-workspace-ref-picker-row"]';

export const PICKER_ORDER_CSS = `${ROW} > :has([data-testid="host-picker-trigger"]) { order: -1; }`;

const owners = globalThis as typeof globalThis & { smoothChatPickerOrder?: number };

export function installPickerOrder(): () => void {
  if (typeof document === "undefined") return () => {};
  owners.smoothChatPickerOrder = (owners.smoothChatPickerOrder ?? 0) + 1;
  if (!document.getElementById(STYLE_ID)) {
    const style = document.createElement("style");
    style.id = STYLE_ID;
    style.textContent = PICKER_ORDER_CSS;
    document.head.append(style);
  }
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    owners.smoothChatPickerOrder = Math.max(0, (owners.smoothChatPickerOrder ?? 1) - 1);
    if (owners.smoothChatPickerOrder === 0) document.getElementById(STYLE_ID)?.remove();
  };
}
