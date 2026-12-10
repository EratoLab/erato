import {
  expandWordTableCellSubmission,
  normalizeWordDocumentPlan,
  parseWordDocumentPlan,
} from "@erato/frontend/word-review";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  setWordInPlace,
  setWordWebImport,
} from "../../../test/mocks/word/applyPolicy";
import {
  packageXml,
  paragraph,
} from "../../../test/mocks/word/authoringFixtures";
import { escapeXml } from "../../../utils/escapeXml";
import { captureWordAuthoringSnapshot } from "../wordDocumentXml";
import { wordInPlaceCapabilities } from "../wordInPlaceCapabilities";
import { classifyWordInPlacePlan } from "../wordInPlacePlan";
import { wordWriteLimits } from "../wordWriteLimits";

import type { WordInPlaceFallback } from "../wordInPlacePlan";
import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanBlock,
  WordPlanEntry,
} from "@erato/frontend/word-review";

const word = (platform: string) =>
  vi.stubGlobal("Office", {
    context: {
      diagnostics: { host: "Word", platform, version: "16.0.20326" },
      requirements: { isSetSupported: () => true },
      document: { url: "https://contoso/report.docx", getFileAsync: () => {} },
    },
  });

const clear = () => {
  vi.unstubAllGlobals();
  delete window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
  delete window.WORD_FORCE_IMPORT_APPLY;
  delete window.WORD_IN_PLACE_APPLY;
};

beforeEach(clear);
afterEach(() => {
  clear();
  window.WORD_IN_PLACE_APPLY = true;
});

describe("wordWriteLimits", () => {
  it.each(["PC", "Mac", "unknown"])(
    "says nothing on %s, where the backend's default allows the import",
    (platform) => {
      word(platform);
      expect(wordWriteLimits()).toBeUndefined();
    },
  );

  it.each(["allowed", "confirm"] as const)(
    "says nothing on Word for the web when the deployment sets the import to %s",
    (value) => {
      word("OfficeOnline");
      setWordWebImport(value);
      expect(wordWriteLimits()).toBeUndefined();
    },
  );

  it("names what Word for the web refuses under the default policy, before any submission", () => {
    word("OfficeOnline");
    const limits = wordWriteLimits("Off");
    expect(limits?.writes).toBe("in-place");
    const note = limits!.note;
    expect(note).toMatch(
      /^Word for the web writes changes to this document only in place: whole-document writes are off here\./,
    );
    const [, can, cannot] =
      / It can (.*?)\. It cannot (.*?)\. A complete read/.exec(note) ?? [];
    expect(can).toBe(
      "reword existing paragraphs, headings and list items; change the text of one table cell per table in a change; and change a paragraph's style or heading level",
    );
    for (const refused of [
      "move paragraphs, sections or table rows",
      "insert, delete, split or join paragraphs or list items",
      "add or remove table rows or columns",
      "change bold or italic, or reword a paragraph in which bold or italic changes",
      "change list levels",
      "East Asian characters or emoji",
      "change headers, footers or notes",
    ])
      expect(cannot).toContain(refused);
    expect(cannot).not.toContain("paragraph's style");
    expect(note).toContain(
      "A complete read, a full plan or another scope does not change this",
    );
    expect(note).toContain(
      "do not call submit_document_plan: say in one sentence that it needs Word for Windows or Mac, then give what the user needs to make it by hand",
    );
    expect(note).toContain("Submit the changes it can write as usual");
  });

  it("says that nothing can be written where in-place writing is off too", () => {
    word("OfficeOnline");
    setWordInPlace("web", false);
    expect(wordWriteLimits()).toEqual({
      writes: "none",
      note: expect.stringMatching(
        /^Word for the web cannot write any change to this document right now: .*Do not call submit_document_plan: for a requested change, say in one sentence that it needs Word for Windows or Mac/,
      ),
    });
  });

  it("follows the host's own in-place mechanisms where a desktop deployment turns the import off", () => {
    word("PC");
    window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
      word_apply: { pc: { whole_document_import: "off" } },
    };
    const note = wordWriteLimits("Off")!.note;
    expect(note).toMatch(/^This Word host writes changes/);
    expect(note).toContain(
      "insert or delete paragraphs; split or join paragraphs; and set bold or italic",
    );
    expect(note).toContain("insert or delete list items");
    expect(note).not.toContain("change bold or italic");
    expect(note).toContain("can't be made in this version of Word");
    // Under Track Changes the structural mechanisms need their tracked probe (P13), still pending.
    expect(wordWriteLimits("TrackAll")!.note).toContain(
      "insert, delete, split or join paragraphs or list items",
    );
  });
});

/** The note must agree with the in-place classifier for Word for the web's mechanisms: every kind it
 * offers is written in place, every kind it names as refused falls back. */
describe("wordWriteLimits agrees with the in-place classifier on Word for the web", () => {
  const run = (text: string, rPr = "") =>
    `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ""}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
  const p = (content: string, pPr = "") =>
    `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ""}${content}</w:p>`;
  // b1 heading, b2 plain, b3 list item, b4 table, b5 a bold word, b6 closing.
  const BODY = [
    p(run("Title"), '<w:pStyle w:val="Heading1"/>'),
    p(run("Plain text")),
    p(
      run("First item"),
      '<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>',
    ),
    `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>${[
      ["Region", "Budget"],
      ["North", "42"],
    ]
      .map(
        (row) =>
          `<w:tr>${row.map((cell) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>${paragraph(cell)}</w:tc>`).join("")}</w:tr>`,
      )
      .join("")}</w:tbl>`,
    p(run("Plain ") + run("bold", "<w:b/><w:bCs/>") + run(" end")),
    p(run("Closing")),
  ].join("");

  const s: WordAuthoringSnapshot = (() => {
    const snapshot = captureWordAuthoringSnapshot(
      packageXml(BODY),
      "doc",
      "Off",
      true,
    );
    snapshot.readToken = "read-proof";
    snapshot.read = new Set(snapshot.blocks.map((b) => b.ref));
    return snapshot;
  })();
  const refs = s.blocks.map((b) => b.ref);
  const table = s.blocks.find((b) => b.nativeKind === "table")!.ref;
  const base: Omit<WordDocumentPlan, "entries"> = {
    version: 1,
    snapshot: s.token,
    readToken: "read-proof",
    scope: "document",
    deleted: [],
  };
  const text = (value: string, extra: Partial<WordPlanBlock> = {}) =>
    ({ id: "new", type: "paragraph", text: value, ...extra }) as WordPlanBlock;
  const replace = (
    replacements: Record<string, WordPlanBlock | WordPlanBlock[]>,
  ): WordDocumentPlan => ({
    ...base,
    entries: s.blocks.map(
      (b): WordPlanEntry =>
        replacements[b.ref]
          ? {
              kind: "replace",
              source: [b.ref],
              blocks: [replacements[b.ref]].flat(),
            }
          : { kind: "keep", source: [b.ref] },
    ),
  });
  const cell = (): WordDocumentPlan =>
    normalizeWordDocumentPlan(
      parseWordDocumentPlan(
        JSON.stringify(
          expandWordTableCellSubmission(
            {
              snapshot: s.token,
              readToken: "read-proof",
              table_cell: {
                sourceRef: table,
                rowIndex: 1,
                cellIndex: 1,
                expectedText: "42",
                text: "43",
              },
            },
            s,
          ),
        ),
      )!,
      s,
    );
  const list = s.blocks[2];
  const routed = (plan: WordDocumentPlan) => {
    const result = classifyWordInPlacePlan(
      plan,
      s,
      wordInPlaceCapabilities("OfficeOnline"),
    );
    return "fallback" in result ? result.fallback : "in-place";
  };

  it("writes in place every kind the note offers", () => {
    word("OfficeOnline");
    const note = wordWriteLimits("Off")!.note;
    const offered: [string, WordDocumentPlan][] = [
      ["reword existing paragraphs", replace({ b2: text("Reworded") })],
      [
        "headings",
        replace({
          b1: { id: "h", type: "heading", level: 1, text: "New title" },
        }),
      ],
      [
        "list items",
        replace({
          b3: {
            id: "l",
            type: "list-item",
            text: "Renamed item",
            list: list.list,
            ordered: list.ordered,
            styleRef: list.styleRef,
          },
        }),
      ],
      ["one table cell per table", cell()],
      [
        "a paragraph's style or heading level",
        replace({ b2: text("Now a heading", { styleRef: "Heading1" }) }),
      ],
    ];
    for (const [claim, plan] of offered) {
      expect(note, claim).toContain(claim);
      expect(routed(plan), claim).toBe("in-place");
    }
  });

  it("falls back for every kind the note names as refused", () => {
    word("OfficeOnline");
    const note = wordWriteLimits("Off")!.note;
    const refused: [string, WordDocumentPlan, WordInPlaceFallback][] = [
      [
        "move paragraphs",
        {
          ...base,
          entries: [
            { kind: "keep", source: [refs[1]] },
            { kind: "keep", source: [refs[0]] },
            { kind: "keep", source: refs.slice(2) },
          ],
        },
        "moved",
      ],
      [
        "insert, delete, split or join paragraphs or list items",
        {
          ...base,
          entries: [
            { kind: "keep", source: refs.slice(0, 2) },
            { kind: "insert", blocks: [text("Inserted")] },
            { kind: "keep", source: refs.slice(2) },
          ],
        },
        "insert",
      ],
      [
        "insert, delete, split or join paragraphs or list items",
        {
          ...base,
          entries: [
            { kind: "keep", source: [refs[0]] },
            { kind: "keep", source: refs.slice(2) },
          ],
          deleted: [{ source: [refs[1]], reason: "Requested" }],
        },
        "delete",
      ],
      [
        "insert, delete, split or join paragraphs or list items",
        replace({ b2: [text("Plain"), { ...text("text"), id: "two" }] }),
        "split",
      ],
      [
        "add or remove table rows or columns",
        replace({
          [table]: {
            id: "t",
            type: "table",
            text: "",
            sourceRef: table,
            rows: [
              {
                sourceIndex: 0,
                cells: [{ sourceIndex: 0 }, { sourceIndex: 1 }],
              },
              {
                sourceIndex: 1,
                cells: [{ sourceIndex: 0 }, { sourceIndex: 1 }],
              },
              {
                cells: [
                  { blocks: [text("South", { id: "s" })] },
                  { blocks: [text("7", { id: "n" })] },
                ],
              },
            ],
          } as unknown as WordPlanBlock,
        }),
        "native-target",
      ],
      [
        "add or remove table rows or columns",
        replace({ [table]: text("No table") }),
        "native-target",
      ],
      [
        "change bold or italic",
        replace({
          b2: text("Plain text", {
            runs: [{ text: "Plain", bold: true }, { text: " text" }],
          }),
        }),
        "run-format",
      ],
      [
        "reword a paragraph in which bold or italic changes",
        replace({
          b5: text("Plain bold finish", {
            runs: [
              { text: "Plain " },
              { text: "bold", bold: true },
              { text: " finish" },
            ],
          }),
        }),
        "run-format",
      ],
      [
        "change list levels",
        replace({
          b3: {
            id: "l",
            type: "list-item",
            text: "First item",
            list: list.list,
            level: 1,
            ordered: list.ordered,
            styleRef: list.styleRef,
          },
        }),
        "list",
      ],
      [
        "start a new list",
        replace({
          b3: {
            id: "l",
            type: "list-item",
            text: "Fresh list",
            list: "fresh",
            ordered: true,
            styleRef: list.styleRef,
          },
        }),
        "new-list",
      ],
      [
        "East Asian characters or emoji",
        replace({ b2: text("Plain text 東京") }),
        "script-text",
      ],
      [
        "East Asian characters or emoji",
        replace({ b2: text("Done 😀") }),
        "script-text",
      ],
      [
        "change headers, footers or notes",
        {
          ...replace({}),
          stories: [
            {
              kind: "upsert",
              type: "header",
              id: "header",
              blocks: [text("Header")],
            },
          ],
        },
        "stories",
      ],
      [
        "change page layout",
        { ...replace({}), sections: [{ id: "final", source: "section-1" }] },
        "sections",
      ],
    ];
    for (const [claim, plan, code] of refused) {
      expect(note, claim).toContain(claim);
      expect(routed(plan), claim).toBe(code);
    }
  });
});
