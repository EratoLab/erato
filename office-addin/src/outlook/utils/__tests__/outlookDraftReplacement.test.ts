import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createMockAsyncResult } from "../../../test/helpers/asyncResult";
import { createMockMessageCompose } from "../../../test/mocks/outlook/composeMail";
import {
  installMockMailbox,
  uninstallMockMailbox,
} from "../../../test/mocks/outlook/mailbox";
import { isComposeSelectionPollingPaused } from "../../hooks/composeSelectionStore";
import {
  DRAFT_REPLACEMENT_MARKER,
  DraftChangedError,
  DraftPreservationError,
  draftPartsFromHtml,
  draftPartsFromText,
  replaceComposeDraft,
  spliceDraftHtml,
} from "../outlookDraftReplacement";

const marked = (body: string) => `${DRAFT_REPLACEMENT_MARKER}\n${body}`;

const REPLY_HTML =
  '<html><head><style>.sig {color: red}</style></head><body><p>Old message</p><div id="Signature" class="sig">Best,<br>Alex<img src="cid:logo"></div><div id="divRplyFwdMsg">From: Sam</div><p>Previous email</p></body></html>';

describe("splitting a draft", () => {
  it("keeps the signature and earlier conversation out of what Erato rewrites", () => {
    expect(draftPartsFromHtml(REPLY_HTML)).toEqual({
      bodyText: "Old message",
      keptTail: "Best,\nAlex\nFrom: Sam\n\nPrevious email",
    });
  });

  it("keeps the separator line Outlook on the web puts above a reply", () => {
    const html =
      '<div>Thanks</div><div id="appendonsend"></div><hr><div id="divRplyFwdMsg">From: Sam</div>';
    expect(draftPartsFromHtml(html).bodyText).toBe("Thanks");
    expect(spliceDraftHtml(html, "<p>New</p>")).toContain(
      '<p>New</p><div id="appendonsend"></div><hr>',
    );
  });

  it("keeps a classic Outlook reply whose header only has a top border", () => {
    const html =
      '<p>Thanks</p><div style="border:none;border-top:solid #E1E1E1 1.0pt"><p><b>From:</b> Sam</p></div><p>Earlier</p><div id="x_Signature">Sam</div>';
    expect(draftPartsFromHtml(html).bodyText).toBe("Thanks");
  });

  it("splits HTML at a separator line when no known element marks the reply", () => {
    const html =
      "<p>Thanks</p><p>________________________________</p><p>From: Sam</p>";
    expect(draftPartsFromHtml(html)).toEqual({
      bodyText: "Thanks\n\n",
      keptTail: "________________________________\n\nFrom: Sam",
    });
    expect(() => spliceDraftHtml(html, "<p>New</p>")).toThrow(
      DraftPreservationError,
    );
  });

  it("gives Erato the whole draft when nothing is kept", () => {
    expect(draftPartsFromHtml("<p>Hi Sam,</p><p>See you.</p>")).toEqual({
      bodyText: "Hi Sam,\n\nSee you.",
      keptTail: "",
    });
  });

  it.each([
    ["Hallo\r\n\r\n-----Ursprüngliche Nachricht-----\r\nVon: Sam", "-----"],
    ["Hola\n\n-----Mensaje original-----\nDe: Sam", "-----"],
    ["Cześć\n\n-----Wiadomość oryginalna-----\nOd: Sam", "-----"],
    ["Hi\n\n________________________________\nFrom: Sam", "_____"],
    ["Hi\n\n-- \nAlex", "-- "],
    ["Hi\n\n> Earlier text", "> "],
  ])("splits a plain-text draft at its separator line: %j", (text, start) => {
    const parts = draftPartsFromText(text);
    expect(parts.bodyText.trim()).toMatch(/^(Hallo|Hola|Cześć|Hi)$/);
    expect(parts.keptTail.startsWith(start)).toBe(true);
    expect(parts.keptTail).not.toContain("\r");
  });

  it.each([
    ["-----Original Message-----\nFrom: Sam", ""],
    ["> quoted\n> more", ""],
  ])("keeps a separator on the first line: %j", (text, bodyText) => {
    expect(draftPartsFromText(text)).toEqual({ bodyText, keptTail: text });
  });

  it.each([
    "From: Max Token <max@example.com>\nSent: Sunday\nTo: Kim <kim@example.com>\nSubject: Test\n\nEarlier",
    "Von: Max Token <mailto:max@example.com>\nGesendet: Sonntag\nAn: Kim\nBetreff: Test\n",
  ])(
    "keeps a classic plain-text reply header without a separator: %j",
    (header) => {
      expect(draftPartsFromText(`Hi Max,\nall done.\n\n${header}`)).toEqual({
        bodyText: "Hi Max,\nall done.\n\n",
        keptTail: header,
      });
    },
  );

  it("keeps a plain-text draft whole without a separator", () => {
    expect(draftPartsFromText("Hi Sam,\nFrom: me")).toEqual({
      bodyText: "Hi Sam,\nFrom: me",
      keptTail: "",
    });
  });
});

describe("splicing Erato's draft into Outlook's HTML", () => {
  it("keeps the original signature markup, CID images, styles and quoted history", () => {
    const doc = new DOMParser().parseFromString(
      spliceDraftHtml(REPLY_HTML, '<p>New message</p><img src="https://x">'),
      "text/html",
    );
    expect(doc.body.firstElementChild?.outerHTML).toBe("<p>New message</p>");
    expect(doc.body.textContent).not.toContain("Old message");
    expect(doc.querySelector("#Signature")?.outerHTML).toBe(
      '<div id="Signature" class="sig">Best,<br>Alex<img src="cid:logo"></div>',
    );
    expect(doc.querySelector("style")?.textContent).toContain(".sig");
    expect(doc.querySelectorAll("img")).toHaveLength(1);
  });

  it("keeps a quoted reply that sits inside a wrapper", () => {
    const result = spliceDraftHtml(
      '<div><p>Old</p><blockquote type="cite"><b>Original</b> reply</blockquote></div>',
      "<p>New</p>",
    );
    expect(result).toContain("<p>New</p>");
    expect(result).not.toContain("Old");
    expect(result).toContain(
      '<blockquote type="cite"><b>Original</b> reply</blockquote>',
    );
  });

  it.each([
    '<p>Old<img src="cid:chart"></p>',
    '<p>Old<img src="cid:chart"></p><div id="Signature">Alex</div>',
  ])("refuses to drop pictures from the rewritten part: %s", (original) => {
    expect(() => spliceDraftHtml(original, "<p>New</p>")).toThrow(
      DraftPreservationError,
    );
  });
});

describe("replacing the open draft", () => {
  let mailbox: ReturnType<typeof installMockMailbox>;
  beforeEach(() => {
    mailbox = installMockMailbox();
  });
  afterEach(() => {
    uninstallMockMailbox();
    vi.useRealTimers();
  });

  function compose(
    format = Office.CoercionType.Html,
    body = REPLY_HTML as string,
  ) {
    const item = createMockMessageCompose({
      body: {
        getAsync: vi.fn((_coercion, callback) =>
          callback(createMockAsyncResult(body)),
        ),
        getTypeAsync: vi.fn((callback) =>
          callback(createMockAsyncResult(format)),
        ),
        setAsync: vi.fn((_data, _options, callback) =>
          callback(createMockAsyncResult(undefined)),
        ),
        setSelectedDataAsync: vi.fn(),
        prependAsync: vi.fn(),
      },
    });
    mailbox.item = item;
    return item;
  }

  const asRequested = draftPartsFromHtml(REPLY_HTML);

  it("rewrites only the part above the kept signature and conversation", async () => {
    const item = compose();
    await replaceComposeDraft(marked("<p>New message</p>"), asRequested);
    const [data, options] = item.body.setAsync!.mock.calls[0];
    expect(options).toEqual({ coercionType: Office.CoercionType.Html });
    expect(data).toContain("<p>New message</p>");
    expect(data).toContain('<img src="cid:logo">');
    expect(data).not.toContain("Old message");
    expect(item.body.setSelectedDataAsync).not.toHaveBeenCalled();
    expect(isComposeSelectionPollingPaused()).toBe(false);
  });

  it("writes text above the kept part of a plain-text draft", async () => {
    const text = "Old message\r\n\r\n-----Original Message-----\r\nFrom: Sam";
    const item = compose(Office.CoercionType.Text, text);
    await replaceComposeDraft(
      marked("<p>New message</p>"),
      draftPartsFromText(text),
    );
    expect(item.body.setAsync).toHaveBeenCalledWith(
      "New message\n\n-----Original Message-----\nFrom: Sam",
      { coercionType: Office.CoercionType.Text },
      expect.any(Function),
    );
  });

  it.each(["<p>Only a paragraph</p>", marked("<img src='x'>")])(
    "refuses unmarked or empty replacements: %s",
    async (content) => {
      const item = compose();
      await expect(replaceComposeDraft(content, asRequested)).rejects.toThrow();
      expect(item.body.setAsync).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["the user's text", REPLY_HTML.replace("Old message", "Old message!")],
    ["the kept conversation", REPLY_HTML.replace("From: Sam", "From: Kim")],
  ])("reports edits to %s instead of writing", async (_part, edited) => {
    const item = compose(Office.CoercionType.Html, edited);
    await expect(
      replaceComposeDraft(marked("<p>New</p>"), asRequested),
    ).rejects.toBeInstanceOf(DraftChangedError);
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("still matches a kept part that was cut to the argument limit", async () => {
    const item = compose();
    await replaceComposeDraft(marked("<p>New</p>"), {
      ...asRequested,
      keptTail: asRequested.keptTail.slice(0, 8),
    });
    expect(item.body.setAsync).toHaveBeenCalled();
  });

  it("ignores styling and edge whitespace when comparing", async () => {
    const item = compose(
      Office.CoercionType.Html,
      REPLY_HTML.replace("<p>Old message</p>", "<p><b>Old message</b> </p>"),
    );
    await replaceComposeDraft(marked("<p>New</p>"), asRequested);
    expect(item.body.setAsync).toHaveBeenCalled();
  });

  it("reads the format from the body on a host without getTypeAsync", async () => {
    const item = compose();
    delete (item.body as { getTypeAsync?: unknown }).getTypeAsync;
    await replaceComposeDraft(marked("<p>New</p>"), asRequested);
    expect(item.body.setAsync).toHaveBeenCalledWith(
      expect.stringContaining("<p>New</p>"),
      { coercionType: Office.CoercionType.Html },
      expect.any(Function),
    );
  });

  it("refuses a switch to another item during the read", async () => {
    const item = compose();
    item.body.getAsync.mockImplementation((_coercion, callback) => {
      mailbox.item = createMockMessageCompose();
      callback(createMockAsyncResult(REPLY_HTML));
    });
    await expect(
      replaceComposeDraft(marked("<p>New</p>"), asRequested),
    ).rejects.toThrow("The open draft changed");
    expect(item.body.setAsync).not.toHaveBeenCalled();
  });

  it("releases the poller if the host never answers", async () => {
    vi.useFakeTimers();
    const item = compose();
    item.body.getAsync.mockImplementation(() => {});
    const result = expect(
      replaceComposeDraft(marked("<p>New</p>"), asRequested),
    ).rejects.toThrow("timed out");
    await vi.advanceTimersByTimeAsync(15_000);
    await result;
    expect(item.body.setAsync).not.toHaveBeenCalled();
    expect(isComposeSelectionPollingPaused()).toBe(false);
  });
});
