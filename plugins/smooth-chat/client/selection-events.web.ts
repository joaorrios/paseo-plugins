export function settledSelection(options: { update(): void; hide(): void }) {
  const events = new AbortController();
  let frame = 0;
  let pointer: number | null = null;
  let focused = true;
  const schedule = () => {
    if (!frame)
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (pointer === null && focused) options.update();
      });
  };
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (event.button !== 0 || event.isPrimary === false) return;
      if (
        event.target instanceof Element &&
        event.target.closest(
          ".psc-selection-group,.psc-selection-button,.psc-popup,.psc-comment-marker",
        )
      )
        return;
      pointer = event.pointerId;
      options.hide();
    },
    { capture: true, signal: events.signal },
  );
  document.addEventListener(
    "pointerup",
    (event) => {
      if (pointer !== null && pointer !== event.pointerId) return;
      pointer = null;
      schedule();
    },
    { capture: true, signal: events.signal },
  );
  document.addEventListener(
    "pointercancel",
    () => {
      pointer = null;
      cancelAnimationFrame(frame);
      frame = 0;
      options.hide();
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "blur",
    () => {
      focused = false;
      pointer = null;
      options.hide();
    },
    { signal: events.signal },
  );
  window.addEventListener(
    "focus",
    () => {
      focused = true;
      schedule();
    },
    { signal: events.signal },
  );
  document.addEventListener("selectionchange", schedule, { signal: events.signal });
  document.addEventListener("scroll", schedule, { capture: true, signal: events.signal });
  window.addEventListener("resize", schedule, { signal: events.signal });
  return {
    schedule,
    dispose() {
      events.abort();
      cancelAnimationFrame(frame);
    },
  };
}
