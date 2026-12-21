import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

import { createMockAsyncResult } from "../../../test/helpers/asyncResult";
import { createMockMessageCompose } from "../../../test/mocks/outlook/composeMail";
import {
  installMockMailbox,
  uninstallMockMailbox,
} from "../../../test/mocks/outlook/mailbox";
import { isComposeSelectionPollingPaused } from "../../hooks/composeSelectionStore";
import {
  getComposeBodyType,
  replaceComposeSelection,
  replaceComposeSubjectText,
} from "../outlookComposeWrite";

describe("outlookComposeWrite", () => {
  let mailbox: ReturnType<typeof installMockMailbox>;

  beforeEach(() => {
    mailbox = installMockMailbox();
  });

  afterEach(() => {
    uninstallMockMailbox();
  });

  function createAppointmentCompose(body: {
    getAsync: ReturnType<typeof vi.fn>;
    getTypeAsync?: ReturnType<typeof vi.fn>;
    setSelectedDataAsync: ReturnType<typeof vi.fn>;
    prependAsync: ReturnType<typeof vi.fn>;
  }) {
    return {
      itemType: "appointment",
      subject: { getAsync: vi.fn() },
      body,
    };
  }

  describe("getComposeBodyType", () => {
    it("returns 'html' when body type is Html", async () => {
      const item = createMockMessageCompose({
        body: {
          getAsync: vi.fn(),
          getTypeAsync: vi.fn((callback) =>
            callback(createMockAsyncResult(Office.CoercionType.Html)),
          ),
          setSelectedDataAsync: vi.fn(),
          prependAsync: vi.fn(),
        },
      });
      mailbox.item = item;

      const result = await getComposeBodyType();
      expect(result).toBe("html");
    });

    it("returns 'text' when body type is Text", async () => {
      const item = createMockMessageCompose({
        body: {
          getAsync: vi.fn(),
          getTypeAsync: vi.fn((callback) =>
            callback(createMockAsyncResult(Office.CoercionType.Text)),
          ),
          setSelectedDataAsync: vi.fn(),
          prependAsync: vi.fn(),
        },
      });
      mailbox.item = item;

      const result = await getComposeBodyType();
      expect(result).toBe("text");
    });

    it("infers 'html' when getTypeAsync is unavailable", async () => {
      const getAsync = vi.fn((coercionType, callback) => {
        if (coercionType === Office.CoercionType.Html) {
          callback(createMockAsyncResult("<div>Hello</div>"));
          return;
        }

        callback(createMockAsyncResult("Hello"));
      });
      const item = createMockMessageCompose({
        body: {
          getAsync,
          setSelectedDataAsync: vi.fn(),
          prependAsync: vi.fn(),
        },
      });
      mailbox.item = item;

      const result = await getComposeBodyType();
      expect(result).toBe("html");
      expect(getAsync).toHaveBeenCalledWith(
        Office.CoercionType.Html,
        expect.any(Function),
      );
      expect(getAsync).toHaveBeenCalledWith(
        Office.CoercionType.Text,
        expect.any(Function),
      );
    });

    it("falls back to 'text' when html body reads are unavailable", async () => {
      const getAsync = vi.fn((coercionType, callback) => {
        if (coercionType === Office.CoercionType.Html) {
          callback(
            createMockAsyncResult("", "failed", {
              message: "HTML body unsupported",
              code: "UnsupportedDataObject",
            }),
          );
          return;
        }

        callback(createMockAsyncResult("Hello"));
      });
      const item = createMockMessageCompose({
        body: {
          getAsync,
          setSelectedDataAsync: vi.fn(),
          prependAsync: vi.fn(),
        },
      });
      mailbox.item = item;

      const result = await getComposeBodyType();
      expect(result).toBe("text");
    });

    it("throws when no compose item is available", async () => {
      mailbox.item = null;
      await expect(getComposeBodyType()).rejects.toThrow(
        "No compose item available",
      );
    });
  });

  describe("replaceComposeSelection", () => {
    it("writes into an appointment organizer description", async () => {
      const setSelectedDataAsync = vi.fn((_data, _options, callback) =>
        callback(createMockAsyncResult(undefined)),
      );
      mailbox.item = createAppointmentCompose({
        getAsync: vi.fn(),
        getTypeAsync: vi.fn((callback) =>
          callback(createMockAsyncResult(Office.CoercionType.Html)),
        ),
        setSelectedDataAsync,
        prependAsync: vi.fn(),
      });

      await replaceComposeSelection("Updated agenda");

      expect(setSelectedDataAsync).toHaveBeenCalledWith(
        "Updated agenda",
        { coercionType: Office.CoercionType.Html },
        expect.any(Function),
      );
    });
  });

  describe("draft format and body type", () => {
    const HTML_DRAFT =
      '<p>Hi,</p><ul><li>one</li><li><a href="https://example.com/a">two</a></li></ul><img src="https://x.example/p.gif"><p style="color:#fff">Bye</p>';
    const CLEAN_HTML =
      '<p>Hi,</p><ul><li>one</li><li><a href="https://example.com/a" target="_blank" rel="noopener noreferrer">two</a></li></ul><p>Bye</p>';
    const DRAFT_TEXT = "Hi,\n\n- one\n- two (https://example.com/a)\n\nBye";
    const PLAIN_DRAFT = "Hi,\nthanks";
    const PLAIN_AS_HTML = "Hi,<br>\nthanks";
    const Html = () => Office.CoercionType.Html;
    const Text = () => Office.CoercionType.Text;

    function installBody(
      bodyType: Office.CoercionType,
      refuse?: Office.CoercionType,
      getAsync = vi.fn((_type, callback) =>
        callback(createMockAsyncResult("")),
      ),
    ) {
      const setSelectedDataAsync = vi.fn((_data, options, callback) => {
        callback(
          options.coercionType === refuse
            ? createMockAsyncResult(undefined, "failed", {
                message: "Coercion refused",
                code: "InvalidFormatError",
              })
            : createMockAsyncResult(undefined),
        );
      });
      mailbox.item = createMockMessageCompose({
        body: {
          getAsync,
          getTypeAsync: vi.fn((callback) =>
            callback(createMockAsyncResult(bodyType)),
          ),
          setSelectedDataAsync,
          prependAsync: vi.fn(),
        },
      });
      return setSelectedDataAsync;
    }

    function written(setSelectedDataAsync: ReturnType<typeof vi.fn>) {
      return setSelectedDataAsync.mock.calls.map(([data, options]) => [
        options.coercionType,
        data,
      ]);
    }

    it.each([
      ["html draft", "html body", true, Html, undefined, [[Html, CLEAN_HTML]]],
      ["html draft", "text body", true, Text, undefined, [[Text, DRAFT_TEXT]]],
      [
        "html draft",
        "html body refusing Html",
        true,
        Html,
        Html,
        [
          [Html, CLEAN_HTML],
          [Text, DRAFT_TEXT],
        ],
      ],
      [
        "html draft",
        "text body refusing Text",
        true,
        Text,
        Text,
        [
          [Text, DRAFT_TEXT],
          [Html, CLEAN_HTML],
        ],
      ],
      [
        "plain draft",
        "html body",
        false,
        Html,
        undefined,
        [[Text, PLAIN_DRAFT]],
      ],
      [
        "plain draft",
        "text body",
        false,
        Text,
        undefined,
        [[Text, PLAIN_DRAFT]],
      ],
      [
        "plain draft",
        "html body refusing Text",
        false,
        Html,
        Text,
        [
          [Text, PLAIN_DRAFT],
          [Html, PLAIN_AS_HTML],
        ],
      ],
      [
        "plain draft",
        "text body refusing Text",
        false,
        Text,
        Text,
        [
          [Text, PLAIN_DRAFT],
          [Html, PLAIN_AS_HTML],
        ],
      ],
    ] as const)(
      "%s into %s",
      async (_draft, _body, isHtml, bodyType, refuse, expected) => {
        const setSelectedDataAsync = installBody(bodyType(), refuse?.());

        await replaceComposeSelection(
          isHtml ? HTML_DRAFT : PLAIN_DRAFT,
          isHtml,
        );

        expect(written(setSelectedDataAsync)).toEqual(
          expected.map(([coercion, data]) => [coercion(), data]),
        );
      },
    );

    it.each([
      [
        "a tagless fragment with a character reference",
        "Terms &amp; Conditions apply",
        "Terms & Conditions apply",
      ],
      [
        "inline tags with newline paragraphs",
        "Hi Anna,\n\nthanks for the <strong>quick</strong> reply.\n\nBest\nSam\n",
        "Hi Anna,\n\nthanks for the quick reply.\n\nBest\nSam",
      ],
    ])(
      "writes %s into a text body as clean text",
      async (_name, draft, text) => {
        const setSelectedDataAsync = installBody(Office.CoercionType.Text);

        await replaceComposeSelection(draft, true);

        expect(written(setSelectedDataAsync)).toEqual([
          [Office.CoercionType.Text, text],
        ]);
      },
    );

    it.each([
      ["<p>First &amp; second</p>", "First & second"],
      ["<p>One</p><p>Two</p>", "One\n\nTwo"],
      ["<div>One<br>Two</div>", "One\nTwo"],
    ])(
      "lets Outlook type %s in the current font without reading the draft",
      async (draft, text) => {
        const read = vi.fn();
        const write = installBody(Html(), undefined, read);
        await replaceComposeSelection(draft, true);
        expect(written(write)).toEqual([[Text(), text]]);
        expect(read).not.toHaveBeenCalled();
      },
    );

    it("uses an empty body's explicit font for a rich inline insertion", async () => {
      const read = vi.fn((_type, callback) =>
        callback(
          createMockAsyncResult(
            '<body style="font-family: Georgia, serif; font-size: 19px"></body>',
          ),
        ),
      );
      const write = installBody(Html(), undefined, read);
      await replaceComposeSelection("<p>Some <b>words</b></p>", true);
      const [[type, data]] = written(write);
      expect(type).toBe(Html());
      const span = new DOMParser()
        .parseFromString(data, "text/html")
        .body.querySelector("span");
      expect(span?.style.fontFamily).toBe("Georgia, serif");
      expect(span?.style.fontSize).toBe("19px");
      expect(span?.innerHTML).toBe("Some <b>words</b>");
    });

    it("keeps rich structure and uses only the editable draft's font and size", async () => {
      const read = vi.fn((_type, callback) => {
        expect(isComposeSelectionPollingPaused()).toBe(true);
        callback(
          createMockAsyncResult(
            '<div style="font-family: Georgia; color: red"><span style="font-size: 15pt"><br></span></div>' +
              '<div id="Signature" style="font: 10pt Arial">Sam</div><blockquote>History</blockquote>',
          ),
        );
      });
      const write = installBody(Html(), undefined, read);
      await replaceComposeSelection(HTML_DRAFT, true);
      expect(read).toHaveBeenCalledWith(Html(), expect.any(Function));
      const [[type, data]] = written(write);
      expect(type).toBe(Html());
      const wrapper = new DOMParser().parseFromString(data, "text/html").body
        .firstElementChild as HTMLElement;
      expect(wrapper.style.fontFamily).toBe("Georgia");
      expect(wrapper.style.fontSize).toBe("15pt");
      expect(wrapper.style.length).toBe(2);
      expect(wrapper.innerHTML).toBe(CLEAN_HTML);
      expect(isComposeSelectionPollingPaused()).toBe(false);
    });

    it.each([
      '<div id="Signature" style="font: 10pt Arial">Sam</div>',
      '<div id="divRplyFwdMsg"><p style="font: 10pt Arial">Old</p></div>',
      '<a name="_MailAutoSig"></a><p style="font: 10pt Arial">Sam</p>',
      '<blockquote style="font: 10pt Arial">Old message</blockquote>',
      '<div style="font: 10pt Arial">-- </div><div style="font: 10pt Arial">Sam</div>',
      '<div style="font: 10pt Arial">One</div><div style="font: 12pt Arial">Two</div>',
      '<p style="font: 10pt Arial">One</p><p>Two</p>',
      '<p style="font-family:var(--other);font-size:12pt">Text</p>',
    ])("leaves ambiguous or unsafe fonts to the host for %s", async (body) => {
      const write = installBody(
        Html(),
        undefined,
        vi.fn((_type, callback) => callback(createMockAsyncResult(body))),
      );
      await replaceComposeSelection(
        '<p><b style="font: 10pt Arial">One</b></p>\n<p>Two</p>',
        true,
      );
      expect(written(write)).toEqual([[Html(), "<b>One</b><br><br>Two"]]);
    });

    it("still inserts rich HTML if the optional body read never finishes", async () => {
      vi.useFakeTimers();
      try {
        const write = installBody(Html(), undefined, vi.fn());
        const pending = replaceComposeSelection(HTML_DRAFT, true);
        await vi.advanceTimersByTimeAsync(1000);
        await pending;
        expect(written(write)).toEqual([[Html(), CLEAN_HTML]]);
        expect(isComposeSelectionPollingPaused()).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    });

    it("does not apply the insert after a change of draft during the font read", async () => {
      const write = installBody(
        Html(),
        undefined,
        vi.fn((_type, callback) => {
          mailbox.item = createMockMessageCompose();
          callback(createMockAsyncResult(""));
        }),
      );
      await expect(replaceComposeSelection(HTML_DRAFT, true)).rejects.toThrow(
        "draft changed",
      );
      expect(write).not.toHaveBeenCalled();
      expect(isComposeSelectionPollingPaused()).toBe(false);
    });

    it("keeps the paragraphs of inline tags with newline paragraphs in an html body", async () => {
      const setSelectedDataAsync = installBody(Office.CoercionType.Html);

      await replaceComposeSelection("Hi,\n\nthe <b>new</b> date", true);

      expect(written(setSelectedDataAsync)).toEqual([
        [Office.CoercionType.Html, "Hi,<br><br>the <b>new</b> date"],
      ]);
    });

    it("writes a one-paragraph draft as inline text, so the paragraph it lands in stays whole", async () => {
      const setSelectedDataAsync = installBody(Office.CoercionType.Html);

      await replaceComposeSelection("<p>the <b>revised</b> words</p>", true);

      expect(written(setSelectedDataAsync)).toEqual([
        [Office.CoercionType.Html, "the <b>revised</b> words"],
      ]);
    });

    it("writes nothing when cleaning leaves no text", async () => {
      const setSelectedDataAsync = installBody(Office.CoercionType.Html);

      await expect(
        replaceComposeSelection('<img src="https://x.example/p.gif">', true),
      ).rejects.toThrow("no text");
      expect(setSelectedDataAsync).not.toHaveBeenCalled();
    });

    it("writes nothing raw when the host refuses both coercions", async () => {
      const setSelectedDataAsync = vi.fn((_data, _options, callback) =>
        callback(
          createMockAsyncResult(undefined, "failed", {
            message: "Coercion refused",
            code: "InvalidFormatError",
          }),
        ),
      );
      mailbox.item = createMockMessageCompose({
        body: {
          getAsync: vi.fn(),
          getTypeAsync: vi.fn((callback) =>
            callback(createMockAsyncResult(Office.CoercionType.Text)),
          ),
          setSelectedDataAsync,
          prependAsync: vi.fn(),
        },
      });

      await expect(replaceComposeSelection(HTML_DRAFT, true)).rejects.toThrow();
      expect(written(setSelectedDataAsync)).toEqual([
        [Office.CoercionType.Text, DRAFT_TEXT],
        [Office.CoercionType.Html, CLEAN_HTML],
      ]);
    });

    it("never passes the raw draft to the host", async () => {
      const setSelectedDataAsync = installBody(Office.CoercionType.Html);

      await replaceComposeSelection(
        '<p>Hi<img src="https://x.example/p.gif"></p><a href="javascript:x()">go</a>',
        true,
      );

      expect(written(setSelectedDataAsync)).toEqual([
        [Office.CoercionType.Html, "<p>Hi</p><a>go</a>"],
      ]);
    });
  });

  describe("replaceComposeSubjectText", () => {
    function installSubject(subject: string) {
      const setAsync = vi.fn((_subject, callback) =>
        callback(createMockAsyncResult(undefined)),
      );
      const setSelectedDataAsync = vi.fn();
      mailbox.item = createMockMessageCompose({
        subject: {
          getAsync: vi.fn((callback) =>
            callback(createMockAsyncResult(subject)),
          ),
          setAsync,
        },
        body: {
          getAsync: vi.fn(),
          setSelectedDataAsync,
          prependAsync: vi.fn(),
        },
      });
      return { setAsync, setSelectedDataAsync };
    }

    it("replaces the passage inside the subject as plain text", async () => {
      const { setAsync, setSelectedDataAsync } = installSubject(
        "Re: Budget (draft) for Q3",
      );

      await replaceComposeSubjectText(
        "Budget (draft)",
        "<p>Final\nbudget</p>",
        true,
      );

      expect(setAsync).toHaveBeenCalledWith(
        "Re: Final budget for Q3",
        expect.any(Function),
      );
      expect(setSelectedDataAsync).not.toHaveBeenCalled();
    });

    it("writes an html draft's text, link address included, into the subject", async () => {
      const { setAsync } = installSubject("Re: Notes");

      await replaceComposeSubjectText(
        "Notes",
        '<p>Notes on <a href="https://example.com/a">the plan</a></p><p>v2</p>',
        true,
      );

      expect(setAsync).toHaveBeenCalledWith(
        "Re: Notes on the plan (https://example.com/a) v2",
        expect.any(Function),
      );
    });

    it("matches across whitespace differences between selection and subject", async () => {
      const { setAsync } = installSubject("Re: Budget  draft");

      await replaceComposeSubjectText("Budget draft", "Final budget");

      expect(setAsync).toHaveBeenCalledWith(
        "Re: Final budget",
        expect.any(Function),
      );
    });

    it.each([
      ["missing", "Re: Travel plans", "Draft"],
      ["ambiguous", "Draft v1 / Draft v2", "Draft"],
      ["overlapping", "aaa", "aa"],
    ])(
      "writes nothing when the passage is %s in the subject",
      async (_case, subject, passage) => {
        const { setAsync, setSelectedDataAsync } = installSubject(subject);

        await expect(
          replaceComposeSubjectText(passage, "Plan"),
        ).rejects.toThrow("exactly once");
        expect(setAsync).not.toHaveBeenCalled();
        expect(setSelectedDataAsync).not.toHaveBeenCalled();
      },
    );

    it("writes into an appointment organizer subject", async () => {
      const setAsync = vi.fn((_subject, callback) =>
        callback(createMockAsyncResult(undefined)),
      );
      mailbox.item = {
        itemType: "appointment",
        subject: {
          getAsync: vi.fn((callback) =>
            callback(createMockAsyncResult("Weekly sync")),
          ),
          setAsync,
        },
        body: { setSelectedDataAsync: vi.fn() },
      };

      await replaceComposeSubjectText("Weekly", "Biweekly");

      expect(setAsync).toHaveBeenCalledWith(
        "Biweekly sync",
        expect.any(Function),
      );
    });
  });
});
