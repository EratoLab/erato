import { hostShellWithCapability } from "@/lib/hostShell";
import { toHex } from "@/lib/shell/colors";
import { onStartHoldsChange, startHolds } from "@/lib/startHolds";
import { expectStartReport, markStartOver } from "@/lib/startPhase";

import type { HostShell } from "@/lib/hostShell";

// eslint-disable-next-line lingui/no-unlocalized-strings
const START_SCREEN_CAPABILITY = "startScreen";

/**
 * Essentials, files or images still loading this long after the app's layout
 * appeared do not hold the host's cover any longer.
 */
export const SETTLE_LIMIT_MS = 3000;

let inFlight = 0;
let stopCounting: (() => void) | null = null;
const onRequestEnd = new Set<() => void>();
let reported = false;
/** What a start may do next, as last told; sent with the report. */
let startMayResume = false;
/** The `resume` the shell last heard, once it heard one. */
let reportedResume: boolean | undefined;

/**
 * A host app may cover the page while it starts, so a person sees one calm
 * screen instead of the page's loading steps (`startScreen` capability). This
 * says the page will report when it is drawn; a host lifts its cover early
 * for a page that does not say so. Call it before the page's first request.
 */
export function announceStartScreenReport(): void {
  const shell = hostShellWithCapability(START_SCREEN_CAPABILITY, 1);
  if (!shell) return;
  // eslint-disable-next-line lingui/no-unlocalized-strings
  void shell.request("startScreen.wait").catch(() => {});
  expectStartReport();
  countRequests();
}

/**
 * Counts the files in flight until the page has reported, so that what the
 * frame draws from outside the query cache (theme, translations, the logo,
 * icons) holds the report too. The server's API is not counted: its data
 * holds the report only where the first screen needs it (`useStartHold`).
 */
function countRequests(): void {
  if (stopCounting) return;
  const original = window.fetch;
  const counting: typeof window.fetch = (...args) => {
    if (isApiRequest(args[0])) return Reflect.apply(original, window, args);
    inFlight += 1;
    return Reflect.apply(original, window, args).finally(() => {
      inFlight -= 1;
      for (const listener of onRequestEnd) listener();
    });
  };
  window.fetch = counting;
  stopCounting = () => {
    if (window.fetch === counting) window.fetch = original;
    stopCounting = null;
  };
}

/** A request to the server's API rather than for a file. */
function isApiRequest(input: RequestInfo | URL): boolean {
  try {
    const url = input instanceof Request ? input.url : String(input);
    const { pathname } = new URL(url, window.location.href);
    // eslint-disable-next-line lingui/no-unlocalized-strings -- a path
    return pathname.includes("/api/");
  } catch {
    return false;
  }
}

/**
 * Tells the host the page is drawn, once per page load, with the page's
 * background colour for its cover on the next start. Waits until nothing
 * holds the start (its essentials, `useStartHold`), no file is in flight and
 * the images on screen have arrived, at most `limitMs`. Returns a function
 * that stops waiting (the layout went away before).
 */
export function reportDrawnWhenSettled(limitMs = SETTLE_LIMIT_MS): () => void {
  const shell = hostShellWithCapability(START_SCREEN_CAPABILITY, 1);
  if (!shell || reported) return () => {};
  const controller = new AbortController();
  void whenSettled(limitMs, controller.signal).then(() => {
    if (controller.signal.aborted || reported) return;
    reported = true;
    stopCounting?.();
    sendReady(shell);
    // What the first screen does not need is asked only now, so it held
    // neither the report nor the first screen's own requests.
    markStartOver();
  });
  return () => controller.abort();
}

/**
 * Whether the next start of the app may reopen the page on screen instead of
 * the start address: only while no start screen was chosen, by the person or
 * the organization. A shell that keeps pages (`startScreen` 2) hears it with
 * the report, and again when it changes after the report, so that a choice
 * made in the settings holds on the very next start.
 */
export function setStartMayResume(mayResume: boolean): void {
  startMayResume = mayResume;
  if (reportedResume === undefined || reportedResume === mayResume) return;
  const shell = hostShellWithCapability(START_SCREEN_CAPABILITY, 2);
  if (shell) sendReady(shell);
}

/** Whether the shell may reopen a page on its next start (`startScreen` 2). */
export function shellKeepsStartPage(): boolean {
  return hostShellWithCapability(START_SCREEN_CAPABILITY, 2) !== null;
}

function sendReady(shell: HostShell): void {
  const background = pageBackground() ?? null;
  const keepsPages = shellKeepsStartPage();
  const params = keepsPages
    ? { background, resume: startMayResume }
    : { background };
  if (keepsPages) reportedResume = startMayResume;
  void shell
    // eslint-disable-next-line lingui/no-unlocalized-strings
    .request("startScreen.ready", params)
    .catch(() => {});
}

/**
 * Resolves once nothing holds the start, no file is in flight and no image is
 * on its way, and that has held for two frames, so what arrived last is
 * painted. Resolves at the latest after `limitMs`, and at once when `signal`
 * aborts.
 */
export function whenSettled(
  limitMs: number,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    let finished = false;
    let frame = 0;
    const waitingFor = new Set<HTMLImageElement>();

    const finish = () => {
      if (finished) return;
      finished = true;
      clearTimeout(limit);
      window.cancelAnimationFrame(frame);
      onRequestEnd.delete(check);
      stopHolds();
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const held = () => inFlight > 0 || startHolds().length > 0;
    const busy = () => held() || loadingImages().length > 0;
    function check() {
      if (finished) return;
      window.cancelAnimationFrame(frame);
      // Called again when a file arrives or a hold goes.
      if (held()) return;
      const images = loadingImages();
      if (images.length > 0) {
        for (const image of images) {
          if (waitingFor.has(image)) continue;
          waitingFor.add(image);
          image.addEventListener("load", check, { once: true });
          image.addEventListener("error", check, { once: true });
        }
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(() => {
          if (busy()) check();
          else finish();
        });
      });
    }

    const limit = setTimeout(finish, limitMs);
    onRequestEnd.add(check);
    const stopHolds = onStartHoldsChange(check);
    signal.addEventListener("abort", finish);
    if (signal.aborted) finish();
    else check();
  });
}

function loadingImages(): HTMLImageElement[] {
  return Array.from(document.images).filter(
    // A lazy image off screen does not load until scrolled to.
    (image) => !image.complete && image.loading !== "lazy",
  );
}

/**
 * The body's background as `#rrggbb`, for any CSS colour form (`oklch()`,
 * `color()`, what `color-mix()` computes to). Nothing for a see-through
 * colour or a gradient or image over it: the host then forgets the colour it
 * had, rather than showing a customer's old one.
 */
export function pageBackground(): string | undefined {
  const style = window.getComputedStyle(document.body);
  if (style.backgroundImage && style.backgroundImage !== "none") {
    return undefined;
  }
  return toHex(style.backgroundColor);
}
