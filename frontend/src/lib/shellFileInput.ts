import { hostShellWithCapability, shellAnchor } from "@/lib/hostShell";

/* eslint-disable lingui/no-unlocalized-strings -- the contract's names */
const FILE_INPUT_CAPABILITY = "fileInput";
const FILE_INPUT_PREPARE = "fileInput.prepare";
/**
 * Marks a file input laid over its trigger: a host app's file menu grows
 * from the input's own box.
 */
export const FILE_MENU_ANCHOR = "data-file-menu-anchor";
/* eslint-enable lingui/no-unlocalized-strings */

/**
 * In a host app that answers file inputs itself (`fileInput`), tells it what
 * each file input the page clicks takes, as the click opens it: its `accept`
 * and `capture`, which the app cannot read, and for one marked with
 * `FILE_MENU_ANCHOR` where the menu grows from. The click is never held up:
 * it opens only while the person's tap still counts. Elsewhere nothing.
 * Returns a function that stops listening.
 */
export function installShellFileInputs(): () => void {
  const shell = hostShellWithCapability(FILE_INPUT_CAPABILITY, 1);
  if (!shell) return () => {};
  const tell = (event: Event) => {
    const input = event.composedPath()[0];
    if (!(input instanceof HTMLInputElement) || input.type !== "file") return;
    const box = input.hasAttribute(FILE_MENU_ANCHOR)
      ? shellAnchor(input)
      : null;
    try {
      void shell
        .request(FILE_INPUT_PREPARE, {
          ...(box && box.width > 0 && box.height > 0 ? { anchor: box } : {}),
          accept: input.accept,
          capture: input.hasAttribute("capture"),
        })
        .catch(() => {});
    } catch {
      // A host whose request throws must not stop the input from opening.
    }
  };
  document.addEventListener("click", tell, true);
  return () => document.removeEventListener("click", tell, true);
}
