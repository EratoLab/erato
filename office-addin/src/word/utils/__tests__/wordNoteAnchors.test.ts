import {
  parseWordDocumentPlan,
  validateWordDocumentPlan,
  wordNoteAnchorText,
  wordSourceReadRefs,
} from "@erato/frontend/word-review";
import { describe, expect, it } from "vitest";

import {
  packageXml,
  paragraph,
} from "../../../test/mocks/word/authoringFixtures";
import { parseWordXml } from "../wordDocumentPackageCodec";
import {
  captureWordAuthoringSnapshot,
  compileWordDocumentPlan,
} from "../wordDocumentXml";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanDiagnostics,
  WordPlanEntry,
} from "@erato/frontend/word-review";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const run = (text: string, props = "") =>
  `<w:r>${props ? `<w:rPr>${props}</w:rPr>` : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const cell = (text: string) => `<w:tc>${paragraph(text)}</w:tc>`;
const BLOCKS = {
  /** Two paragraphs one bookmark holds together, so they are one block. */
  multi: `<w:p><w:bookmarkStart w:id="1" w:name="Kept"/>${run("Alpha beta")}</w:p><w:p>${run("Gamma delta")}<w:bookmarkEnd w:id="1"/></w:p>`,
  table: `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr>${cell("Team")}${cell("Hours")}</w:tr><w:tr>${cell("East")}${cell("18")}</w:tr></w:tbl>`,
  hidden: `<w:p>${run("Visible ")}${run("SECRET ", "<w:vanish/>")}${run("tail")}</w:p>`,
  deleted: `<w:p>${run("Keep ")}<w:del w:id="5" w:author="A"><w:r><w:delText>gone </w:delText></w:r></w:del>${run("this")}</w:p>`,
  /** A body-level bookmark around a paragraph: three nodes, two without text. */
  bodyMarks: `<w:bookmarkStart w:id="2" w:name="Around"/>${paragraph("Hello there")}<w:bookmarkEnd w:id="2"/>`,
  emoji: `<w:p>${run("Smile 😀 now")}<w:bookmarkStart w:id="3" w:name="E"/><w:bookmarkEnd w:id="3"/></w:p>`,
  /** A cell over two grid columns and a gridBefore row: the text pads both to the grid. */
  merged: `<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr><w:tc><w:tcPr><w:gridSpan w:val="2"/></w:tcPr>${paragraph("2025")}</w:tc>${cell("Total")}</w:tr><w:tr><w:trPr><w:gridBefore w:val="1"/></w:trPr>${cell("8")}${cell("9")}</w:tr></w:tbl>`,
};

function snapshotOf(body: string): WordAuthoringSnapshot {
  const snapshot = captureWordAuthoringSnapshot(
    packageXml(paragraph("Opening.") + body + paragraph("Closing.")),
    "doc-A",
    "Off",
    true,
  );
  snapshot.read = new Set(wordSourceReadRefs(snapshot));
  snapshot.readToken = "read-proof";
  expect(snapshot.issue).toBeUndefined();
  return snapshot;
}

function notePlan(
  snapshot: WordAuthoringSnapshot,
  anchor: { block: string; start?: number },
  entries: WordPlanEntry[] = [
    { kind: "keep", source: snapshot.blocks.map((b) => b.ref) },
  ],
): WordDocumentPlan {
  return {
    version: 1,
    snapshot: snapshot.token,
    readToken: "read-proof",
    scope: "document",
    entries,
    deleted: [],
    stories: [
      {
        kind: "upsert",
        type: "footnote",
        id: "note",
        blocks: [{ id: "note-text", type: "paragraph", text: "A note." }],
        anchor,
      },
    ],
  };
}

/** The anchor block's view with "§" where the note reference landed. */
function placed(snapshot: WordAuthoringSnapshot, plan: WordDocumentPlan) {
  const parsed = parseWordDocumentPlan(JSON.stringify(plan))!;
  expect(validateWordDocumentPlan(parsed, snapshot)).toBeNull();
  const doc = parseWordXml(compileWordDocumentPlan(parsed, snapshot));
  const reference = doc.getElementsByTagNameNS(W, "footnoteReference")[0];
  const marker = reference.parentElement!;
  const t = doc.createElementNS(W, "w:t");
  t.textContent = "§";
  marker.replaceChildren(t);
  const body = doc.getElementsByTagNameNS(W, "body")[0];
  const nodes = Array.from(body.children).filter(
    (e) => e.localName !== "sectPr",
  );
  // The block sits between the opening and closing paragraphs.
  return wordNoteAnchorText(nodes.slice(1, -1));
}

describe("note anchors count in the validator's text view (F7)", () => {
  it.each(Object.entries(BLOCKS))(
    "reads a %s block as the read returned it",
    (_, xml) => {
      const snapshot = snapshotOf(xml);
      const block = snapshot.blocks[1];
      const doc = parseWordXml(snapshot.ooxml);
      const body = doc.getElementsByTagNameNS(W, "body")[0];
      const nodes = Array.from(body.children).filter(
        (e) => e.localName !== "sectPr",
      );
      expect(wordNoteAnchorText(nodes.slice(1, -1))).toBe(block.text);
    },
  );

  it.each([
    ["multi", "Gamma", "Alpha beta\n§Gamma delta"],
    ["table", "18", "Team\tHours\nEast\t§18"],
    ["hidden", "tail", "Visible §tail"],
    ["deleted", "this", "Keep §this"],
    ["bodyMarks", "there", "\nHello §there\n"],
    ["emoji", "now", "Smile 😀 §now"],
    ["merged", "Total", "2025\t\t§Total\n\t8\t9"],
    ["merged", "9", "2025\t\tTotal\n\t8\t§9"],
  ] as const)(
    "places a note in a %s block before the character its offset names",
    (kind, word, expected) => {
      const snapshot = snapshotOf(BLOCKS[kind]);
      const block = snapshot.blocks[1];
      const start = block.text.indexOf(word);
      expect(
        placed(snapshot, notePlan(snapshot, { block: block.ref, start })),
      ).toBe(expected);
    },
  );

  it("places a note without an offset after the block's last character, and at its end offset alike", () => {
    const snapshot = snapshotOf(BLOCKS.table);
    const block = snapshot.blocks[1];
    expect(placed(snapshot, notePlan(snapshot, { block: block.ref }))).toBe(
      "Team\tHours\nEast\t18§",
    );
    expect(
      placed(
        snapshot,
        notePlan(snapshot, { block: block.ref, start: block.text.length }),
      ),
    ).toBe("Team\tHours\nEast\t18§");
  });

  it("counts a new paragraph in its own text", () => {
    const snapshot = snapshotOf(BLOCKS.hidden);
    const refs = snapshot.blocks.map((b) => b.ref);
    const plan = notePlan(snapshot, { block: "fresh", start: 4 }, [
      { kind: "keep", source: [refs[0]] },
      {
        kind: "replace",
        source: [refs[1]],
        blocks: [
          {
            id: "fresh",
            type: "paragraph",
            text: "New\ttext",
            runs: [{ text: "New\t" }, { text: "text", bold: true }],
          },
        ],
      },
      { kind: "keep", source: [refs[2]] },
    ]);
    expect(placed(snapshot, plan)).toBe("New\t§text");
  });

  it("refuses an offset past the view, and an offset into a new block whose text Word does not show as given", () => {
    const snapshot = snapshotOf(BLOCKS.table);
    const block = snapshot.blocks[1];
    const issues: WordPlanDiagnostics = [];
    expect(
      validateWordDocumentPlan(
        notePlan(snapshot, { block: block.ref, start: block.text.length + 1 }),
        snapshot,
        issues,
      ),
    ).toBe("invalid");
    expect(issues[0]).toMatchObject({
      path: "/stories/0/anchor",
      code: "anchor-range",
    });
    const refs = snapshot.blocks.map((b) => b.ref);
    const table = (start?: number) =>
      notePlan(snapshot, { block: "fresh-table", start }, [
        { kind: "keep", source: [refs[0]] },
        {
          kind: "replace",
          source: [refs[1]],
          blocks: [
            {
              id: "fresh-table",
              type: "table",
              text: "",
              rows: [
                {
                  cells: [
                    {
                      blocks: [{ id: "c1", type: "paragraph", text: "Cell" }],
                    },
                  ],
                },
              ],
            },
          ],
        },
        { kind: "keep", source: [refs[2]] },
      ]);
    const refused: WordPlanDiagnostics = [];
    expect(validateWordDocumentPlan(table(0), snapshot, refused)).toBe(
      "invalid",
    );
    expect(refused[0].message).toContain("omit start");
    expect(validateWordDocumentPlan(table(), snapshot)).toBeNull();
    expect(
      placed(
        snapshot,
        notePlan(snapshot, { block: "c1", start: 2 }, table().entries),
      ),
    ).toBe("Ce§ll");
  });

  it.each(["x9", "new_block_1"])(
    "still refuses an anchor to an id no block has, also when new blocks omit theirs: %s",
    (anchor) => {
      const snapshot = snapshotOf(BLOCKS.hidden);
      const refs = snapshot.blocks.map((b) => b.ref);
      const plan = notePlan(snapshot, { block: anchor }, [
        { kind: "keep", source: [refs[0]] },
        {
          kind: "replace",
          source: [refs[1]],
          blocks: [{ type: "paragraph", text: "New text" } as never],
        },
        { kind: "keep", source: [refs[2]] },
      ]);
      const parsed = parseWordDocumentPlan(JSON.stringify(plan))!;
      expect(parsed).not.toBeNull();
      const issues: WordPlanDiagnostics = [];
      expect(validateWordDocumentPlan(parsed, snapshot, issues)).toBe(
        "invalid",
      );
      expect(issues[0]).toMatchObject({
        path: "/stories/0/anchor/block",
        code: "anchor-reference",
      });
      expect(issues[0].message).toContain(JSON.stringify(anchor));
      expect(issues[0].message).toContain("Give the anchored block an id");
      // An id the plan names is never handed to a block without one.
      const entry = parsed.entries[1];
      expect(entry.kind === "replace" && entry.blocks[0].id).toBe(
        anchor === "new_block_1" ? "new_block_2" : "new_block_1",
      );
    },
  );

  it("fills ids for table cell and story blocks that omit theirs", () => {
    const snapshot = snapshotOf(BLOCKS.hidden);
    const refs = snapshot.blocks.map((b) => b.ref);
    const plan = notePlan(snapshot, { block: refs[0] }, [
      { kind: "keep", source: [refs[0]] },
      {
        kind: "replace",
        source: [refs[1]],
        blocks: [
          {
            type: "table",
            text: "",
            rows: [
              {
                cells: [
                  { blocks: [{ type: "paragraph", text: "Cell" }] },
                  {
                    blocks: [
                      {
                        type: "list-item",
                        text: "Item",
                        list: "l",
                        level: 0,
                        ordered: false,
                      },
                    ],
                  },
                ],
              },
            ],
          } as never,
        ],
      },
      { kind: "keep", source: [refs[2]] },
    ]);
    plan.stories![0].blocks = [{ type: "paragraph", text: "A note." } as never];
    const parsed = parseWordDocumentPlan(JSON.stringify(plan))!;
    expect(parsed).not.toBeNull();
    const ids = [
      ...JSON.stringify(parsed).matchAll(/"id":"(new_block_\d+)"/g),
    ].map((m) => m[1]);
    expect(ids).toEqual([
      "new_block_1",
      "new_block_2",
      "new_block_3",
      "new_block_4",
    ]);
    expect(validateWordDocumentPlan(parsed, snapshot)).toBeNull();
    const doc = parseWordXml(compileWordDocumentPlan(parsed, snapshot));
    expect(doc.getElementsByTagNameNS(W, "tbl")).toHaveLength(1);
    expect(doc.getElementsByTagNameNS(W, "footnoteReference")).toHaveLength(1);
  });
});
