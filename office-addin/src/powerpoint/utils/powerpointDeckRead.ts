import { POWERPOINT_APPLY_BUSY_WAIT_MS } from "./powerpointApplyCall";
import {
  DeckCursorInvalid,
  DeckReadStopped,
  forgetDeckSnapshot,
  getDeckSnapshot,
} from "./powerpointDeckSnapshot";
import { deckVersion, deckWriting } from "./powerpointDeckVersion";
import { deckFootersReader, invalid } from "./powerpointReads";
import { powerpointErrorText } from "./powerpointRun";
import { jsonBytes } from "./powerpointShapeRead";

import type { PowerPointCapabilities } from "./powerpointCapabilities";
import type {
  DeckFileReader,
  DeckSnapshot,
  DeckSnapshotResult,
} from "./powerpointDeckSnapshot";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
} from "@erato/frontend/library";

const BUSY_POLL_MS = 100;
const CURSOR = /^([0-9a-z]{6})\.([1-9]\d{0,3})$/;
const CURSOR_MESSAGE =
  "cursor must be nextCursor from the previous page, or null.";
const STOPPED: ClientToolExecutionResult = { ok: false, error: "Stopped." };

const OVERLAPPED =
  "the presentation changed while it was read, so this page may mix text from before and after that change; read again";

/** A change was written while the snapshot was read, or is being written now. */
const overlapped = (snapshot: DeckSnapshot) =>
  deckWriting() || deckVersion() !== snapshot.version;

/** File readers that add to the deck read: the footers a deck declares. */
const readers: DeckFileReader[] = [deckFootersReader];

/** Waits while the pane writes to the presentation; false when it still does, or the call stopped. */
async function waitForWrites(signal?: AbortSignal): Promise<boolean> {
  const until = Date.now() + POWERPOINT_APPLY_BUSY_WAIT_MS;
  while (deckWriting()) {
    if (signal?.aborted || Date.now() >= until) return false;
    await new Promise((resolve) => setTimeout(resolve, BUSY_POLL_MS));
  }
  return true;
}

/**
 * powerpoint_read_deck: the whole deck as one anchored Markdown view from one snapshot, in pages
 * of about 64 KB that never split a slide. `cursor` is the previous page's nextCursor.
 * `capabilities`, what the pane writes on this host with this package, words notes, charts and the
 * hidden state; without it they read as a package that does not offer the round trip sees them.
 */
export async function readPowerPointDeck(
  support: PowerPointReadSupport,
  rawInput: unknown,
  context?: ClientToolCallContext,
  capabilities?: PowerPointCapabilities,
): Promise<ClientToolExecutionResult> {
  const start = Date.now();
  const input =
    rawInput && typeof rawInput === "object"
      ? (rawInput as Record<string, unknown>)
      : {};
  let cursor: { key: string; page: number } | null = null;
  if (input.cursor !== undefined && input.cursor !== null) {
    const match =
      typeof input.cursor === "string" ? CURSOR.exec(input.cursor) : null;
    if (!match) return invalid("/cursor", CURSOR_MESSAGE);
    cursor = { key: match[1], page: Number(match[2]) };
  }
  const signal = context?.signal;
  if (signal?.aborted) return STOPPED;
  if (!(await waitForWrites(signal)))
    return signal?.aborted
      ? STOPPED
      : {
          ok: false,
          error:
            "A change is being written to the presentation; read again once it is done.",
        };
  try {
    const read = () =>
      getDeckSnapshot(
        support,
        { messageId: context?.messageId ?? null, signal },
        { cursor, readers, start, capabilities },
      );
    let got: DeckSnapshotResult = await read();
    let mixed: string | null = null;
    // An apply that ran between two chunks of the read: the next read builds anew, once.
    if (overlapped(got.snapshot)) {
      if (await waitForWrites(signal)) got = await read();
      if (signal?.aborted) return STOPPED;
      if (overlapped(got.snapshot)) {
        forgetDeckSnapshot(got.snapshot.key);
        mixed = OVERLAPPED;
      }
    }
    const { snapshot, restarted, page, stats } = got;
    const changed = mixed ?? got.changed;
    const complete = snapshot.unreadFrom === null;
    const markdown = snapshot.pages[page - 1];
    const hasNext = page < snapshot.pages.length || !complete;
    const result = {
      tier: support.tier,
      slideCount: snapshot.order.length,
      snapshot: snapshot.key,
      page,
      pages: complete ? snapshot.pages.length : null,
      ...(hasNext ? { nextCursor: `${snapshot.key}.${page + 1}` } : {}),
      ...(restarted ? { restarted } : {}),
      ...(changed ? { changed } : {}),
      markdown,
    };
    console.info("PowerPoint deck read", {
      slides: snapshot.order.length,
      read: stats.slides,
      reused: stats.reused,
      pages: snapshot.pages.length,
      bytes: jsonBytes(markdown),
      liveMs: stats.liveMs,
      fileMs: stats.fileMs,
      exportFallbacks: stats.exportFallbacks,
    });
    return { ok: true, result };
  } catch (error) {
    if (error instanceof DeckCursorInvalid)
      return invalid("/cursor", CURSOR_MESSAGE);
    if (error instanceof DeckReadStopped || signal?.aborted) return STOPPED;
    return {
      ok: false,
      error: `PowerPoint could not be read: ${powerpointErrorText(error)}`,
    };
  }
}
