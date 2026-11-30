import { hostShellWithCapability } from "@/lib/hostShell";

/**
 * Lets a host app that offers `frames` load this page's frames from `origin`
 * inside the page, as a browser does anyway; without it the app takes a
 * frame's load from another origin for a link and opens it outside. Resolves
 * once the frame may load, at once without the capability (a browser), and
 * also when the request fails: the frame then loads as it would have before.
 * Only for an origin the server names for its frames, never one from a chat.
 */
export async function allowFrameOrigin(origin: string): Promise<void> {
  const shell = hostShellWithCapability("frames", 1);
  if (!shell) return;
  try {
    await shell.request("frames.allow", { origins: [origin] });
  } catch {
    // A host whose request throws or rejects must not keep the frame empty.
  }
}
