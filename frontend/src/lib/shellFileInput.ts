import { hostShellWithCapability, shellAnchor } from "@/lib/hostShell";

/* eslint-disable lingui/no-unlocalized-strings -- the contract's names */
const FILE_INPUT_CAPABILITY = "fileInput";
const FILE_INPUT_PREPARE = "fileInput.prepare";
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * Opens a file input's picker with `open`. A host app that answers file
 * inputs itself (`fileInput`) first hears what the input takes and where its
 * menu grows from: `anchor`, or without one (or one not laid out) the app's
 * own button just used. The click follows once the app has heard, still
 * inside the person's tap; the app's word counts for that click only.
 * Elsewhere, and when the app refuses, the click alone, as before.
 */
export function openFileInput(
  input: HTMLInputElement | null,
  open: () => void,
  anchor: Element | null = null,
): void {
  const shell = hostShellWithCapability(FILE_INPUT_CAPABILITY, 1);
  if (!shell || !input) return open();
  const box = anchor ? shellAnchor(anchor) : null;
  let told: Promise<unknown>;
  try {
    told = shell.request(FILE_INPUT_PREPARE, {
      ...(box && box.width > 0 && box.height > 0 ? { anchor: box } : {}),
      accept: input.accept,
      capture: input.hasAttribute("capture"),
    });
  } catch {
    return open();
  }
  void told.then(open, open);
}
