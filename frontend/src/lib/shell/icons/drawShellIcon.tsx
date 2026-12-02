/* eslint-disable lingui/no-unlocalized-strings -- CSS values and data URLs, never shown */
import { createRoot } from "react-dom/client";

import { ShellIconView } from "./ShellIconView";
import { iconKey } from "./shellIcon";

import type { DrawnIcon, ShellIcon } from "./shellIcon";

/** 20 pt at the screen's 3x: the size the app shows a page's icon at, in a menu or a piece. */
const PIXELS = 60;
/**
 * An icon loaded on demand settles once its drawing stops changing; until
 * then it shows ResolvedIcon's stand-in.
 */
const SETTLE_MS = 250;
const LIMIT_MS = 1500;

/**
 * How long a first description or menu waits at most for its icons: what
 * is drawn by then goes with it, the rest in a later one.
 */
export const ICON_WAIT_MS = 400;

const drawn = new Map<string, Promise<DrawnIcon | undefined>>();

/**
 * The page's own icon as the PNG a host app shows: drawn by the same
 * component as the page's own drawing, in black, so the app can tint its
 * shape. Undefined where it cannot be drawn; the description then goes
 * without it.
 */
export function drawShellIcon(icon: ShellIcon): Promise<DrawnIcon | undefined> {
  const key = iconKey(icon);
  let drawing = drawn.get(key);
  if (!drawing) {
    drawing = render(icon).catch(() => undefined);
    drawn.set(key, drawing);
    // A failed drawing is tried again next time.
    void drawing.then((png) => {
      if (!png) drawn.delete(key);
    });
  }
  return drawing;
}

/** Whatever is drawn already, without waiting. */
export function drawnShellIcon(icon: ShellIcon): DrawnIcon | undefined {
  return settledIcons.get(iconKey(icon));
}

/**
 * Draws the icons, waiting `waitMs` at most: a description sent after it
 * has what was drawn by then, and the rest follow in a later one.
 */
export async function drawShellIcons(
  icons: readonly ShellIcon[],
  waitMs: number,
): Promise<void> {
  await Promise.race([
    Promise.all(icons.map(drawShellIcon)),
    new Promise((resolve) => setTimeout(resolve, waitMs)),
  ]);
}

const settledIcons = new Map<string, DrawnIcon>();

async function render(icon: ShellIcon): Promise<DrawnIcon | undefined> {
  const host = document.createElement("div");
  host.setAttribute("aria-hidden", "true");
  Object.assign(host.style, {
    position: "fixed",
    left: "-10000px",
    top: "0",
    width: `${PIXELS}px`,
    height: `${PIXELS}px`,
    color: "#000",
    pointerEvents: "none",
  });
  document.body.append(host);
  const root = createRoot(host);
  try {
    const settling = settled(host);
    root.render(<ShellIconView icon={icon} className="size-full" />);
    await settling;
    const svg = host.querySelector("svg");
    const png = svg ? await rasterize(svg) : undefined;
    if (png) settledIcons.set(iconKey(icon), png);
    return png;
  } finally {
    root.unmount();
    host.remove();
  }
}

function settled(host: HTMLElement): Promise<void> {
  return new Promise((resolve) => {
    let quiet: ReturnType<typeof setTimeout>;
    const done = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(limit);
      resolve();
    };
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, SETTLE_MS);
    });
    observer.observe(host, {
      childList: true,
      subtree: true,
      attributes: true,
    });
    quiet = setTimeout(done, SETTLE_MS);
    const limit = setTimeout(done, LIMIT_MS);
  });
}

async function rasterize(svg: SVGSVGElement): Promise<DrawnIcon | undefined> {
  const copy = svg.cloneNode(true) as SVGSVGElement;
  copy.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  copy.setAttribute("width", String(PIXELS));
  copy.setAttribute("height", String(PIXELS));
  copy.style.color = "#000";
  const image = document.createElement("img");
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    new XMLSerializer().serializeToString(copy),
  )}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = PIXELS;
  canvas.height = PIXELS;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.drawImage(image, 0, 0, PIXELS, PIXELS);
  const png = canvas.toDataURL("image/png").split(",")[1];
  return png ? { png } : undefined;
}
