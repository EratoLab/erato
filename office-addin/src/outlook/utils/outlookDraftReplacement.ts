import {
  emailDraftHtmlToText,
  sanitizeHtmlPreview,
} from "@erato/frontend/library";

import {
  COMPOSE_WRITE_TIMEOUT_MS,
  getComposeBodyType,
  tryReadComposeBody,
  withPausedSelectionPolling,
} from "./outlookComposeWrite";
import { callOfficeAsync } from "../../utils/officeAsync";
import {
  isAppointmentCompose,
  isMessageRead,
  resolveSupportedMailboxItem,
} from "../sessionPolicy/outlookAnchor";

// Only complete drafts carry this marker. Unmarked suggestions stay insertable
// but never replace a whole draft.
export const DRAFT_REPLACEMENT_MARKER = "<!-- erato:replace-draft -->";

/** A draft as text: what Erato may rewrite, and the signature and earlier conversation kept below it. */
export interface DraftParts {
  bodyText: string;
  keptTail: string;
}

export class DraftChangedError extends Error {
  constructor() {
    super("The draft was edited after the request");
  }
}
export class DraftPreservationError extends Error {}

export function isCompleteDraft(content: string): boolean {
  return content.trimStart().startsWith(DRAFT_REPLACEMENT_MARKER);
}

export function withoutDraftMarker(content: string): string {
  return isCompleteDraft(content)
    ? content.trimStart().slice(DRAFT_REPLACEMENT_MARKER.length).trimStart()
    : content;
}

// Outlook on the web puts #appendonsend and a separator line before the reply
// header; classic Outlook draws its header with a top border.
const KEPT_HTML_START =
  '#appendonsend, #Signature, #divRplyFwdMsg, [name="_MailAutoSig"], [name="_MailOriginal"], [style*="border-top:solid"], .gmail_quote, .moz-signature, blockquote[type="cite"]';
// Replies carry a dashed or underlined separator line, or (classic Outlook in
// plain text) a header whose first line names the sender's address, followed
// by more "label: value" lines; none of it depends on the language.
const KEPT_TEXT_START =
  /^(?:-- ?|-{5,}.*-{5,}[ \t]*|_{5,}[ \t]*)$|^>|^[^\s:<>][^:\n<>]{0,40}:[ \t]+[^\n]*<[^<>\s]*@[^<>\s]+>[^\n]*\n(?:[^\s:][^:\n]{0,40}:[^\n]*\n){2}/m;

function splitDraftHtml(html: string) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const boundary = doc.body.querySelector(KEPT_HTML_START);
  const own = doc.createRange();
  own.selectNodeContents(doc.body);
  if (boundary) own.setEndBefore(boundary);
  const kept = doc.createRange();
  kept.selectNodeContents(doc.body);
  if (boundary) kept.setStartBefore(boundary);
  else kept.collapse(false);
  return { doc, boundary, own, kept };
}

function rangeText(range: Range): string {
  const box = range.startContainer.ownerDocument!.createElement("div");
  box.append(range.cloneContents());
  return emailDraftHtmlToText(box.innerHTML);
}

export function draftPartsFromHtml(html: string): DraftParts {
  const { boundary, own, kept } = splitDraftHtml(html);
  // Without a known element, a separator line in the text still keeps the
  // earlier conversation out of what Erato rewrites.
  return boundary
    ? { bodyText: rangeText(own), keptTail: rangeText(kept) }
    : draftPartsFromText(rangeText(own));
}

export function draftPartsFromText(text: string): DraftParts {
  const normalized = text.replace(/\r\n?/g, "\n");
  const boundary = KEPT_TEXT_START.exec(normalized);
  return boundary
    ? {
        bodyText: normalized.slice(0, boundary.index),
        keptTail: normalized.slice(boundary.index),
      }
    : { bodyText: normalized, keptTail: "" };
}

const comparable = (text: string) => text.replace(/\r\n?/g, "\n").trim();

// A kept part sent cut to the argument limit still matches its draft.
function sameParts(current: DraftParts, expected: DraftParts): boolean {
  return (
    comparable(current.bodyText) === comparable(expected.bodyText) &&
    comparable(current.keptTail).startsWith(comparable(expected.keptTail))
  );
}

function openMessageCompose(): Office.MessageCompose | null {
  const item = resolveSupportedMailboxItem(Office.context.mailbox.item);
  return item && !isMessageRead(item) && !isAppointmentCompose(item)
    ? item
    : null;
}

/** The open message draft's HTML for a send, or undefined when the host does not answer in time. */
export async function readComposeDraftHtml(
  timeoutMs: number,
): Promise<string | undefined> {
  const item = openMessageCompose();
  if (!item) return undefined;
  return (
    (await tryReadComposeBody(item, Office.CoercionType.Html, timeoutMs)) ??
    undefined
  );
}

/**
 * Puts Erato's draft above the kept signature and conversation. Their original
 * HTML, CID images and styles stay; the document head stays too, since classic
 * Outlook's signature can depend on its styles.
 */
export function spliceDraftHtml(
  originalHtml: string,
  replacementHtml: string,
): string {
  const { doc, boundary, own } = splitDraftHtml(originalHtml);
  if (
    own.cloneContents().querySelector("img, object, svg") ||
    (!boundary && draftPartsFromText(rangeText(own)).keptTail)
  ) {
    throw new DraftPreservationError("Cannot keep the rest of the draft");
  }
  own.deleteContents();
  const replacement = new DOMParser().parseFromString(
    sanitizeHtmlPreview(replacementHtml),
    "text/html",
  );
  doc.body.prepend(
    ...Array.from(replacement.body.childNodes, (node) =>
      doc.importNode(node, true),
    ),
  );
  return doc.documentElement.outerHTML;
}

/**
 * Replaces the part of the open draft Erato rewrote, only while the draft
 * still reads as `expected`: the unchanged text ties the result to its draft.
 */
export async function replaceComposeDraft(
  content: string,
  expected: DraftParts,
): Promise<void> {
  if (!isCompleteDraft(content)) {
    throw new Error("Not a complete draft replacement");
  }
  const html = withoutDraftMarker(content);
  const text = emailDraftHtmlToText(html);
  if (!text.trim()) throw new Error("The draft is empty");

  const item = openMessageCompose();
  if (!item || typeof item.body.setAsync !== "function") {
    throw new Error("Draft replacement is unavailable");
  }

  await withPausedSelectionPolling(async () => {
    const isHtml =
      (await getComposeBodyType(item, COMPOSE_WRITE_TIMEOUT_MS)) === "html";
    const format = isHtml ? Office.CoercionType.Html : Office.CoercionType.Text;
    const body = await callOfficeAsync<string>(
      (callback) => item.body.getAsync(format, callback),
      { timeoutMs: COMPOSE_WRITE_TIMEOUT_MS },
    );
    if (Office.context.mailbox.item !== item) {
      throw new Error("The open draft changed");
    }
    const current = isHtml
      ? draftPartsFromHtml(body)
      : draftPartsFromText(body);
    // Office has no conditional write; checking the body read for this very
    // write keeps the window for overwritten typing to the write itself.
    if (!sameParts(current, expected)) throw new DraftChangedError();
    const data = isHtml
      ? spliceDraftHtml(body, html)
      : current.keptTail
        ? `${text}\n\n${current.keptTail}`
        : text;
    await callOfficeAsync<void>(
      (callback) =>
        item.body.setAsync(data, { coercionType: format }, callback),
      { timeoutMs: COMPOSE_WRITE_TIMEOUT_MS },
    );
  });
}
