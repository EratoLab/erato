import {
  parseWordDocumentPlan,
  validateWordDocumentPlan,
} from "@erato/frontend/word-review";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import {
  setWordInPlace,
  setWordWebImport,
} from "../../../test/mocks/word/applyPolicy";
import {
  packageXml,
  paragraph,
  readySnapshot,
  W,
} from "../../../test/mocks/word/authoringFixtures";
import { installWordOoxmlHost } from "../../../test/mocks/word/ooxmlHost";
import {
  captureRealisticSnapshot,
  realisticWordPackageXml,
} from "../../../test/mocks/word/realisticWordFixtures";
import {
  resolveWordActionFacet,
  WORD_AUTHORING_FACET_ID,
} from "../wordActionFacet";
import { applyWordDocumentPlan } from "../wordApplyDocumentPlan";
import { WordDocumentReadSession } from "../wordDocumentReadTool";
import { createWordDocumentSubmissionExecutor } from "../wordDocumentSubmission";
import {
  captureWordAuthoringSnapshot,
  compileWordDocumentPlan,
  verifyWordPlanOutput,
} from "../wordDocumentXml";
import {
  latchWordInPlace,
  resetWordInPlaceLatchForTests,
} from "../wordInPlaceSwitch";
import { noteWordParagraphIds } from "../wordParagraphIds";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
} from "@erato/frontend/word-review";

const context = {
  chatId: "chat-A",
  messageId: "message-A",
  toolCallId: "call-A",
};
const rich =
  '<w:p><w:pPr><w:jc w:val="right"/><w:keepNext/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="123456"/></w:rPr><w:t>18</w:t></w:r></w:p>';
const table = (target = rich) =>
  '<w:tbl><w:tblPr/><w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>' +
  [
    [paragraph("Team"), paragraph("Hours")],
    [paragraph("East"), paragraph("18")],
    [paragraph("West"), target],
  ]
    .map(
      (row) =>
        "<w:tr>" +
        row.map((cell) => "<w:tc><w:tcPr/>" + cell + "</w:tc>").join("") +
        "</w:tr>",
    )
    .join("") +
  "</w:tbl>";
function setup(
  body = paragraph("Quarterly allocation") + table() + paragraph("After"),
) {
  const snapshot = readySnapshot(packageXml(body));
  const session = new WordDocumentReadSession();
  session.activate(snapshot, context);
  const read = (table_cell: Record<string, unknown>, extra = {}) =>
    session.execute(
      {
        snapshot: snapshot.token,
        documentIdentity: snapshot.identity,
        table_cell,
        ...extra,
      },
      context,
    );
  return {
    snapshot,
    session,
    read,
    submit: createWordDocumentSubmissionExecutor(session),
  };
}
async function ready(state: ReturnType<typeof setup>) {
  const response = await state.read({ header: "hours", rowLabel: "west" });
  expect(response).toMatchObject({
    ok: true,
    result: { status: "ready", totalMatches: 1 },
  });
  if (!response.ok) throw new Error(response.error);
  const result = response.result as {
    snapshot: string;
    readToken: string;
    target: Record<string, unknown>;
  };
  return {
    snapshot: result.snapshot,
    readToken: result.readToken,
    table_cell: { ...result.target, text: "21" },
  };
}
async function accepted(state: ReturnType<typeof setup>) {
  const input = await ready(state);
  const result = await state.submit(input, {
    ...context,
    toolCallId: "submit",
  });
  expect(result.ok, JSON.stringify(result)).toBe(true);
  if (!result.ok) throw new Error(result.error);
  const plan = parseWordDocumentPlan(
    JSON.stringify((result.result as { plan: unknown }).plan),
  )!;
  return { plan, input, result };
}
afterEach(() => vi.unstubAllGlobals());
describe("bounded table-cell reads", () => {
  it("authorizes the discovered cell and preserves native properties and all surrounding content", async () => {
    const state = setup();
    const { snapshot } = state;
    const original = snapshot.ooxml;
    const { plan, input, result } = await accepted(state);
    expect(snapshot.read.size).toBe(0);
    expect(snapshot.readToken).toBeUndefined();
    expect(
      validateWordDocumentPlan({ ...plan, readToken: "invented" }, snapshot),
    ).toBe("incomplete");
    expect(validateWordDocumentPlan(plan, snapshot)).toBeNull();
    const compiled = compileWordDocumentPlan(plan, snapshot);
    const output = captureWordAuthoringSnapshot(
      compiled,
      snapshot.identity,
      "Off",
    );
    expect(verifyWordPlanOutput(plan, snapshot, output)).toBe(true);
    expect(output.blocks[0].xml).toBe(snapshot.blocks[0].xml);
    expect(output.blocks[2].xml).toBe(snapshot.blocks[2].xml);
    const cells = new DOMParser()
      .parseFromString(compiled, "application/xml")
      .getElementsByTagNameNS(W, "tc");
    const before = new DOMParser()
      .parseFromString(original, "application/xml")
      .getElementsByTagNameNS(W, "tc");
    for (let n = 0; n < 5; n++)
      expect(cells[n].isEqualNode(before[n])).toBe(true);
    expect(cells[5].textContent).toBe("21");
    for (const property of ["pPr", "rPr", "tcPr"])
      expect(
        cells[5]
          .getElementsByTagNameNS(W, property)[0]
          .isEqualNode(before[5].getElementsByTagNameNS(W, property)[0]),
      ).toBe(true);
    expect(snapshot.ooxml).toBe(original);
    snapshot.used = true;
    expect(
      await state.submit(input, { ...context, toolCallId: "submit" }),
    ).toEqual(result);
    expect(
      (await state.submit(input, { ...context, toolCallId: "new-call" })).ok,
    ).toBe(false);
  });
  it("pages ambiguous candidates without authorization, then resolves by context or exact references", async () => {
    const state = setup(
      Array.from(
        { length: 7 },
        (_, i) => paragraph(`Allocation ${i}`) + table() + paragraph("End"),
      ).join(""),
    );
    const query = { header: "Hours", rowLabel: "West" };
    const ambiguous = await state.read(query);
    expect(ambiguous).toMatchObject({
      ok: true,
      result: { status: "ambiguous", totalMatches: 7, nextOffset: 5 },
    });
    expect(ambiguous).not.toHaveProperty("result.readToken");
    expect(state.snapshot.readScopes?.size).toBe(0);
    const next = await state.read({ ...query, offset: 5 });
    expect(next).toMatchObject({
      ok: true,
      result: { status: "ambiguous", nextOffset: null },
    });
    if (!next.ok) throw new Error(next.error);
    const candidates = (
      next.result as { candidates: Record<string, unknown>[] }
    ).candidates;
    expect(candidates).toHaveLength(2);
    const last = candidates[1];
    expect(
      await state.read({
        sourceRef: last.sourceRef,
        rowIndex: last.rowIndex,
        cellIndex: last.cellIndex,
      }),
    ).toMatchObject({ ok: true, result: { status: "ready" } });
    expect(
      await state.read({ ...query, nearbyText: "Allocation 3" }),
    ).toMatchObject({
      ok: true,
      result: { status: "ready", target: { sourceRef: "b11" } },
    });
    expect(await state.read({ rowLabel: "absent" })).toMatchObject({
      ok: true,
      result: { status: "not-found", totalMatches: 0 },
    });
  });
  // 1000 paragraphs is too slow for the default 5000 ms timeout in CI.
  it.each([10, 100, 500])(
    "keeps initial/tool context bounded with %i unrelated paragraphs",
    async (count) => {
      const state = setup(
        paragraph("Allocation") +
          table() +
          paragraph("End") +
          Array.from({ length: count }, (_, i) =>
            paragraph(`Unrelated private filler ${i}.`),
          ).join(""),
      );
      const facet = resolveWordActionFacet({
        chipEnabled: true,
        documentName: "sample.docx",
        documentIdentity: "doc-A",
        documentArgs: {
          document_text: "Unrelated private filler ".repeat(count),
          heading_outline: "UNSEEN HEADINGS",
          paragraphs_sent: String(count),
          paragraphs_total: String(count),
          truncation_note: "",
        },
        hasContent: true,
        authoring: state.snapshot,
        availableFacetIds: new Set([WORD_AUTHORING_FACET_ID]),
      });
      expect(facet?.args).toMatchObject({
        document_text: "",
        heading_outline: "",
        paragraphs_sent: "0",
        document_snapshot: state.snapshot.token,
      });
      const response = await state.read({ header: "Hours", rowLabel: "West" });
      expect(
        new TextEncoder().encode(JSON.stringify(response)).length,
      ).toBeLessThan(6000);
      expect(JSON.stringify(response)).not.toContain(
        "Unrelated private filler",
      );
      expect(response).not.toHaveProperty("result.blocks");
      expect((await state.submit(await ready(state), context)).ok).toBe(true);
      expect(state.snapshot.read.size).toBe(0);
    },
  );
  it.each(["snapshot", "documentIdentity"])(
    "rejects wrong-document %s without refreshing old references",
    async (field) => {
      const state = setup();
      expect(
        await state.read(
          { header: "Hours", rowLabel: "West" },
          { [field]: "other-document" },
        ),
      ).toMatchObject({
        ok: false,
        validationErrors: [
          { code: "snapshot-mismatch" },
          {
            code: "snapshot-mismatch",
            message: `This request's snapshot and documentIdentity: ${JSON.stringify({ snapshot: state.snapshot.token, documentIdentity: state.snapshot.identity })}`,
          },
        ],
      });
      expect(state.snapshot.readScopes?.size).toBe(0);
    },
  );
  it.each([
    "revoked",
    "used",
    "owner",
    "identity",
    "fingerprint",
    "new-capture",
  ])("rejects stale scoped authorization: %s", async (change) => {
    const state = setup();
    const input = await ready(state);
    if (change === "revoked") state.snapshot.revoked = true;
    if (change === "used") state.snapshot.used = true;
    if (change === "identity") state.snapshot.identity = "other";
    if (change === "fingerprint") state.snapshot.fingerprint += "changed";
    if (change === "new-capture")
      state.session.activate(readySnapshot(state.snapshot.ooxml), context);
    expect(
      (
        await state.submit(input, {
          ...context,
          ...(change === "owner" ? { messageId: "other" } : {}),
        })
      ).ok,
    ).toBe(false);
  });
  it("rejects other targets, full plans, repairs and tampered materialized plans", async () => {
    const state = setup();
    const input = await ready(state);
    for (const patch of [
      { rowIndex: 1 },
      { cellIndex: 0 },
      { sourceRef: "b999" },
      { expectedText: "wrong" },
    ])
      expect(
        await state.submit(
          { ...input, table_cell: { ...input.table_cell, ...patch } },
          { ...context, toolCallId: JSON.stringify(patch) },
        ),
      ).toMatchObject({
        ok: false,
        validationErrors: [{ code: "outside-read-scope" }],
      });
    const { plan } = await accepted(state);
    expect(
      (await state.submit(plan, { ...context, toolCallId: "full" })).ok,
    ).toBe(false);
    expect(
      (
        await state.submit(
          {
            snapshot: input.snapshot,
            readToken: input.readToken,
            draft_id: "invented",
            revision: 1,
            patches: [],
          },
          { ...context, toolCallId: "repair" },
        )
      ).ok,
    ).toBe(false);
    for (const mutate of [
      (p: WordDocumentPlan) => p.entries.reverse(),
      (p: WordDocumentPlan) => p.entries.splice(0, 1),
      (p: WordDocumentPlan) => {
        p.stories = [];
        p.scope = "document";
      },
      (p: WordDocumentPlan) => {
        const e = p.entries[1];
        if (e.kind === "replace" && e.blocks[0].type === "table")
          e.blocks[0].rows[1].cells[1].textEdit = {
            expectedText: "18",
            text: "999",
          };
      },
      (p: WordDocumentPlan) => {
        const e = p.entries[1];
        if (e.kind === "replace" && e.blocks[0].type === "table")
          e.blocks[0].format = { shading: "FFFFFF" };
      },
    ]) {
      const changed = JSON.parse(JSON.stringify(plan)) as WordDocumentPlan;
      mutate(changed);
      expect(validateWordDocumentPlan(changed, state.snapshot)).not.toBeNull();
    }
  });
  it.each([
    paragraph("18") + paragraph("extra"),
    "<w:p><w:hyperlink><w:r><w:t>18</w:t></w:r></w:hyperlink></w:p>",
    "<w:p><w:r><w:t>1</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>8</w:t></w:r></w:p>",
    paragraph("x".repeat(4097)),
  ])(
    "falls back for unsupported cells without granting scope",
    async (target) => {
      const state = setup(
        paragraph("Before") + table(target) + paragraph("After"),
      );
      expect(
        await state.read({ header: "Hours", rowLabel: "West" }),
      ).toMatchObject({
        ok: true,
        result: { status: "unsupported", fallback: "complete-read" },
      });
      expect(state.snapshot.readScopes?.size).toBe(0);
      expect(
        (
          await state.session.execute(
            { snapshot: state.snapshot.token },
            context,
          )
        ).ok,
      ).toBe(true);
      expect(state.snapshot.readToken).toBeTruthy();
      expect(
        (
          await state.submit(
            {
              version: 1,
              snapshot: state.snapshot.token,
              readToken: state.snapshot.readToken,
              scope: "body",
              entries: state.snapshot.blocks.map((b) => ({
                kind: "keep",
                source: [b.ref],
              })),
            },
            context,
          )
        ).ok,
      ).toBe(true);
    },
  );
  it("rejects merged tables and bounds escaped snippets", async () => {
    // A well-formed merge: Team spans the team and site columns of a 3-column grid.
    const merged = table()
      .replace(
        '<w:gridCol w:w="2000"/>',
        '<w:gridCol w:w="1000"/><w:gridCol w:w="1000"/>',
      )
      .replace("<w:tcPr/>", '<w:tcPr><w:gridSpan w:val="2"/></w:tcPr>')
      .replace(
        /(<w:tr><w:tc><w:tcPr\/><w:p><w:r><w:t xml:space="preserve">(?:East|West)<\/w:t><\/w:r><\/w:p><\/w:tc>)/g,
        `$1<w:tc><w:tcPr/>${paragraph("Site")}</w:tc>`,
      );
    expect(merged.match(/<w:tc>/g)).toHaveLength(8);
    const state = setup(paragraph('"'.repeat(1000)) + merged);
    const response = await state.read({ header: "Hours", rowLabel: "West" });
    expect(response).toMatchObject({
      ok: true,
      result: { status: "unsupported" },
    });
    expect(JSON.stringify(response).length).toBeLessThan(6000);
    expect(JSON.stringify(response)).not.toContain("structureJson");
  });
  it("retains live stale-document detection before any Office.js write", async () => {
    const state = setup();
    const { plan } = await accepted(state);
    const insert = vi.fn();
    vi.stubGlobal("Word", {
      run: async (callback: (c: unknown) => Promise<unknown>) =>
        callback({
          document: {
            load: vi.fn(),
            changeTrackingMode: "Off",
            body: {
              getOoxml: () => ({
                value: state.snapshot.ooxml.replace(
                  "After",
                  "Changed outside cell",
                ),
              }),
              insertOoxml: insert,
            },
          },
          sync: async () => {},
        }),
    });
    expect(
      await applyWordDocumentPlan(
        JSON.stringify(plan),
        state.snapshot,
        context.messageId,
      ),
    ).toMatchObject({
      status: "stale",
      diagnostic: { reason: "source-changed" },
    });
    expect(insert).not.toHaveBeenCalled();
  });
});

describe("table-cell edits where the whole-document import needs confirmation", () => {
  beforeEach(() => setWordWebImport("confirm"));
  afterEach(() => {
    resetWordInPlaceLatchForTests();
    noteWordParagraphIds([]);
    window.WORD_IN_PLACE_APPLY = true;
  });

  async function cellEdit(
    profile?: "word-pc-16.0.20326",
    read: "scoped" | "complete" = "scoped",
  ) {
    installWordOoxmlHost(realisticWordPackageXml(), { profile });
    const snapshot = await captureRealisticSnapshot(context.messageId);
    const session = new WordDocumentReadSession();
    session.activate(snapshot, context);
    const scoped = await session.execute(
      {
        snapshot: snapshot.token,
        documentIdentity: snapshot.identity,
        table_cell: { header: "budget", rowLabel: "north" },
      },
      context,
    );
    if (!scoped.ok) throw new Error(scoped.error);
    const { readToken, target } = scoped.result as {
      readToken: string;
      target: Record<string, unknown>;
    };
    if (read === "complete") {
      const complete = await session.execute(
        { snapshot: snapshot.token },
        { ...context, toolCallId: "read-complete" },
      );
      if (!complete.ok) throw new Error(complete.error);
    }
    const submit = () =>
      createWordDocumentSubmissionExecutor(session)(
        {
          snapshot: snapshot.token,
          readToken: read === "complete" ? snapshot.readToken : readToken,
          table_cell: { ...target, text: "43" },
        },
        { ...context, toolCallId: "submit" },
      );
    return { submit, snapshot };
  }

  it("accepts a cell rewrite Word for the web writes in place", async () => {
    const { submit } = await cellEdit();
    expect((await submit()).ok).toBe(true);
  });

  it.each([
    ["latched", () => latchWordInPlace("verify-mismatch")],
    ["no-paragraph-ids", () => noteWordParagraphIds([null])],
  ] as const)(
    "points a scoped cell rewrite to a full plan on Word for the web once in-place writing is %s",
    async (reason, disable) => {
      const { submit } = await cellEdit();
      disable();
      expect(await submit()).toMatchObject({
        ok: false,
        error: "Scoped edit needs a full-document rewrite.",
        validationErrors: [
          {
            path: "",
            code: "in-place-unavailable",
            message: expect.stringMatching(
              new RegExp(
                `because of: ${reason}\\..*complete the full read and resubmit the same table_cell change with its final readToken`,
              ),
            ),
          },
        ],
        submissionFeedback: {
          recovery: "read_current_context",
          terminal: false,
        },
      });
    },
  );

  it.each([
    [
      "the deployment turned the import off",
      () => onTestFinished(setWordWebImport("off")),
    ],
    [
      "the document is too large for a complete read",
      (snapshot: WordAuthoringSnapshot) => {
        snapshot.completeReadIssue = "too-large";
      },
    ],
  ] as const)("tells the user instead where %s", async (_case, restrict) => {
    const { submit, snapshot } = await cellEdit();
    restrict(snapshot);
    latchWordInPlace("verify-mismatch");
    expect(await submit()).toMatchObject({
      ok: false,
      validationErrors: [
        {
          code: "web-needs-whole-document",
          message: expect.stringMatching(
            /because of: latched\..*tell the user that this change needs Word for Windows or Mac\.$/,
          ),
        },
      ],
      submissionFeedback: { recovery: "repair_arguments", terminal: false },
    });
  });

  it("accepts a cell rewrite from the complete read, which Apply then asks to confirm", async () => {
    const { submit, snapshot } = await cellEdit(undefined, "complete");
    latchWordInPlace("verify-mismatch");
    const submitted = await submit();
    if (!submitted.ok) throw new Error(JSON.stringify(submitted));
    const plan = (submitted.result as { plan: unknown }).plan;
    expect(
      await applyWordDocumentPlan(
        JSON.stringify(plan),
        snapshot,
        context.messageId,
      ),
    ).toMatchObject({
      status: "blocked",
      diagnostic: { reason: "import-needs-confirmation" },
    });
  });

  it.each([
    ["with default settings", undefined],
    ["where in-place writing is off, so it takes the import", false],
  ])("accepts it on Word PC %s", async (_case, inPlace) => {
    delete window.WORD_IN_PLACE_APPLY;
    const restore = inPlace === false ? setWordInPlace("pc", false) : () => {};
    try {
      const { submit } = await cellEdit("word-pc-16.0.20326");
      expect((await submit()).ok).toBe(true);
    } finally {
      restore();
    }
  });
});
