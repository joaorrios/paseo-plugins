type SelectorRunner = (window: Window, document: Document, location: Location) => unknown;

interface PaseoSelector {
  sessionToken: string;
  destroy: () => void;
}

interface PaseoSelectorResult {
  __paseoSessionToken?: string;
  boundingRect?: { x: number; y: number; width: number; height: number };
}

type PaseoWindow = Window & {
  __paseoSelector?: PaseoSelector | null;
  __paseoSelectorResult?: PaseoSelectorResult | null;
};

interface Offset {
  x: number;
  y: number;
  scale: number;
}

// Runs inside the browser pane page, in the top frame, right after Paseo
// installs its element selector there. `runSelector` is Paseo's own selector
// script with `window`, `document` and `location` lifted into parameters, so
// the same code installs in each same-origin iframe without eval (and without
// tripping the page's CSP). A pick inside a frame is copied back to the top
// window, where Paseo polls for it.
//
// Serialized with toString() and sent through executeJavaScript: keep it
// self-contained, with no imports and no syntax that needs runtime helpers.
export function frameBridge(runSelector: SelectorRunner): { bridged: number } {
  const top = window as PaseoWindow;
  const topSelector = top.__paseoSelector;
  if (!topSelector) return { bridged: 0 };
  const token = topSelector.sessionToken;
  const children: { frame: HTMLIFrameElement; win: PaseoWindow; offset: Offset }[] = [];
  const added: { doc: Document; style: HTMLStyleElement }[] = [];

  function sameOriginWindow(frame: HTMLIFrameElement): PaseoWindow | null {
    try {
      const doc = frame.contentDocument;
      return doc && doc.documentElement && doc.head ? (frame.contentWindow as PaseoWindow) : null;
    } catch {
      return null;
    }
  }

  function addStyle(doc: Document, css: string): void {
    const style = doc.createElement("style");
    style.textContent = css;
    doc.head.appendChild(style);
    added.push({ doc, style });
  }

  // Paseo's selector forces `pointer-events: auto` on every element, so small
  // `none` elements (icons, decorations) become pointable. It also revives
  // click-through layers that cover the window (a navbar layer over a phone
  // screen, a Userpilot overlay), which then swallow every pick. Only those
  // layers keep `none`: positioned, and covering at least 90% of their own
  // window's viewport in both directions.
  function keepCoveringLayersSeeThrough(win: PaseoWindow): void {
    const doc = win.document;
    if (!doc.body) return;
    // In the top frame Paseo's selector is already on; measure without it.
    const modes = doc.querySelectorAll(".__paseo-select-mode");
    for (let i = 0; i < modes.length; i++) modes[i].classList.remove("__paseo-select-mode");
    try {
      const width = win.innerWidth;
      const height = win.innerHeight;
      const all = doc.body.getElementsByTagName("*");
      for (let i = 0; i < all.length; i++) {
        const style = win.getComputedStyle(all[i]);
        if (style.pointerEvents !== "none") continue;
        if (style.position !== "fixed" && style.position !== "absolute") continue;
        const rect = all[i].getBoundingClientRect();
        if (rect.width >= width * 0.9 && rect.height >= height * 0.9)
          all[i].classList.add("__paseo-frame-pe-none");
      }
    } finally {
      for (let i = 0; i < modes.length; i++) modes[i].classList.add("__paseo-select-mode");
    }
    addStyle(
      doc,
      ".__paseo-select-mode .__paseo-frame-pe-none { pointer-events: none !important; }",
    );
  }

  function install(doc: Document, offset: Offset): void {
    const frames = doc.querySelectorAll("iframe");
    if (!frames.length) return;
    // Paseo turns iframes off during a pick; turn back on the ones we bridge.
    addStyle(
      doc,
      ".__paseo-select-mode iframe.__paseo-frame-bridged { pointer-events: auto !important; }",
    );
    for (let i = 0; i < frames.length; i++) {
      const frame = frames[i];
      const win = sameOriginWindow(frame);
      if (!win) continue;
      const rect = frame.getBoundingClientRect();
      const scale = frame.offsetWidth ? rect.width / frame.offsetWidth : 1;
      const childOffset = {
        x: offset.x + offset.scale * (rect.left + frame.clientLeft * scale),
        y: offset.y + offset.scale * (rect.top + frame.clientTop * scale),
        scale: offset.scale * scale,
      };
      keepCoveringLayersSeeThrough(win);
      const installed = runSelector(win, win.document, win.location) as { installed?: boolean };
      if (!installed || installed.installed !== true) continue;
      frame.classList.add("__paseo-frame-bridged");
      children.push({ frame, win, offset: childOffset });
      install(win.document, childOffset);
    }
  }

  function cleanup(): void {
    clearInterval(timer);
    children.forEach((child) => {
      child.frame.classList.remove("__paseo-frame-bridged");
      try {
        const selector = child.win.__paseoSelector;
        if (selector && selector.sessionToken === token) selector.destroy();
        child.win.__paseoSelectorResult = null;
      } catch {
        // The frame navigated away; nothing left to clean in it.
      }
    });
    added.forEach((entry) => {
      try {
        const marked = entry.doc.querySelectorAll(".__paseo-frame-pe-none");
        for (let i = 0; i < marked.length; i++) marked[i].classList.remove("__paseo-frame-pe-none");
        if (entry.style.parentNode) entry.style.parentNode.removeChild(entry.style);
      } catch {
        // Same as above.
      }
    });
    children.length = 0;
    added.length = 0;
  }

  function poll(): void {
    // Escape or a pick in the top frame removes the selector without calling
    // the public destroy, so watch for it here.
    if (top.__paseoSelector !== topSelector) {
      cleanup();
      return;
    }
    for (let i = 0; i < children.length; i++) {
      const child = children[i];
      let result: PaseoSelectorResult | null | undefined;
      try {
        result = child.win.__paseoSelectorResult;
      } catch {
        continue;
      }
      if (!result || result.__paseoSessionToken !== token) continue;
      // Paseo crops its screenshot with this rect, so move it to top-frame pixels.
      if (result.boundingRect) {
        const r = result.boundingRect;
        const o = child.offset;
        result.boundingRect = {
          x: Math.round(o.x + r.x * o.scale),
          y: Math.round(o.y + r.y * o.scale),
          width: Math.round(r.width * o.scale),
          height: Math.round(r.height * o.scale),
        };
      }
      topDestroy();
      top.__paseoSelectorResult = result;
      return;
    }
  }

  const originalDestroy = topSelector.destroy;
  function topDestroy(): void {
    cleanup();
    originalDestroy();
  }
  topSelector.destroy = topDestroy;

  const timer = setInterval(poll, 50);
  keepCoveringLayersSeeThrough(top);
  install(document, { x: 0, y: 0, scale: 1 });
  return { bridged: children.length };
}

// Paseo's selector script is an expression; this wraps it so the bridge can
// run it against any same-origin frame.
export function buildBridgeScript(selectorScript: string): string {
  return `(${frameBridge.toString()})(function (window, document, location) { return ${selectorScript.trim()}; })`;
}
