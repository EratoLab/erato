import type { PowerPointReadSupport } from "./powerpointReadSupport";

/**
 * What the deck read's file readers gave the snapshot it holds, for another read of the same
 * request. A leaf module: the reads that take it must not import the deck read's snapshot, which
 * imports the change submission, which imports the reads.
 */
interface HeldDeckFile {
  messageId: string | null;
  support: PowerPointReadSupport;
  /** By file reader key. */
  values: ReadonlyMap<string, unknown>;
  /** The same presentation is open and no change was applied since the snapshot was built. */
  current: () => boolean;
}

let held: HeldDeckFile | null = null;

/** Called by the deck read when it holds a snapshot (null: it holds none). */
export function holdDeckFile(next: HeldDeckFile | null): void {
  held = next;
}

/**
 * What file reader `key` gave the snapshot the deck read holds for this request, while it holds
 * (the same request, presentation and PowerPoint, no apply since): another read of the request
 * takes it rather than reading the file again. Undefined otherwise, or where the reader gave
 * nothing.
 */
export function heldDeckFileValue(
  support: PowerPointReadSupport,
  messageId: string | null,
  key: string,
): unknown {
  if (
    !held ||
    messageId === null ||
    held.messageId !== messageId ||
    held.support !== support ||
    !held.current()
  )
    return undefined;
  return held.values.get(key);
}
