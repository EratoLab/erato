import {
  emailDraftHtmlToText,
  sanitizeHtmlPreview,
} from "@erato/frontend/library";

import { withPausedSelectionPolling } from "./outlookComposeWrite";
import { callOfficeAsync } from "../../utils/officeAsync";
import {
  getOrMintItemIdentity,
  isAppointmentCompose,
  isMessageRead,
  resolveSupportedMailboxItem,
  UNSAVED_COMPOSE_IDENTITY_PREFIX,
} from "../sessionPolicy/outlookAnchor";

// Only complete bodies carry this marker. Historical / custom paragraph suggestions
// remain insertable but can never replace a whole draft.
export const DRAFT_REPLACEMENT_MARKER = "<!-- erato:replace-draft -->";
const TIMEOUT_MS = 15_000;

export class DraftChangedError extends Error {
  constructor(
    readonly currentBodyText: string,
    readonly itemIdentity: string,
  ) {
    super("The draft was edited after the request");
  }
}
export class DraftItemChangedError extends Error {}
export class DraftPreservationError extends Error {}

export function isCompleteDraft(content: string): boolean {
  return content.trimStart().startsWith(DRAFT_REPLACEMENT_MARKER);
}

export function withoutDraftMarker(content: string): string {
  return isCompleteDraft(content)
    ? content.trimStart().slice(DRAFT_REPLACEMENT_MARKER.length).trimStart()
    : content;
}

const comparableBody = (text: string) => text.replace(/\r\n?/g, "\n").trim();
const compactText = (node: Node) => (node.textContent ?? "").replace(/\s/g, "");

/**
 * Keep Outlook's original signature / conversation HTML, including CID images,
 * links and styling. Require its wording to be present unchanged at the end of
 * the proposed draft; guessing would silently discard part of the message.
 * Unknown inline images are also a reason to use a selection rewrite instead.
 */
export function preserveDraftTail(
  originalHtml: string,
  replacementHtml: string,
): string {
  const original = new DOMParser().parseFromString(originalHtml, "text/html");
  const replacement = new DOMParser().parseFromString(
    sanitizeHtmlPreview(replacementHtml),
    "text/html",
  );
  const boundary = original.body.querySelector(
    '#Signature, #x_Signature, #divRplyFwdMsg, [name="_MailAutoSig"], [name="_MailOriginal"], .gmail_quote, .moz-signature, blockquote[type="cite"]',
  );
  if (!boundary) {
    if (original.body.querySelector("img, object, svg")) {
      throw new DraftPreservationError(
        "Cannot safely preserve embedded content",
      );
    }
    return replacement.body.innerHTML;
  }

  const tail = original.createRange();
  tail.selectNodeContents(original.body);
  tail.setStartBefore(boundary);
  const protectedText = compactText(tail.cloneContents());
  const proposedText = compactText(replacement.body);
  if (!proposedText.endsWith(protectedText)) {
    throw new DraftPreservationError("The signature or quoted history changed");
  }

  // Split the replacement at the same text boundary, independent of the model's
  // paragraph wrappers. The original tail, rather than regenerated HTML, survives.
  let remaining = proposedText.length - protectedText.length;
  const prefix = replacement.createRange();
  prefix.selectNodeContents(replacement.body);
  const walker = replacement.createTreeWalker(
    replacement.body,
    NodeFilter.SHOW_TEXT,
  );
  let node = walker.nextNode();
  while (node) {
    const text = node.textContent ?? "";
    let offset = 0;
    while (offset < text.length && (remaining > 0 || /\s/.test(text[offset]))) {
      if (!/\s/.test(text[offset])) remaining -= 1;
      offset += 1;
    }
    if (remaining === 0) {
      prefix.setEnd(node, offset);
      break;
    }
    node = walker.nextNode();
  }
  const originalPrefix = original.createRange();
  originalPrefix.selectNodeContents(original.body);
  originalPrefix.setEndBefore(boundary);
  if (originalPrefix.cloneContents().querySelector("img, object, svg")) {
    throw new DraftPreservationError("Cannot safely preserve embedded content");
  }
  originalPrefix.deleteContents();
  original.body.insertBefore(
    original.importNode(prefix.cloneContents(), true),
    original.body.firstChild,
  );
  // Keep the original head too: classic Outlook's signature can depend on its styles.
  return original.documentElement.outerHTML;
}

function bindComposeDraft(expectedItemIdentity: string, signal?: AbortSignal) {
  const item = resolveSupportedMailboxItem(Office.context.mailbox.item);
  if (
    signal?.aborted ||
    !item ||
    isMessageRead(item) ||
    isAppointmentCompose(item) ||
    !expectedItemIdentity ||
    getOrMintItemIdentity(item, UNSAVED_COMPOSE_IDENTITY_PREFIX) !==
      expectedItemIdentity
  ) {
    throw new DraftItemChangedError("The open draft changed");
  }
  const assertSameItem = () => {
    if (signal?.aborted || Office.context.mailbox.item !== item)
      throw new DraftItemChangedError("The open draft changed");
  };
  const readText = () =>
    callOfficeAsync<string>(
      (callback) => item.body.getAsync(Office.CoercionType.Text, callback),
      { timeoutMs: TIMEOUT_MS },
    );
  return { item, assertSameItem, readText };
}

/** A strict, item-bound read: an explicit update must never reuse cached text. */
export async function readComposeDraftSnapshot(expectedItemIdentity: string) {
  const { item, assertSameItem, readText } =
    bindComposeDraft(expectedItemIdentity);
  return withPausedSelectionPolling(async () => {
    const bodyText = await readText();
    assertSameItem();
    const bodyFormat = await callOfficeAsync<Office.CoercionType>(
      (callback) => item.body.getTypeAsync(callback),
      { timeoutMs: TIMEOUT_MS },
    );
    assertSameItem();
    return { bodyText, bodyFormat };
  });
}

/** Mailbox 1.3, including Exchange SE. Never falls back to cursor insertion. */
export async function replaceComposeDraft(
  content: string,
  expectedBodyText: string,
  expectedItemIdentity: string,
  signal?: AbortSignal,
): Promise<void> {
  if (!isCompleteDraft(content))
    throw new Error("Not a complete draft replacement");
  const html = withoutDraftMarker(content);
  if (!emailDraftHtmlToText(html).trim()) throw new Error("The draft is empty");
  const { item, assertSameItem, readText } = bindComposeDraft(
    expectedItemIdentity,
    signal,
  );
  if (typeof item.body.setAsync !== "function")
    throw new Error("Draft replacement is unavailable");
  if (
    Office.context.requirements &&
    !Office.context.requirements.isSetSupported("Mailbox", "1.3")
  ) {
    throw new Error("Draft replacement requires Mailbox 1.3");
  }
  const assertSameBody = (body: string) => {
    assertSameItem();
    if (comparableBody(body) !== comparableBody(expectedBodyText)) {
      throw new DraftChangedError(body, expectedItemIdentity);
    }
  };

  await withPausedSelectionPolling(async () => {
    assertSameBody(await readText());
    const format = await callOfficeAsync<Office.CoercionType>(
      (callback) => item.body.getTypeAsync(callback),
      { timeoutMs: TIMEOUT_MS },
    );
    let data: string;
    if (format === Office.CoercionType.Html) {
      const originalHtml = await callOfficeAsync<string>(
        (callback) => item.body.getAsync(Office.CoercionType.Html, callback),
        { timeoutMs: TIMEOUT_MS },
      );
      data = preserveDraftTail(originalHtml, html);
    } else {
      data = emailDraftHtmlToText(html);
      // Plain-text replies/signatures have no DOM. Keep a recognizable tail exactly.
      const boundary = /\n(?:-- ?\n|_{5,}\n|From: |Von: |De : |>)/.exec(
        expectedBodyText.replace(/\r\n?/g, "\n"),
      );
      if (boundary) {
        const tail = expectedBodyText
          .replace(/\r\n?/g, "\n")
          .slice(boundary.index)
          .trim();
        if (!data.trimEnd().endsWith(tail))
          throw new DraftPreservationError(
            "The signature or quoted history changed",
          );
      }
    }
    // Recheck immediately before writing. Office offers no atomic conditional
    // write: this bounds the race, but cannot lock out typing in the host editor.
    assertSameBody(await readText());
    await callOfficeAsync<void>(
      (callback) =>
        item.body.setAsync(data, { coercionType: format }, callback),
      { timeoutMs: TIMEOUT_MS },
    );
  });
}
