// Smooth Chat was Chat Plus, ID `session-comments`, until 2.0.0. A host not yet updated still
// serves Chat Plus, and Paseo loads both into one window, since they now have different IDs.
// Both wrap the composer's render; the one loaded last takes every composer in the window. When
// that is Chat Plus, it skips the composers of hosts it does not serve, and Smooth Chat has none
// left: no selection bar, comments or Markdown editor in any chat. So Smooth Chat keeps the
// composer once it holds it, and refuses Chat Plus's later wrap.

type Render = (...args: never[]) => unknown;

/** True once a Chat Plus client has started in this window (it sets these globals first). */
export function legacyAddonLoaded(scope: object = globalThis): boolean {
  const globals = scope as Record<string, unknown>;
  return (
    globals.sessionCommentsFeatures !== undefined || globals.sessionCommentsRuntime !== undefined
  );
}

/** A wrapper that takes the composer's input, as Chat Plus's and Smooth Chat's own do. */
function wrapsComposer(render: unknown): boolean {
  return (
    typeof render === "function" &&
    Function.prototype.toString.call(render).includes("composerInput")
  );
}

/**
 * Keeps `target.render` on `shell` against a Chat Plus wrap that comes later. Any other
 * assignment goes through as before. Returns the restore, which leaves a plain property with the
 * current value.
 */
export function holdComposerRender<R extends Render>(
  target: { render: R },
  shell: R,
  scope: object = globalThis,
): () => void {
  let current: R = shell;
  let warned = false;
  Object.defineProperty(target, "render", {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (next: R) => {
      if (next !== current && legacyAddonLoaded(scope) && wrapsComposer(next)) {
        if (!warned)
          console.warn(
            "[smooth-chat] Chat Plus (session-comments) from another host tried to take the composer; Smooth Chat keeps it. Update that host to Smooth Chat.",
          );
        warned = true;
        return;
      }
      current = next;
    },
  });
  return () => {
    const value = current;
    delete (target as { render?: R }).render;
    target.render = value;
  };
}
