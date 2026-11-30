import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMockAsyncResult } from "../../../test/helpers/asyncResult";
import { createMockMessageCompose } from "../../../test/mocks/outlook/composeMail";
import {
  installMockMailbox,
  uninstallMockMailbox,
} from "../../../test/mocks/outlook/mailbox";
import { isComposeSelectionPollingPaused } from "../../hooks/composeSelectionStore";
import {
  getOrMintItemIdentity,
  UNSAVED_COMPOSE_IDENTITY_PREFIX,
} from "../../sessionPolicy/outlookAnchor";
import { replaceComposeSelection } from "../outlookComposeWrite";
import {
  DRAFT_REPLACEMENT_MARKER,
  DraftChangedError,
  DraftItemChangedError,
  DraftPreservationError,
  preserveDraftTail,
  replaceComposeDraft as replaceBoundDraft,
  readComposeDraftSnapshot,
} from "../outlookDraftReplacement";

const marked = (body: string) => `${DRAFT_REPLACEMENT_MARKER}\n${body}`;
const currentIdentity = () =>
  getOrMintItemIdentity(
    Office.context.mailbox.item!,
    UNSAVED_COMPOSE_IDENTITY_PREFIX,
  );
const replaceComposeDraft = (
  content: string,
  text: string,
  identity = currentIdentity(),
  signal?: AbortSignal,
) => replaceBoundDraft(content, text, identity, signal);

describe("whole draft replacement", () => {
  let mailbox: ReturnType<typeof installMockMailbox>;
  beforeEach(() => {
    mailbox = installMockMailbox();
  });
  afterEach(() => {
    uninstallMockMailbox();
    vi.useRealTimers();
    delete (Office.context as unknown as Record<string, unknown>).requirements;
  });

  function compose(
    format = Office.CoercionType.Html,
    text = "Original draft",
    html = "<p>Original draft</p>",
  ) {
    const setAsync = vi.fn((_data, _options, callback) =>
      callback(createMockAsyncResult(undefined)),
    );
    const item = createMockMessageCompose({
      body: {
        getAsync: vi.fn((coercion, callback) =>
          callback(
            createMockAsyncResult(
              coercion === Office.CoercionType.Html ? html : text,
            ),
          ),
        ),
        getTypeAsync: vi.fn((callback) =>
          callback(createMockAsyncResult(format)),
        ),
        setAsync,
        setSelectedDataAsync: vi.fn(),
        prependAsync: vi.fn(),
      },
      getSelectedDataAsync: vi.fn((_coercion, callback) =>
        callback(createMockAsyncResult({ data: "", sourceProperty: "body" })),
      ),
    });
    mailbox.item = item;
    return item;
  }

  it("replaces the whole HTML body without requiring a selection", async () => {
    const item = compose();
    await replaceComposeDraft(
      marked(
        '<p>Updated <strong>draft</strong></p><img src="https://tracker">',
      ),
      "Original draft",
    );
    expect(item.body.setAsync).toHaveBeenCalledWith(
      "<p>Updated <strong>draft</strong></p>",
      { coercionType: Office.CoercionType.Html },
      expect.any(Function),
    );
    expect(item.body.setSelectedDataAsync).not.toHaveBeenCalled();
    expect(isComposeSelectionPollingPaused()).toBe(false);
  });

  it("converts a complete HTML draft for a plain-text compose", async () => {
    const item = compose(Office.CoercionType.Text);
    await replaceComposeDraft(marked("<p>Updated draft</p>"), "Original draft");
    expect(item.body.setAsync).toHaveBeenCalledWith(
      "Updated draft",
      { coercionType: Office.CoercionType.Text },
      expect.any(Function),
    );
  });

  it.each(["<p>Only a paragraph</p>", marked("<img src='x'>")])(
    "refuses unmarked or empty replacements",
    async (content) => {
      const item = compose();
      await expect(
        replaceComposeDraft(content, "Original draft"),
      ).rejects.toThrow();
      expect(item.body.setAsync).not.toHaveBeenCalled();
    },
  );

  it("refuses to overwrite edits since the request", async () => {
    const item = compose();
    await expect(
      replaceComposeDraft(marked("<p>Updated</p>"), "Older draft"),
    ).rejects.toBeInstanceOf(DraftChangedError);
    expect(item.body.setAsync).not.toHaveBeenCalled();
    expect(isComposeSelectionPollingPaused()).toBe(false);
  });

  it("rechecks for typing while the body is being read", async () => {
    const item = compose();
    let reads = 0;
    item.body.getAsync.mockImplementation((coercion, callback) =>
      callback(
        createMockAsyncResult(
          coercion === Office.CoercionType.Html
            ? "<p>Original draft</p>"
            : ++reads === 1
              ? "Original draft"
              : "New typing",
        ),
      ),
    );
    await expect(
      replaceComposeDraft(marked("<p>Updated</p>"), "Original draft"),
    ).rejects.toBeInstanceOf(DraftChangedError);
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("refuses a switch to another message during a read", async () => {
    const item = compose();
    item.body.getAsync.mockImplementation((_coercion, callback) => {
      mailbox.item = createMockMessageCompose();
      callback(createMockAsyncResult("Original draft"));
    });
    await expect(
      replaceComposeDraft(marked("<p>Updated</p>"), "Original draft"),
    ).rejects.toBeInstanceOf(DraftItemChangedError);
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("rejects a distinct compose item even with the same conversation and body", async () => {
    const original = compose();
    const identity = currentIdentity();
    const other = compose();
    other.conversationId = original.conversationId;
    await expect(
      replaceComposeDraft(
        marked("<p>Wrong draft</p>"),
        "Original draft",
        identity,
      ),
    ).rejects.toBeInstanceOf(DraftItemChangedError);
    expect(other.body.setAsync).not.toHaveBeenCalled();
  });

  it("returns the exact current text in a recoverable conflict", async () => {
    const item = compose(Office.CoercionType.Text, "User edits\n ");
    const identity = currentIdentity();
    await expect(
      replaceComposeDraft(
        marked("<p>Suggested</p>"),
        "Original draft",
        identity,
      ),
    ).rejects.toMatchObject({
      currentBodyText: "User edits\n ",
      itemIdentity: identity,
    });
    expect(item.body.setAsync).not.toHaveBeenCalled();
    await replaceComposeDraft(
      marked("<p>Suggested</p>"),
      "User edits\n ",
      identity,
    );
    expect(item.body.setAsync).toHaveBeenCalledTimes(1);
  });

  it.each(["Original  draft", "Original\ndraft", "Original\t draft"])(
    "detects internal text changes: %j",
    async (body) => {
      const item = compose(Office.CoercionType.Text, body);
      await expect(
        replaceComposeDraft(marked("<p>Suggested</p>"), "Original draft"),
      ).rejects.toBeInstanceOf(DraftChangedError);
      expect(item.body.setAsync).not.toHaveBeenCalled();
    },
  );

  it("ignores HTML styling and normalizes only line endings and edge whitespace", async () => {
    const item = compose(
      Office.CoercionType.Html,
      "\nOriginal\r\ndraft  ",
      "<p><strong>Original</strong><br>draft</p>",
    );
    await replaceComposeDraft(marked("<p>Suggested</p>"), "Original\ndraft");
    expect(item.body.setAsync).toHaveBeenCalledTimes(1);
  });

  it("a confirmed snapshot does not authorize later edits", async () => {
    const item = compose(
      Office.CoercionType.Text,
      "More typing after confirmation opened",
    );
    await expect(
      replaceComposeDraft(marked("<p>Suggested</p>"), "Text at confirmation"),
    ).rejects.toBeInstanceOf(DraftChangedError);
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("an authorized current snapshot still preserves a changed signature", async () => {
    const current = "Body\n-- \nNew signature";
    const item = compose(Office.CoercionType.Text, current);
    await expect(
      replaceComposeDraft(
        marked("<p>Suggested</p><p>-- <br>Old signature</p>"),
        current,
      ),
    ).rejects.toBeInstanceOf(DraftPreservationError);
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("cancels a pending replacement when its card leaves the chat", async () => {
    const item = compose();
    const controller = new AbortController();
    item.body.getAsync.mockImplementation((_coercion, callback) => {
      controller.abort();
      callback(createMockAsyncResult("Original draft"));
    });
    await expect(
      replaceComposeDraft(
        marked("<p>Updated</p>"),
        "Original draft",
        currentIdentity(),
        controller.signal,
      ),
    ).rejects.toBeInstanceOf(DraftItemChangedError);
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("a current-draft update reads text and format without cached fallback", async () => {
    const item = compose(Office.CoercionType.Text, "Latest draft");
    expect(await readComposeDraftSnapshot(currentIdentity())).toEqual({
      bodyText: "Latest draft",
      bodyFormat: Office.CoercionType.Text,
    });
    item.body.getAsync.mockImplementation((_coercion, callback) =>
      callback(
        createMockAsyncResult(undefined, "failed", {
          message: "Read failed",
          code: "5000",
        }),
      ),
    );
    await expect(readComposeDraftSnapshot(currentIdentity())).rejects.toThrow(
      "Read failed",
    );
    expect(isComposeSelectionPollingPaused()).toBe(false);
  });

  it("never retries a failed full replacement as a cursor insertion", async () => {
    const item = compose();
    item.body.setAsync!.mockImplementation((_data, _options, callback) =>
      callback(
        createMockAsyncResult(undefined, "failed", {
          message: "Host refused",
          code: "5000",
        }),
      ),
    );
    await expect(
      replaceComposeDraft(marked("<p>Updated</p>"), "Original draft"),
    ).rejects.toThrow("Host refused");
    expect(item.body.setAsync).toHaveBeenCalledTimes(1);
    expect(item.body.setSelectedDataAsync).not.toHaveBeenCalled();
  });

  it("requires Mailbox 1.3 when the host exposes its requirement sets", async () => {
    const item = compose();
    Object.assign(Office.context, {
      requirements: { isSetSupported: vi.fn(() => false) },
    });
    await expect(
      replaceComposeDraft(marked("<p>Updated</p>"), "Original draft"),
    ).rejects.toThrow("Mailbox 1.3");
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("releases the poller if the host never answers", async () => {
    vi.useFakeTimers();
    const item = compose();
    item.body.getAsync.mockImplementation(() => {});
    const result = expect(
      replaceComposeDraft(marked("<p>Updated</p>"), "Original draft"),
    ).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(15_000);
    await result;
    expect(item.body.setAsync).not.toHaveBeenCalled();
    expect(isComposeSelectionPollingPaused()).toBe(false);
  });

  it.each([
    { data: "A newly highlighted passage", sourceProperty: "body" },
    { data: '<img src="cid:logo">', sourceProperty: "body" },
    { data: " ", sourceProperty: "body" },
    { data: "", sourceProperty: "subject" },
  ])("rechecks the insertion cursor at click time: %j", async (selection) => {
    const item = compose();
    item.getSelectedDataAsync.mockImplementation((_coercion, callback) =>
      callback(createMockAsyncResult(selection)),
    );
    await expect(
      replaceComposeSelection("Insert", false, true),
    ).rejects.toThrow("No body cursor");
    expect(item.body.setSelectedDataAsync).not.toHaveBeenCalled();
  });
});

describe("preserving Outlook content", () => {
  it("keeps original signature markup, CID images, styling and quoted history", () => {
    const original =
      '<html><head><style>.sig {color: red}</style></head><body><div><p>Old message</p><div id="Signature" class="sig">Best,<br>Alex<img src="cid:logo"></div><div id="divRplyFwdMsg">From: Sam</div><p>Previous email</p></div></body></html>';
    const result = preserveDraftTail(
      original,
      "<p>New message</p><p>Best,<br>Alex</p><p>From: Sam</p><p>Previous email</p>",
    );
    const doc = new DOMParser().parseFromString(result, "text/html");
    expect(doc.body.textContent).toContain("New message");
    expect(doc.body.textContent).not.toContain("Old message");
    expect(doc.querySelector("#Signature")?.outerHTML).toBe(
      '<div id="Signature" class="sig">Best,<br>Alex<img src="cid:logo"></div>',
    );
    expect(doc.querySelector("style")?.textContent).toContain(".sig");
    expect(doc.body.textContent?.match(/Alex/g)).toHaveLength(1);
    expect(doc.body.textContent?.match(/Previous email/g)).toHaveLength(1);
  });

  it("keeps a quoted reply without a signature", () => {
    const result = preserveDraftTail(
      '<p>Old</p><blockquote type="cite"><b>Original</b> reply</blockquote>',
      "<p>New</p><p>Original reply</p>",
    );
    expect(result).toContain(
      '<blockquote type="cite"><b>Original</b> reply</blockquote>',
    );
  });

  it("refuses missing or changed protected text", () => {
    expect(() =>
      preserveDraftTail(
        '<p>Old</p><div id="Signature">Alex</div>',
        "<p>New</p>",
      ),
    ).toThrow(DraftPreservationError);
  });

  it.each([
    '<p>Old<img src="cid:chart"></p>',
    '<p>Old<img src="cid:chart"></p><div id="Signature">Alex</div>',
  ])("refuses to discard images outside a recognized tail", (original) => {
    expect(() => preserveDraftTail(original, "<p>New</p><p>Alex</p>")).toThrow(
      DraftPreservationError,
    );
  });
});
