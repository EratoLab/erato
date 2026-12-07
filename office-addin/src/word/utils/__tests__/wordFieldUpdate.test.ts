import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  heading,
  packageXml,
  paragraph,
  readySnapshot,
} from "../../../test/mocks/word/authoringFixtures";
import {
  editWordPackage,
  installWordOoxmlHost,
} from "../../../test/mocks/word/ooxmlHost";
import {
  captureRealisticSnapshot,
  realisticWordPackageXml,
} from "../../../test/mocks/word/realisticWordFixtures";
import {
  applyWordDocumentPlan,
  revertWordDocumentPlan,
} from "../wordApplyDocumentPlan";
import {
  updateWordStructureFields,
  wordPlanStaleFields,
  wordPlanStaleFieldTypes,
  wordTocListsHeadings,
} from "../wordFieldUpdate";
import {
  ALL_WORD_IN_PLACE_CAPABILITIES,
  setWordInPlaceCapabilitiesForTests,
} from "../wordInPlaceCapabilities";
import { resetWordInPlaceLatchForTests } from "../wordInPlaceSwitch";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanEntry,
} from "@erato/frontend/word-review";

const W = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const field = (instruction: string, result: string) =>
  `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${instruction} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>${result}</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const crossReference = `<w:p><w:r><w:t xml:space="preserve">See section </w:t></w:r>${field("REF _Ref101 \\r \\h", "4.2")}</w:p>`;

function planOf(
  snapshot: WordAuthoringSnapshot,
  entries: WordPlanEntry[],
  deleted: WordDocumentPlan["deleted"] = [],
): WordDocumentPlan {
  return {
    version: 1,
    snapshot: snapshot.token,
    readToken: snapshot.readToken ?? "read-proof",
    scope: "body",
    entries,
    deleted,
  };
}

afterEach(() => {
  resetWordInPlaceLatchForTests();
  setWordInPlaceCapabilitiesForTests(undefined);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("which fields a plan leaves stale", () => {
  const snapshot = () =>
    readySnapshot(
      packageXml(
        [paragraph("Intro"), crossReference, paragraph("Outro")].join(""),
      ),
    );

  it("names none for a rewrite of plain paragraphs", () => {
    const s = snapshot();
    expect(
      wordPlanStaleFieldTypes(
        planOf(s, [
          {
            kind: "replace",
            source: ["b1"],
            blocks: [{ id: "n1", type: "paragraph", text: "Opening" }],
          },
          { kind: "keep", source: ["b2", "b3"] },
        ]),
        s,
      ),
    ).toEqual([]);
  });

  it("names the document's reference fields after a delete or a move", () => {
    const s = snapshot();
    expect(
      wordPlanStaleFieldTypes(
        planOf(
          s,
          [{ kind: "keep", source: ["b1", "b2"] }],
          [{ source: ["b3"], reason: "Not needed." }],
        ),
        s,
      ),
    ).toEqual(["REF"]);
    expect(
      wordPlanStaleFieldTypes(
        planOf(s, [
          { kind: "keep", source: ["b3"] },
          { kind: "keep", source: ["b1", "b2"] },
        ]),
        s,
      ),
    ).toEqual(["REF"]);
  });

  it("names a field the plan adds, also in a document without fields", () => {
    const s = readySnapshot(packageXml(paragraph("Intro")));
    expect(
      wordPlanStaleFieldTypes(
        planOf(s, [
          { kind: "keep", source: ["b1"] },
          {
            kind: "insert",
            blocks: [
              {
                id: "f1",
                type: "field",
                text: "",
                field: { instruction: "SEQ Table \\* ARABIC", text: "1" },
              },
            ],
          },
        ]),
        s,
      ),
    ).toEqual(["SEQ"]);
  });
});

describe("which edits count as structural", () => {
  const table = `<w:tbl><w:tr><w:tc><w:p><w:r><w:t>Q1</w:t></w:r></w:p></w:tc></w:tr></w:tbl>`;

  it("names none for a one-cell edit of a table in a document with a cross-reference", () => {
    const s = readySnapshot(packageXml([crossReference, table].join("")));
    const ref = s.blocks[1].ref;
    expect(s.blocks[1].type).toBe("native");
    expect(
      wordPlanStaleFieldTypes(
        planOf(s, [
          { kind: "keep", source: [s.blocks[0].ref] },
          {
            kind: "replace",
            source: [ref],
            blocks: [
              {
                id: "t1",
                type: "table",
                text: "",
                sourceRef: ref,
                rows: [
                  {
                    sourceIndex: 0,
                    cells: [
                      {
                        sourceIndex: 0,
                        blocks: [{ id: "c", type: "paragraph", text: "Q2" }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ]),
        s,
      ),
    ).toEqual([]);
  });

  it("names the document's fields when a heading is retitled, not when it is kept", () => {
    const s = readySnapshot(
      packageXml([heading("Rollout"), crossReference].join("")),
    );
    const retitle = (text: string) =>
      wordPlanStaleFieldTypes(
        planOf(s, [
          {
            kind: "replace",
            source: ["b1"],
            blocks: [{ id: "h", type: "heading", text, level: 1 }],
          },
          { kind: "keep", source: ["b2"] },
        ]),
        s,
      );
    expect(retitle("Rollout plan")).toEqual(["REF"]);
    expect(retitle("Rollout")).toEqual([]);
  });

  it("names the references when a bookmark's text changes in place", () => {
    const s = readySnapshot(
      packageXml(
        [
          `<w:p><w:bookmarkStart w:id="7" w:name="_Ref500"/><w:r><w:t>Pilot rollout plan</w:t></w:r><w:bookmarkEnd w:id="7"/></w:p>`,
          `<w:p><w:r><w:t xml:space="preserve">As set out in </w:t></w:r>${field("REF _Ref500 \\h", "Pilot rollout plan")}</w:p>`,
        ].join(""),
      ),
    );
    expect(
      wordPlanStaleFieldTypes(
        planOf(s, [
          {
            kind: "replace",
            source: ["b1"],
            blocks: [
              {
                id: "b1",
                type: "native-edit",
                sourceRef: "b1",
                text: "",
                edits: [
                  {
                    kind: "bookmark",
                    target: "bookmark-1",
                    operation: "update",
                    text: "Regional rollout plan",
                  },
                ],
              },
            ],
          },
          { kind: "keep", source: ["b2"] },
        ]),
        s,
      ),
    ).toEqual(["REF"]);
  });

  it("names a cross-reference a footnote adds as one the update cannot reach", () => {
    const s = readySnapshot(packageXml(paragraph("Intro")));
    expect(
      wordPlanStaleFields(
        {
          ...planOf(s, [{ kind: "keep", source: ["b1"] }]),
          scope: "document",
          stories: [
            {
              kind: "upsert",
              type: "footnote",
              id: "n1",
              anchor: { block: "b1" },
              blocks: [
                {
                  id: "f",
                  type: "paragraph",
                  text: "See 1",
                  runs: [
                    { text: "See " },
                    { text: "1", field: { instruction: "REF _Ref101 \\h" } },
                  ],
                },
              ],
            },
          ],
        },
        s,
      ),
    ).toEqual({ types: ["REF"], inStories: ["REF"] });
  });
});

describe("table of contents check", () => {
  const headings = [
    { text: "Rollout", level: 1 },
    { text: "Budget", level: 2 },
    { text: "Annex detail", level: 4 },
  ];

  it("passes when every heading in its levels is listed in order", () => {
    expect(
      wordTocListsHeadings("Rollout\t3\nBudget\t5\n", headings, [1, 3]),
    ).toBe(true);
  });

  it("fails when a heading is missing or out of order", () => {
    expect(wordTocListsHeadings("Rollout\t3\n", headings, [1, 3])).toBe(false);
    expect(
      wordTocListsHeadings("Budget\t5\nRollout\t3\n", headings, [1, 3]),
    ).toBe(false);
  });

  it("fails when an entry of a deleted heading is left, and allows a numbered entry", () => {
    expect(
      wordTocListsHeadings("Rollout\t3\nRisks\t4\nBudget\t5", headings, [1, 3]),
    ).toBe(false);
    expect(
      wordTocListsHeadings(
        "1\tRollout\t3\r1.1\tBudget\tiv\r",
        headings,
        [1, 3],
      ),
    ).toBe(true);
  });
});

/** A Word host with fields, bookmarks, tables of contents and headings only. */
function fakeWord({
  fields,
  headings = [],
  bookmarks = ["_Ref101", "_Ref1"],
  failSync = false,
  failAfterUpdate = false,
}: {
  fields: { type: string; code: string; result: string }[];
  headings?: { text: string; outlineLevel: number }[];
  bookmarks?: string[];
  failSync?: boolean;
  failAfterUpdate?: boolean;
}) {
  const updated: string[] = [];
  const pageNumbers = vi.fn();
  const fieldLoads = vi.fn();
  let requested = false;
  const items = fields.map((f) => ({
    type: f.type,
    code: f.code,
    result: { load: vi.fn(), text: f.result },
    updateResult: () => {
      requested = true;
      updated.push(f.code);
    },
  }));
  const context = {
    document: {
      body: {
        fields: { load: fieldLoads, items },
        getRange: () => ({ getBookmarks: () => ({ value: bookmarks }) }),
        paragraphs: { load: vi.fn(), items: headings },
      },
      tablesOfContents: {
        load: vi.fn(),
        items: items
          .filter((f) => f.type === "TOC")
          .map(() => ({ updatePageNumbers: pageNumbers })),
      },
    },
    sync: vi.fn(() =>
      failSync || (failAfterUpdate && requested)
        ? Promise.reject(new Error("GeneralException"))
        : Promise.resolve(),
    ),
  };
  vi.stubGlobal("Word", {
    run: (callback: (c: typeof context) => Promise<unknown>) =>
      callback(context),
  });
  return { updated, pageNumbers, fieldLoads };
}

function officeOn(platform: string, sets: string[] = ["WordApi 1.5"]) {
  vi.stubGlobal("Office", {
    context: {
      diagnostics: { host: "Word", platform },
      requirements: {
        isSetSupported: (name: string, version: string) =>
          sets.includes(`${name} ${version}`),
      },
    },
  });
}

describe("updating structure fields", () => {
  it("updates reference fields and a table of contents, and checks the table lists the headings", async () => {
    officeOn("PC", ["WordApi 1.5", "WordApiDesktop 1.4"]);
    const word = fakeWord({
      fields: [
        {
          type: "TOC",
          code: ' TOC \\o "1-2" \\h ',
          result: "Rollout\t3\nBudget\t5",
        },
        { type: "Ref", code: " REF _Ref101 \\r \\h ", result: "3.2" },
        { type: "Date", code: " DATE ", result: "7 December" },
      ],
      headings: [
        { text: "Rollout", outlineLevel: 1 },
        { text: "Budget", outlineLevel: 2 },
        { text: "Body text", outlineLevel: 10 },
      ],
    });
    expect(await updateWordStructureFields(["TOC", "REF"])).toEqual({
      updated: 2,
      stale: [],
      tableOfContents: "rebuilt",
      writes: 3,
    });
    expect(word.updated).toEqual([
      ' TOC \\o "1-2" \\h ',
      " REF _Ref101 \\r \\h ",
    ]);
    expect(word.pageNumbers).toHaveBeenCalledTimes(1);
    expect(word.fieldLoads).toHaveBeenCalledTimes(2);
  });

  it("updates only the types the plan left stale", async () => {
    officeOn("PC");
    const word = fakeWord({
      fields: [
        { type: "Ref", code: " REF _Ref101 \\h ", result: "3" },
        { type: "Seq", code: " SEQ Table ", result: "1" },
      ],
    });
    expect(await updateWordStructureFields(["SEQ"])).toEqual({
      updated: 1,
      stale: [],
      writes: 1,
    });
    expect(word.updated).toEqual([" SEQ Table "]);
  });

  it("leaves a cross-reference to a missing bookmark as it is, and a type without a body field to the user", async () => {
    officeOn("PC");
    const word = fakeWord({
      fields: [
        { type: "Ref", code: " REF _Ref404 \\h ", result: "2.1" },
        { type: "PageRef", code: " PAGEREF _Ref101 ", result: "7" },
      ],
    });
    expect(
      await updateWordStructureFields(["REF", "PAGEREF", "STYLEREF"]),
    ).toEqual({ updated: 1, stale: ["REF", "STYLEREF"], writes: 1 });
    expect(word.updated).toEqual([" PAGEREF _Ref101 "]);
  });

  it("counts an update Word took before failing, so the caller fingerprints the document again", async () => {
    officeOn("PC");
    fakeWord({
      fields: [{ type: "Ref", code: " REF _Ref101 ", result: "3" }],
      failAfterUpdate: true,
    });
    expect(await updateWordStructureFields(["REF"])).toEqual({
      updated: 1,
      stale: ["REF"],
      writes: 1,
    });
  });

  it("cannot vouch for several tables of contents or one built from styles or a bookmark", async () => {
    officeOn("PC");
    const headings = [{ text: "Rollout", outlineLevel: 1 }];
    fakeWord({
      fields: [
        { type: "TOC", code: ' TOC \\t "Annex,1" ', result: "Rollout\t3" },
      ],
      headings,
    });
    expect(await updateWordStructureFields(["TOC"])).toMatchObject({
      updated: 1,
      stale: ["TOC"],
      tableOfContents: "unverified",
    });
    fakeWord({
      fields: [
        { type: "TOC", code: " TOC ", result: "Rollout\t3" },
        { type: "TOC", code: " TOC ", result: "Rollout\t3" },
      ],
      headings,
    });
    expect(await updateWordStructureFields(["TOC"])).toMatchObject({
      tableOfContents: "unverified",
    });
  });

  it("leaves a table of contents that still misses a heading to the user", async () => {
    officeOn("Mac", ["WordApi 1.5"]);
    const word = fakeWord({
      fields: [{ type: "TOC", code: ' TOC \\o "1-3" ', result: "Rollout\t3" }],
      headings: [
        { text: "Rollout", outlineLevel: 1 },
        { text: "New heading", outlineLevel: 1 },
      ],
    });
    expect(await updateWordStructureFields(["TOC"])).toEqual({
      updated: 1,
      stale: ["TOC"],
      tableOfContents: "not-rebuilt",
      writes: 1,
    });
    expect(word.pageNumbers).not.toHaveBeenCalled();
  });

  it("leaves every field to the user on the web, without WordApi 1.5 or when Word refuses", async () => {
    const fields = [{ type: "Ref", code: " REF _Ref1 ", result: "1" }];
    officeOn("OfficeOnline");
    let word = fakeWord({ fields });
    expect(await updateWordStructureFields(["REF", "SEQ"])).toEqual({
      updated: 0,
      stale: ["REF", "SEQ"],
    });
    expect(word.updated).toEqual([]);
    officeOn("PC", []);
    word = fakeWord({ fields });
    expect((await updateWordStructureFields(["REF"])).stale).toEqual(["REF"]);
    expect(word.updated).toEqual([]);
    officeOn("PC");
    fakeWord({ fields, failSync: true });
    expect(await updateWordStructureFields(["REF"])).toEqual({
      updated: 0,
      stale: ["REF"],
    });
  });
});

describe("field updates around Apply and Revert", { timeout: 30_000 }, () => {
  beforeEach(() =>
    setWordInPlaceCapabilitiesForTests(ALL_WORD_IN_PLACE_CAPABILITIES),
  );

  /** The realistic document with a closing cross-reference whose result Word recomputes. */
  function install(result: { value: string }) {
    const xml = editWordPackage(realisticWordPackageXml(), (doc) => {
      const body = doc.getElementsByTagNameNS(W, "body")[0];
      const target = body.getElementsByTagNameNS(W, "p")[0];
      for (const name of ["bookmarkStart", "bookmarkEnd"]) {
        const mark = doc.createElementNS(W, `w:${name}`);
        mark.setAttributeNS(W, "w:id", "901");
        if (name === "bookmarkStart")
          mark.setAttributeNS(W, "w:name", "_Ref101");
        target.append(mark);
      }
      const reference = new DOMParser().parseFromString(
        `<w:body xmlns:w="${W}">${crossReference}</w:body>`,
        "application/xml",
      ).documentElement.firstElementChild!;
      body.insertBefore(
        doc.importNode(reference, true),
        body.getElementsByTagNameNS(W, "sectPr")[0] ?? null,
      );
    });
    return installWordOoxmlHost(xml, {
      profile: "word-pc-16.0.20326",
      fieldResult: () => result.value,
    });
  }

  const deleting = (snapshot: WordAuthoringSnapshot, prefix: string) => {
    const target = snapshot.blocks.find((b) => b.text.startsWith(prefix))!;
    return planOf(
      snapshot,
      snapshot.blocks
        .filter((b) => b !== target)
        .map((b) => ({ kind: "keep", source: [b.ref] })),
      [{ source: [target.ref], reason: "Not needed." }],
    );
  };

  it("updates the reference after an in-place delete, and Revert still undoes the write", async () => {
    const result = { value: "3.2" };
    const host = install(result);
    const snapshot = await captureRealisticSnapshot();
    const applied = await applyWordDocumentPlan(
      JSON.stringify(deleting(snapshot, "Open questions")),
      snapshot,
      snapshot.ownerMessageId,
    );
    expect(applied.status).toBe("applied");
    expect(applied.outcome).toMatchObject({
      route: "in-place",
      fields: { updated: 1, stale: [] },
    });
    expect(host.ooxml()).toContain("<w:t>3.2</w:t>");
    result.value = "4.2";
    const reverted = await revertWordDocumentPlan(
      applied.before!,
      applied.afterFingerprint!,
    );
    expect(reverted.status).toBe("reverted");
    expect(reverted.outcome?.fields).toMatchObject({ updated: 1 });
    expect(host.ooxml()).toContain("Open questions");
    expect(host.ooxml()).toContain("<w:t>4.2</w:t>");
  });

  it("updates the reference after a move through the import, and Revert restores the original", async () => {
    const result = { value: "2.1" };
    const host = install(result);
    const snapshot = await captureRealisticSnapshot();
    const [first, ...rest] = snapshot.blocks;
    const moved = rest.findIndex((b) => b.text.startsWith("Open questions"));
    const order = [...rest.slice(0, moved), first, ...rest.slice(moved)];
    const applied = await applyWordDocumentPlan(
      JSON.stringify(
        planOf(
          snapshot,
          order.map((b) => ({ kind: "keep", source: [b.ref] })),
        ),
      ),
      snapshot,
      snapshot.ownerMessageId,
    );
    expect(applied.status).toBe("applied");
    expect(applied.outcome).toMatchObject({
      route: "import",
      fields: { updated: 1, stale: [] },
    });
    expect(host.ooxml()).toContain("<w:t>2.1</w:t>");
    const reverted = await revertWordDocumentPlan(
      applied.before!,
      applied.afterFingerprint!,
    );
    expect(reverted.status).toBe("reverted");
    expect(host.ooxml()).toContain("<w:t>4.2</w:t>");
  });

  it("writes a cross-reference as a field and lets Word fill in its result", async () => {
    const host = install({ value: "3.2" });
    const snapshot = await captureRealisticSnapshot();
    const status = snapshot.blocks.find((b) => b.text.startsWith("Status"))!;
    const applied = await applyWordDocumentPlan(
      JSON.stringify(
        planOf(
          snapshot,
          snapshot.blocks.map((b) =>
            b === status
              ? {
                  kind: "replace",
                  source: [b.ref],
                  blocks: [
                    {
                      id: "s",
                      type: "paragraph",
                      text: "Status: see section 0.",
                      runs: [
                        { text: "Status: see section " },
                        {
                          text: "0",
                          field: { instruction: "REF _Ref101 \\r \\h" },
                        },
                        { text: "." },
                      ],
                    },
                  ],
                }
              : { kind: "keep", source: [b.ref] },
          ),
        ),
      ),
      snapshot,
      snapshot.ownerMessageId,
    );
    expect(applied.status).toBe("applied");
    expect(applied.outcome).toMatchObject({
      route: "import",
      fields: { updated: 2, stale: [] },
    });
    const body = new DOMParser().parseFromString(
      host.ooxml(),
      "application/xml",
    );
    const written = Array.from(body.getElementsByTagNameNS(W, "p")).find((p) =>
      p.textContent?.startsWith("Status: see section"),
    )!;
    expect(written.textContent).toBe(
      "Status: see section  REF _Ref101 \\r \\h 3.2.",
    );
  });

  it("does not touch fields after a rewrite of plain paragraphs", async () => {
    const host = install({ value: "9.9" });
    const snapshot = await captureRealisticSnapshot();
    const status = snapshot.blocks.find((b) => b.text.startsWith("Status"))!;
    const applied = await applyWordDocumentPlan(
      JSON.stringify(
        planOf(
          snapshot,
          snapshot.blocks.map((b) =>
            b === status
              ? {
                  kind: "replace",
                  source: [b.ref],
                  blocks: [
                    { id: "s", type: "paragraph", text: "Status: on track." },
                  ],
                }
              : { kind: "keep", source: [b.ref] },
          ),
        ),
      ),
      snapshot,
      snapshot.ownerMessageId,
    );
    expect(applied.status).toBe("applied");
    expect(applied.outcome?.fields).toBeUndefined();
    expect(host.ooxml()).toContain("<w:t>4.2</w:t>");
  });
});
