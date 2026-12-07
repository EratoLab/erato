import {
  parseWordDocumentPlan,
  validateWordDocumentPlan,
} from "@erato/frontend/word-review";
import { describe, expect, it } from "vitest";

import {
  packageXml,
  paragraph,
  readySnapshot,
} from "../../../test/mocks/word/authoringFixtures";
import { wordReadableSourceBlock } from "../wordAuthoringReadData";
import {
  guardWordDocumentPlan,
  wordCrossReferenceIssues,
  wordFieldType,
  wordGuardOutcome,
  wordSourceHazards,
} from "../wordWriteGuard";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanBlock,
  WordPlanEntry,
} from "@erato/frontend/word-review";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const WP =
  "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
const A = "http://schemas.openxmlformats.org/drawingml/2006/main";

const field = (instruction: string, result: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const crossReference = `<w:p><w:r><w:t xml:space="preserve">See section </w:t></w:r>${field("REF _Ref101 \\r \\h", "4.2")}<w:r><w:t xml:space="preserve"> for the rollout.</w:t></w:r></w:p>`;
const tableOfContents = `<w:sdt><w:sdtPr><w:docPartObj><w:docPartGallery w:val="Table of Contents"/></w:docPartObj></w:sdtPr><w:sdtContent><w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> TOC \\o "1-3" \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t xml:space="preserve">Rollout </w:t></w:r>${field("PAGEREF _Toc1 \\h", "3")}</w:p><w:p><w:r><w:t xml:space="preserve">Budget </w:t></w:r>${field("PAGEREF _Toc2 \\h", "5")}<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:sdtContent></w:sdt>`;
const pendingInsertion = `<w:p><w:r><w:t xml:space="preserve">Budget is approved</w:t></w:r><w:ins w:id="7" w:author="Reviewer A" w:date="2026-11-01T00:00:00Z"><w:r><w:t xml:space="preserve"> for 2027</w:t></w:r></w:ins></w:p>`;
const lockedControl = `<w:sdt><w:sdtPr><w:alias w:val="Contract number"/><w:lock w:val="sdtContentLocked"/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>C-1042</w:t></w:r></w:p></w:sdtContent></w:sdt>`;

function snapshotOf(...body: string[]): WordAuthoringSnapshot {
  return readySnapshot(packageXml(body.join("")));
}

function planOf(
  snapshot: WordAuthoringSnapshot,
  entries: WordPlanEntry[],
  deleted: WordDocumentPlan["deleted"] = [],
): WordDocumentPlan {
  return {
    version: 1,
    snapshot: snapshot.token,
    readToken: snapshot.readToken!,
    scope: "body",
    entries,
    deleted,
  };
}

const text = (id: string, value: string): WordPlanBlock => ({
  id,
  type: "paragraph",
  text: value,
});

/** A snapshot built by hand for objects the package fixture cannot capture, such as charts. */
function handSnapshot(xml: string, blockText = ""): WordAuthoringSnapshot {
  return {
    token: "snap-hand",
    identity: "doc-hand",
    ooxml: "",
    fingerprint: "",
    blocks: [
      {
        ref: "b1",
        type: "native",
        nativeKind: "image",
        protected: false,
        text: blockText,
        xml: `<w:body xmlns:w="${W}" xmlns:wp="${WP}" xmlns:a="${A}">${xml}</w:body>`,
      },
    ],
    styles: [],
    read: new Set(["b1"]),
    revoked: false,
    used: false,
  };
}

describe("field types", () => {
  it.each([
    ["REF _Ref101 \\h", "REF"],
    [" _Ref101 \\h ", "REF"],
    ["SHAPE \\* MERGEFORMAT", "SHAPE"],
    ["MACROBUTTON Run Click here", "MACROBUTTON"],
    ['TOC \\o "1-3" \\h', "TOC"],
    ['TOC \\h \\c "Figure"', "TOF"],
    ['HYPERLINK "https://example.test"', "HYPERLINK"],
    ["MERGEFIELD Client", "MERGEFIELD"],
    ["= 2 + 2", "="],
    ["SEQ Table \\* ARABIC", "SEQ"],
  ])("reads %s as %s", (instruction, type) => {
    expect(wordFieldType(instruction, new Set(["_ref101"]))).toBe(type);
  });

  it("reads a bare name as a REF only when the document has that bookmark", () => {
    expect(wordFieldType(" _Ref404 \\h ", new Set(["_ref101"]))).toBe(
      "_REF404",
    );
    expect(wordFieldType("CONTROL Forms.CheckBox.1")).toBe("CONTROL");
  });

  it("treats a pending section-property change as a revision", () => {
    const section = `<w:p><w:pPr><w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:sectPrChange w:id="3" w:author="Reviewer A" w:date="2026-11-01T00:00:00Z"><w:sectPr/></w:sectPrChange></w:sectPr></w:pPr></w:p>`;
    expect(
      wordSourceHazards(`<w:body xmlns:w="${W}">${section}</w:body>`, ""),
    ).toEqual([expect.objectContaining({ kind: "revision" })]);
  });
});

describe("the Word write guard", () => {
  it("leaves a plan without guarded content as it is", () => {
    const snapshot = snapshotOf(paragraph("One"), paragraph("Two"));
    const plan = planOf(snapshot, [
      { kind: "keep", source: ["b1"] },
      { kind: "replace", source: ["b2"], blocks: [text("n1", "Three")] },
    ]);
    expect(guardWordDocumentPlan(plan, snapshot)).toEqual({ plan, flags: [] });
  });

  it("flags a paragraph whose cross-reference a replacement would retype, and stages the rest", () => {
    const snapshot = snapshotOf(
      paragraph("Intro"),
      crossReference,
      paragraph("Outro"),
    );
    const plan = planOf(snapshot, [
      { kind: "replace", source: ["b1"], blocks: [text("n1", "Opening")] },
      {
        kind: "replace",
        source: ["b2"],
        blocks: [text("n2", "See section 3.2 for the rollout.")],
      },
      { kind: "keep", source: ["b3"] },
    ]);
    const { plan: staged, flags } = guardWordDocumentPlan(plan, snapshot);
    expect(flags).toEqual([
      {
        kind: "field-result",
        ref: "b2",
        target: "field-1",
        field: "REF",
        excerpt: "4.2",
        proposed: "See section 3.2 for the rollout.",
      },
    ]);
    expect(staged.entries).toEqual([
      plan.entries[0],
      { kind: "keep", source: ["b2"] },
      plan.entries[2],
    ]);
    expect(validateWordDocumentPlan(staged, snapshot)).toBeNull();
    expect(wordGuardOutcome(staged, snapshot, flags)).toBeNull();
  });

  it("drops a typed field result but lets an instruction change through", () => {
    const snapshot = snapshotOf(crossReference);
    const edit = (edits: unknown[]) =>
      planOf(snapshot, [
        {
          kind: "replace",
          source: ["b1"],
          blocks: [
            {
              id: "e1",
              type: "native-edit",
              sourceRef: "b1",
              text: "",
              edits,
            } as WordPlanBlock,
          ],
        },
      ]);
    const typed = guardWordDocumentPlan(
      edit([
        { kind: "field", target: "field-1", operation: "update", text: "3.2" },
      ]),
      snapshot,
    );
    expect(typed.flags).toMatchObject([
      { kind: "field-result", field: "REF", proposed: "3.2" },
    ]);
    expect(typed.plan.entries).toEqual([{ kind: "keep", source: ["b1"] }]);
    // Nothing left to stage is no failed attempt: the receipt says so and lists what was proposed.
    expect(wordGuardOutcome(typed.plan, snapshot, typed.flags)).toMatchObject({
      ok: true,
      result: {
        nothing_to_apply: true,
        flags: [{ kind: "field-result", field: "REF", proposed: "3.2" }],
      },
    });
    const recoded = guardWordDocumentPlan(
      edit([
        {
          kind: "field",
          target: "field-1",
          operation: "update",
          instruction: "REF _Ref102 \\r \\h",
          text: "5.1",
        },
      ]),
      snapshot,
    );
    expect(recoded.flags).toHaveLength(1);
    expect(recoded.plan.entries[0]).toMatchObject({
      kind: "replace",
      blocks: [
        {
          edits: [
            {
              kind: "field",
              target: "field-1",
              operation: "update",
              instruction: "REF _Ref102 \\r \\h",
            },
          ],
        },
      ],
    });
  });

  it("flags a table of contents once, not each of its page references", () => {
    const snapshot = snapshotOf(tableOfContents, paragraph("Body"));
    const plan = planOf(snapshot, [
      {
        kind: "replace",
        source: ["b1"],
        blocks: [text("n1", "Rollout 4"), text("n2", "Budget 6")],
      },
      { kind: "keep", source: ["b2"] },
    ]);
    const { flags, plan: staged } = guardWordDocumentPlan(plan, snapshot);
    expect(flags).toMatchObject([{ kind: "field-result", field: "TOC" }]);
    expect(staged.entries[0]).toEqual({ kind: "keep", source: ["b1"] });
  });

  it("lets a replacement keep a computed field as a field", () => {
    const snapshot = snapshotOf(tableOfContents);
    const plan = planOf(snapshot, [
      {
        kind: "replace",
        source: ["b1"],
        blocks: [
          {
            id: "toc",
            type: "field",
            text: "",
            field: { instruction: 'TOC \\o "1-2" \\h', text: "Contents" },
          },
        ],
      },
    ]);
    expect(guardWordDocumentPlan(plan, snapshot).flags).toEqual([]);
  });

  it("keeps a passage with pending revisions in place, also when the plan deletes it", () => {
    const snapshot = snapshotOf(
      paragraph("Intro"),
      pendingInsertion,
      paragraph("Middle"),
      pendingInsertion,
      paragraph("End"),
    );
    const plan = planOf(
      snapshot,
      [
        { kind: "keep", source: ["b1"] },
        {
          kind: "replace",
          source: ["b2"],
          blocks: [text("n1", "Budget is approved.")],
        },
        { kind: "keep", source: ["b3", "b5"] },
      ],
      [{ source: ["b4"], reason: "Duplicate." }],
    );
    const { flags, plan: staged } = guardWordDocumentPlan(plan, snapshot);
    expect(flags).toMatchObject([
      {
        kind: "revision",
        ref: "b2",
        excerpt: "Budget is approved for 2027",
        proposed: "Budget is approved.",
      },
      { kind: "revision", ref: "b4", change: "delete" },
    ]);
    expect(staged.deleted).toEqual([]);
    expect(staged.entries).toEqual([
      { kind: "keep", source: ["b1"] },
      { kind: "keep", source: ["b2"] },
      { kind: "keep", source: ["b3", "b5"] },
      { kind: "keep", source: ["b4"] },
    ]);
  });

  it("keeps a locked content control unless only its properties change", () => {
    const snapshot = snapshotOf(lockedControl);
    const control = (edit: Record<string, unknown>) =>
      planOf(snapshot, [
        {
          kind: "replace",
          source: ["b1"],
          blocks: [
            {
              id: "e1",
              type: "native-edit",
              sourceRef: "b1",
              text: "",
              edits: [
                {
                  kind: "content-control",
                  target: "control-1",
                  operation: "update",
                  ...edit,
                },
              ],
            },
          ],
        },
      ]);
    expect(
      guardWordDocumentPlan(control({ title: "Contract no." }), snapshot).flags,
    ).toEqual([]);
    expect(
      guardWordDocumentPlan(
        control({ children: [text("c", "C-2001")] }),
        snapshot,
      ).flags,
    ).toMatchObject([
      { kind: "locked-control", target: "control-1", proposed: "C-2001" },
    ]);
    const retyped = planOf(snapshot, [
      { kind: "replace", source: ["b1"], blocks: [text("n1", "C-2001")] },
    ]);
    expect(guardWordDocumentPlan(retyped, snapshot).flags).toMatchObject([
      { kind: "locked-control", excerpt: "Contract number" },
    ]);
  });

  it("flags chart edits and chart-picture alt text that changes figures", () => {
    const chart = handSnapshot(
      `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><wp:docPr id="1" name="Chart 1" descr="Revenue by quarter"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"/></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    );
    const nativeEdit = (snapshot: WordAuthoringSnapshot, edit: object) =>
      planOf(snapshot, [
        {
          kind: "replace",
          source: ["b1"],
          blocks: [
            {
              id: "e1",
              type: "native-edit",
              sourceRef: "b1",
              text: "",
              edits: [edit],
            } as WordPlanBlock,
          ],
        },
      ]);
    expect(
      guardWordDocumentPlan(
        nativeEdit(chart, {
          kind: "drawing",
          target: "drawing-1",
          operation: "update",
          drawing: { alt: "Revenue" },
        }),
        chart,
      ).flags,
    ).toMatchObject([
      { kind: "chart", target: "drawing-1", excerpt: "Revenue by quarter" },
    ]);
    const picture = handSnapshot(
      `<w:p><w:r><w:drawing><wp:inline><wp:extent cx="100" cy="100"/><wp:docPr id="2" name="Picture 2" descr="Q3 revenue 236.1"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><a:blip/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`,
    );
    const alt = (value: string) =>
      guardWordDocumentPlan(
        nativeEdit(picture, {
          kind: "image",
          target: "image-1",
          operation: "update",
          image: { alt: value },
        }),
        picture,
      ).flags;
    expect(alt("Q3 revenue 238.6")).toMatchObject([
      { kind: "chart", target: "image-1", proposed: "Q3 revenue 238.6" },
    ]);
    expect(alt("Revenue 236.1 in Q3")).toEqual([]);
  });

  it("flags a footer whose page number a replacement would type", () => {
    const snapshot = snapshotOf(paragraph("Body"));
    snapshot.stories = [
      {
        id: "s1",
        type: "footer",
        text: "Page 3",
        part: "/word/footer1.xml",
        xml: `<w:ftr xmlns:w="${W}"><w:p><w:r><w:t xml:space="preserve">Page </w:t></w:r>${field("PAGE", "3")}</w:p></w:ftr>`,
      },
    ];
    const plan: WordDocumentPlan = {
      ...planOf(snapshot, [{ kind: "keep", source: ["b1"] }]),
      scope: "document",
      stories: [
        {
          kind: "upsert",
          type: "footer",
          id: "s1",
          blocks: [text("f1", "Page 4")],
        },
      ],
    };
    const { flags, plan: staged } = guardWordDocumentPlan(plan, snapshot);
    expect(flags).toMatchObject([
      {
        kind: "field-result",
        ref: "story_s1",
        field: "PAGE",
        proposed: "Page 4",
      },
    ]);
    expect(staged.stories).toEqual([]);
  });
});

describe("field results kept as fields", () => {
  it("flags the second of two cross-references when the rewrite keeps only one", () => {
    const twoReferences = `<w:p><w:r><w:t xml:space="preserve">See </w:t></w:r>${field("REF _Ref101 \\h", "4.2")}<w:r><w:t xml:space="preserve"> and </w:t></w:r>${field("REF _Ref102 \\h", "5.1")}</w:p>`;
    const snapshot = snapshotOf(twoReferences);
    const { plan, flags } = guardWordDocumentPlan(
      planOf(snapshot, [
        {
          kind: "replace",
          source: ["b1"],
          blocks: [
            {
              id: "n1",
              type: "paragraph",
              text: "See 4.2.",
              runs: [
                { text: "See " },
                { text: "4.2", field: { instruction: "REF _Ref101 \\h" } },
                { text: "." },
              ],
            },
          ],
        },
      ]),
      snapshot,
    );
    expect(flags).toEqual([
      expect.objectContaining({ kind: "field-result", field: "REF" }),
    ]);
    expect(plan.entries).toEqual([{ kind: "keep", source: ["b1"] }]);
  });
});

describe("a field result retyped through a deletion", () => {
  const referencing = `<w:p><w:r><w:t xml:space="preserve">See section </w:t></w:r>${field("REF _Ref101 \\r \\h", "4.2")}<w:r><w:t xml:space="preserve"> on page </w:t></w:r>${field("PAGEREF _Ref101 \\h", "7")}<w:r><w:t xml:space="preserve"> for the rollout.</w:t></w:r></w:p>`;
  const target = `<w:p><w:bookmarkStart w:id="1" w:name="_Ref101"/><w:r><w:t>Rollout</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>`;
  const snapshot = () => snapshotOf(paragraph("Intro"), referencing, target);
  const retyped = "See section 4.2 on page 7 for the full rollout.";

  it("keeps a deleted paragraph whose cross-references a new paragraph types out, and leaves the new one out", () => {
    const s = snapshot();
    const plan = planOf(
      s,
      [
        { kind: "keep", source: ["b1"] },
        {
          kind: "insert",
          contextRefs: ["b1"],
          blocks: [text("n1", retyped)],
        },
        { kind: "keep", source: ["b3"] },
      ],
      [{ source: ["b2"], reason: "Replaced." }],
    );
    expect(validateWordDocumentPlan(plan, s)).toBeNull();
    const { plan: staged, flags } = guardWordDocumentPlan(plan, s);
    expect(flags).toEqual([
      expect.objectContaining({
        kind: "field-result",
        ref: "b2",
        field: "REF",
        excerpt: "4.2",
        proposed: retyped,
      }),
      expect.objectContaining({ kind: "field-result", field: "PAGEREF" }),
    ]);
    expect(staged.deleted).toEqual([]);
    expect(staged.entries).toEqual([
      { kind: "keep", source: ["b1"] },
      { kind: "keep", source: ["b2"] },
      { kind: "keep", source: ["b3"] },
    ]);
    expect(wordGuardOutcome(staged, s, flags)).toMatchObject({
      ok: true,
      result: { nothing_to_apply: true },
    });
  });

  it("leaves out only the retyping paragraph of a replacement and stages the rest", () => {
    const s = snapshot();
    const plan = planOf(
      s,
      [
        {
          kind: "replace",
          source: ["b1"],
          blocks: [text("n1", "Opening"), text("n2", retyped)],
        },
        { kind: "keep", source: ["b3"] },
      ],
      [{ source: ["b2"], reason: "Merged." }],
    );
    const { plan: staged, flags } = guardWordDocumentPlan(plan, s);
    expect(flags.map((f) => f.field)).toEqual(["REF", "PAGEREF"]);
    expect(staged.entries).toEqual([
      {
        kind: "replace",
        source: ["b1"],
        blocks: [text("n1", "Opening")],
      },
      { kind: "keep", source: ["b2"] },
      { kind: "keep", source: ["b3"] },
    ]);
    expect(staged.deleted).toEqual([]);
    expect(validateWordDocumentPlan(staged, s)).toBeNull();
    expect(wordGuardOutcome(staged, s, flags)).toBeNull();
  });

  it("lets a paragraph with cross-references go, and lets new text that keeps them as fields through", () => {
    const s = snapshot();
    const deletion = planOf(
      s,
      [
        { kind: "replace", source: ["b1"], blocks: [text("n1", "Opening")] },
        { kind: "keep", source: ["b3"] },
      ],
      [{ source: ["b2"], reason: "Not needed." }],
    );
    expect(guardWordDocumentPlan(deletion, s)).toEqual({
      plan: deletion,
      flags: [],
    });
    const moved = planOf(
      s,
      [
        { kind: "keep", source: ["b1"] },
        { kind: "keep", source: ["b3"] },
        {
          kind: "insert",
          contextRefs: ["b3"],
          blocks: [
            {
              id: "n1",
              type: "paragraph",
              text: retyped,
              runs: [
                { text: "See section " },
                { text: "4.2", field: { instruction: "REF _Ref101 \\r \\h" } },
                { text: " on page " },
                { text: "7", field: { instruction: "PAGEREF _Ref101 \\h" } },
                { text: " for the full rollout." },
              ],
            },
          ],
        },
      ],
      [{ source: ["b2"], reason: "Moved." }],
    );
    expect(guardWordDocumentPlan(moved, s).flags).toEqual([]);
  });
});

describe("what the read marks as computed", () => {
  it("marks a cross-reference's result read-only and leaves a hyperlink's", () => {
    const s = snapshotOf(
      crossReference,
      `<w:p>${field('HYPERLINK "https://example.test"', "Example")}</w:p>`,
    );
    expect(wordReadableSourceBlock(s.blocks[0]).objects).toEqual([
      expect.objectContaining({
        kind: "field",
        target: "field-1",
        text: "4.2",
        computed: true,
      }),
    ]);
    expect(wordReadableSourceBlock(s.blocks[1]).objects).toEqual([
      expect.not.objectContaining({ computed: true }),
    ]);
    expect(s.blocks[0].objects).toEqual([
      expect.not.objectContaining({ computed: true }),
    ]);
  });
});

describe("cross-reference runs", () => {
  const bookmarked = `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:bookmarkStart w:id="1" w:name="_Toc101"/><w:r><w:t>Rollout</w:t></w:r><w:bookmarkEnd w:id="1"/></w:p>`;
  const withReference = (instruction: string): WordPlanBlock => ({
    id: "n1",
    type: "paragraph",
    text: "See section 3.2 for the rollout.",
    runs: [
      { text: "See section " },
      { text: "3.2", field: { instruction } },
      { text: " for the rollout." },
    ],
  });

  it("lets a paragraph keep its cross-reference as a field while its words change", () => {
    const snapshot = snapshotOf(bookmarked, crossReference);
    const plan = planOf(snapshot, [
      { kind: "keep", source: ["b1"] },
      {
        kind: "replace",
        source: ["b2"],
        blocks: [withReference("REF _Toc101 \\r \\h")],
      },
    ]);
    expect(guardWordDocumentPlan(plan, snapshot).flags).toEqual([]);
    expect(wordCrossReferenceIssues(plan, snapshot)).toEqual([]);
    expect(validateWordDocumentPlan(plan, snapshot)).toBeNull();
  });

  it("refuses a cross-reference to a bookmark nobody has", () => {
    const snapshot = snapshotOf(bookmarked, paragraph("Body"));
    const plan = planOf(snapshot, [
      { kind: "keep", source: ["b1"] },
      {
        kind: "replace",
        source: ["b2"],
        blocks: [withReference("PAGEREF _Ref999 \\h")],
      },
    ]);
    expect(wordCrossReferenceIssues(plan, snapshot)).toEqual([
      expect.objectContaining({
        path: "/entries/1/blocks/0/runs/1/field",
        code: "cross-reference-target",
      }),
    ]);
  });

  it("refuses a cross-reference to a bookmark the same plan deletes", () => {
    const snapshot = snapshotOf(bookmarked, paragraph("Body"));
    const plan = planOf(
      snapshot,
      [
        {
          kind: "replace",
          source: ["b2"],
          blocks: [withReference("REF _Toc101 \\h")],
        },
      ],
      [{ source: ["b1"], reason: "Not needed." }],
    );
    expect(wordCrossReferenceIssues(plan, snapshot)).toEqual([
      expect.objectContaining({ code: "cross-reference-target" }),
    ]);
  });

  it("accepts only REF, PAGEREF and NOTEREF to a bookmark name", () => {
    const parse = (instruction: string) =>
      parseWordDocumentPlan(
        JSON.stringify(
          planOf(snapshotOf(paragraph("Body")), [
            {
              kind: "replace",
              source: ["b1"],
              blocks: [withReference(instruction)],
            },
          ]),
        ),
      );
    expect(parse("NOTEREF _Ref7 \\f \\h")).not.toBeNull();
    expect(parse("REF _Ref7 \\* MERGEFORMAT")).not.toBeNull();
    for (const instruction of [
      'HYPERLINK "https://example.test"',
      "REF",
      "REF _Ref7 { INCLUDETEXT x }",
      'INCLUDETEXT "c:\\\\x.docx"',
    ])
      expect(parse(instruction)).toBeNull();
  });
});
