import {
  acceptedWordPlanFromHistory,
  acceptedWordPlansFromHistory,
  parseWordDocumentPlan,
  wordPlanContentJson,
} from "@erato/frontend/word-review";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import {
  readySnapshot,
  examplePlan,
  packageXml,
  paragraph,
} from "../../../test/mocks/word/authoringFixtures";
import {
  commentedParagraph,
  withComments,
} from "../../../test/mocks/word/commentFixtures";
import { installWordOoxmlHost } from "../../../test/mocks/word/ooxmlHost";
import {
  captureRealisticSnapshot,
  realisticWordPackageXml,
  statusRewritePlan,
} from "../../../test/mocks/word/realisticWordFixtures";
import { buildWordArtifact } from "../buildWordArtifact";
import { wordAcceptedPlan } from "../wordAcceptedSubmissions";
import { WordDocumentReadSession } from "../wordDocumentReadTool";
import {
  createWordDocumentSubmissionExecutor,
  WORD_SUBMIT_PLAN_TOOL,
} from "../wordDocumentSubmission";
import { captureWordAuthoringSnapshot } from "../wordDocumentXml";

import type {
  ClientToolCallContext,
  ContentPart,
} from "@erato/frontend/library";
import type { WordPlanDiagnostics } from "@erato/frontend/word-review";

const context: ClientToolCallContext = {
  toolCallId: "submit-A",
  messageId: "message-A",
  chatId: "chat-A",
};

async function setup() {
  const session = new WordDocumentReadSession();
  const snapshot = readySnapshot();
  session.activate(snapshot, context);
  await session.execute(
    { snapshot: snapshot.token },
    { ...context, toolCallId: "read-A" },
  );
  const plan = examplePlan(snapshot.token);
  plan.readToken = snapshot.readToken!;
  return {
    session,
    snapshot,
    plan,
    submit: createWordDocumentSubmissionExecutor(session),
  };
}

afterEach(() => vi.unstubAllGlobals());

const reversedKeys = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(reversedKeys)
    : typeof value === "object" && value !== null
      ? Object.fromEntries(
          Object.entries(value)
            .reverse()
            .map(([key, entry]) => [key, reversedKeys(entry)]),
        )
      : value;

describe("structured Word submissions", () => {
  it("keeps the plan the server applies under the text the answer's card reviews it by", async () => {
    const { submit, plan } = await setup();
    const sent = reversedKeys(plan);
    const result = await submit(sent, context);
    expect(result.ok).toBe(true);
    // The stored answer: the model's order live, JSONB's after a refetch.
    const stored = (input: unknown) =>
      acceptedWordPlansFromHistory([
        {
          content_type: "tool_use",
          tool_call_id: "submit-A",
          tool_name: WORD_SUBMIT_PLAN_TOOL,
          status: "success",
          input,
          output: {
            status: "success",
            submission: { status: "accepted" },
            result: result.ok && result.result,
          },
        } as unknown as ContentPart,
      ])[0]?.content;
    const content = wordAcceptedPlan("submit-A")?.content;
    expect(content).toBeDefined();
    expect(stored(sent)).toBe(content);
    expect(stored(plan)).toBe(content);
  });

  it("stages what it may write and flags a retyped cross-reference for the card", async () => {
    const session = new WordDocumentReadSession();
    const field = `<w:p><w:r><w:t xml:space="preserve">See section </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> REF _Ref101 \\r \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>4.2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
    const snapshot = readySnapshot(
      packageXml([paragraph("Intro"), field].join("")),
    );
    session.activate(snapshot, context);
    await session.execute(
      { snapshot: snapshot.token },
      { ...context, toolCallId: "read-A" },
    );
    const submit = createWordDocumentSubmissionExecutor(session);
    const sent = {
      version: 1,
      snapshot: snapshot.token,
      readToken: snapshot.readToken,
      scope: "body",
      entries: [
        {
          kind: "replace",
          source: ["b1"],
          blocks: [{ id: "n1", type: "paragraph", text: "Opening" }],
        },
        {
          kind: "replace",
          source: ["b2"],
          blocks: [{ id: "n2", type: "paragraph", text: "See section 3.2" }],
        },
      ],
    };
    const result = await submit(sent, context);
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const receipt = (result as { result: Record<string, unknown> }).result;
    expect(receipt.flags).toEqual([
      expect.objectContaining({
        kind: "field-result",
        ref: "b2",
        field: "REF",
        proposed: "See section 3.2",
      }),
    ]);
    const [stored] = acceptedWordPlansFromHistory([
      {
        content_type: "tool_use",
        tool_call_id: "submit-A",
        tool_name: WORD_SUBMIT_PLAN_TOOL,
        status: "success",
        input: sent,
        output: {
          status: "success",
          submission: { status: "accepted" },
          result: receipt,
        },
      } as unknown as ContentPart,
    ]);
    expect(stored.plan.entries[1]).toEqual({ kind: "keep", source: ["b2"] });
    expect(stored.flags).toMatchObject([{ kind: "field-result", ref: "b2" }]);
    expect(wordAcceptedPlan("submit-A")?.content).toBe(stored.content);
  });

  it("accepts a change whose every part is flagged as one with nothing to apply, and keeps no plan for it", async () => {
    const session = new WordDocumentReadSession();
    const field = `<w:p><w:r><w:t xml:space="preserve">See section </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> REF _Ref101 \\r \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>4.2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
    const snapshot = readySnapshot(
      packageXml([paragraph("Intro"), field].join("")),
    );
    session.activate(snapshot, context);
    await session.execute(
      { snapshot: snapshot.token },
      { ...context, toolCallId: "read-A" },
    );
    const sent = {
      version: 1,
      snapshot: snapshot.token,
      readToken: snapshot.readToken,
      scope: "body",
      entries: [
        { kind: "keep", source: ["b1"] },
        {
          kind: "replace",
          source: ["b2"],
          blocks: [{ id: "n2", type: "paragraph", text: "See section 3.2" }],
        },
      ],
    };
    const result = await createWordDocumentSubmissionExecutor(session)(sent, {
      ...context,
      toolCallId: "submit-B",
    });
    expect(result).toMatchObject({
      ok: true,
      result: {
        snapshot: snapshot.token,
        nothing_to_apply: true,
        flags: [
          {
            kind: "field-result",
            ref: "b2",
            field: "REF",
            excerpt: "4.2",
            proposed: "See section 3.2",
          },
        ],
      },
    });
    const receipt = (result as { result: Record<string, unknown> }).result;
    // No draft, no plan and no decision card: nothing can be applied by a click.
    expect(receipt).not.toHaveProperty("draft_id");
    expect(receipt).not.toHaveProperty("plan");
    expect(receipt).not.toHaveProperty("approval_preview");
    expect(wordAcceptedPlan("submit-B")).toBeUndefined();
    expect(
      acceptedWordPlansFromHistory([
        {
          content_type: "tool_use",
          tool_call_id: "submit-B",
          tool_name: WORD_SUBMIT_PLAN_TOOL,
          status: "success",
          input: sent,
          output: {
            status: "success",
            submission: { status: "accepted" },
            result: receipt,
          },
        } as unknown as ContentPart,
      ]),
    ).toEqual([]);
  });

  it("flags on Word for the web the fields a deletion leaves stale, as Word there does not update them", async () => {
    vi.stubGlobal("Office", {
      context: { diagnostics: { platform: "OfficeOnline" } },
    });
    const session = new WordDocumentReadSession();
    const field = `<w:p><w:r><w:t xml:space="preserve">See section </w:t></w:r><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> REF _Ref101 \\r \\h </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>4.2</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>`;
    const snapshot = readySnapshot(
      packageXml([paragraph("Intro"), field, paragraph("Outro")].join("")),
    );
    session.activate(snapshot, context);
    await session.execute(
      { snapshot: snapshot.token },
      { ...context, toolCallId: "read-A" },
    );
    const result = await createWordDocumentSubmissionExecutor(session)(
      {
        version: 1,
        snapshot: snapshot.token,
        readToken: snapshot.readToken,
        scope: "body",
        entries: [{ kind: "keep", source: ["b1", "b2"] }],
        deleted: [{ source: ["b3"], reason: "Not needed." }],
      },
      context,
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const receipt = (result as { result: Record<string, unknown> }).result;
    expect(receipt.flags).toEqual([
      {
        kind: "field-update",
        ref: "b2",
        field: "REF",
        excerpt: "See section 4.2",
      },
    ]);
    expect(receipt.plan).toBeUndefined();
  });

  it("stages rewordings on Word for the web and flags an insert it could only write by replacing the document", async () => {
    vi.stubGlobal("Office", {
      context: {
        diagnostics: { platform: "OfficeOnline" },
        requirements: { isSetSupported: () => true },
        document: { getFileAsync: () => {} },
      },
    });
    const session = new WordDocumentReadSession();
    const snapshot = readySnapshot(
      packageXml(
        ["Context", "Pilot in October.", "Review at month end."]
          .map(paragraph)
          .join(""),
      ),
    );
    session.activate(snapshot, context);
    await session.execute(
      { snapshot: snapshot.token },
      { ...context, toolCallId: "read-A" },
    );
    const reword = (ref: string, text: string) => ({
      kind: "replace",
      source: [ref],
      blocks: [{ id: `n-${ref}`, type: "paragraph", text }],
    });
    const result = await createWordDocumentSubmissionExecutor(session)(
      {
        version: 1,
        snapshot: snapshot.token,
        readToken: snapshot.readToken,
        scope: "body",
        entries: [
          reword("b1", "Background"),
          reword("b2", "Pilot in November."),
          {
            kind: "insert",
            contextRefs: ["b2"],
            blocks: [{ id: "new", type: "paragraph", text: "Budget agreed." }],
          },
          reword("b3", "Review every month."),
        ],
        deleted: [],
      },
      context,
    );
    expect(result.ok, JSON.stringify(result)).toBe(true);
    const receipt = (result as { result: Record<string, unknown> }).result;
    expect(receipt.flags).toEqual([
      expect.objectContaining({
        kind: "host-unsupported",
        change: "insert",
        proposed: "Budget agreed.",
      }),
    ]);
    const staged = parseWordDocumentPlan(JSON.stringify(receipt.plan))!;
    expect(staged.entries.map((e) => e.kind)).toEqual([
      "replace",
      "replace",
      "replace",
    ]);
  });

  it("classifies oversized full plans for scoped-read recovery", async () => {
    const { snapshot, submit, plan } = await setup();
    snapshot.completeReadIssue = "too-large";
    expect(await submit(plan, context)).toMatchObject({
      ok: false,
      validationErrors: [{ code: "too-large" }],
      submissionFeedback: { recovery: "read_current_context", terminal: false },
    });
  });

  it("distinguishes stale tokens from a consumed capture", async () => {
    const { snapshot, submit, plan } = await setup();
    expect(await submit({ ...plan, snapshot: "stale" }, context)).toMatchObject(
      {
        ok: false,
        submissionFeedback: {
          recovery: "read_current_context",
          terminal: false,
        },
      },
    );
    snapshot.used = true;
    expect(
      await submit(plan, { ...context, toolCallId: "used-capture" }),
    ).toMatchObject({
      ok: false,
      submissionFeedback: { recovery: "cannot_continue", terminal: true },
    });
  });

  it("stages a deterministic receipt without entering the Word write host", async () => {
    const { submit, snapshot, plan } = await setup();
    const run = vi.fn(() => {
      throw new Error("Submission must not call Office.js");
    });
    vi.stubGlobal("Word", { run });
    const result = await submit(plan, context);
    expect(result).toEqual({
      ok: true,
      result: {
        draft_id: "submit-A",
        snapshot: snapshot.token,
        action: "word.apply_document_plan",
        approval_preview: expect.objectContaining({
          actions: ["word.apply_document_plan"],
        }),
      },
    });
    expect(await submit(plan, context)).toEqual(result);
    expect(snapshot.used).toBe(false);
    expect(run).not.toHaveBeenCalled();
    snapshot.used = true;
    expect(await submit(plan, context)).toEqual(result);
    expect(
      await submit(plan, { ...context, toolCallId: "after-apply" }),
    ).toMatchObject({ ok: false });
  });

  describe("a full plan on Word for the web", () => {
    async function submitLayoutChange() {
      installWordOoxmlHost(realisticWordPackageXml());
      const snapshot = await captureRealisticSnapshot(context.messageId);
      const session = new WordDocumentReadSession();
      session.activate(snapshot, context);
      expect(
        (
          await session.execute(
            { snapshot: snapshot.token },
            { ...context, toolCallId: "read-A" },
          )
        ).ok,
      ).toBe(true);
      const plan = {
        ...statusRewritePlan(snapshot, "Status: revised."),
        readToken: snapshot.readToken!,
        sections: [
          {
            id: "final",
            source: "section-1",
            layout: { orientation: "landscape" as const },
          },
        ],
      };
      return {
        snapshot,
        result: await createWordDocumentSubmissionExecutor(session)(
          plan,
          context,
        ),
      };
    }

    it("flags a layout change it cannot write without the import and stages the rest", async () => {
      const { result } = await submitLayoutChange();
      expect(result).toMatchObject({
        ok: true,
        result: {
          flags: [{ kind: "host-unsupported", ref: "final", change: "layout" }],
          plan: { scope: "body" },
        },
      });
      expect(
        (result as { result: { plan: Record<string, unknown> } }).result.plan
          .sections,
      ).toBeUndefined();
    });

    it("is accepted unchanged where the deployment asks first, leaving the confirmation to the card", async () => {
      window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS = {
        word_apply: { web: { whole_document_import: "confirm" } },
      };
      onTestFinished(() => {
        delete window.MS_OFFICE_ADDIN_DEFAULT_SETTINGS;
      });
      const { snapshot, result } = await submitLayoutChange();
      expect(result).toEqual({
        ok: true,
        result: {
          draft_id: "submit-A",
          snapshot: snapshot.token,
          action: "word.apply_document_plan",
          approval_preview: expect.objectContaining({
            actions: ["word.apply_document_plan"],
          }),
        },
      });
      vi.stubGlobal("Office", {
        context: { diagnostics: { platform: "OfficeOnline" } },
      });
      const body = await setup();
      expect((await body.submit(body.plan, context)).ok).toBe(true);
    });
  });

  it("corrects a bad style using the parser's path, then accepts the same draft", async () => {
    const { submit, plan } = await setup();
    const entry = plan.entries[1];
    if (entry.kind !== "replace") throw new Error("fixture");
    entry.blocks[0].styleRef = "invented-style";
    const failed = await submit(plan, context);
    expect(failed).toMatchObject({
      ok: false,
      validationErrors: [
        { path: "/entries/1/blocks/0/styleRef", code: "paragraph-style" },
      ],
    });
    expect(JSON.stringify(failed)).not.toContain(entry.blocks[0].text);
    entry.blocks[0].styleRef = "Normal";
    expect(
      await submit(plan, { ...context, toolCallId: "corrected" }),
    ).toMatchObject({ ok: true });
  });

  it("pinpoints source indexes on a new table and accepts a corrected table", async () => {
    const { submit, snapshot } = await setup();
    const table = {
      id: "table",
      type: "table",
      format: { width: "auto" },
      rows: [
        {
          sourceIndex: 0,
          cells: [
            { blocks: [{ id: "cell", type: "paragraph", text: "Summary" }] },
          ],
        },
      ],
    };
    const plan = {
      version: 1,
      snapshot: snapshot.token,
      readToken: snapshot.readToken,
      scope: "body",
      entries: [
        {
          kind: "replace",
          source: snapshot.blocks.map((b) => b.ref),
          blocks: [table],
        },
      ],
    };
    const failed = await submit(plan, context);
    expect(failed).toMatchObject({
      ok: false,
      validationErrors: [
        { path: "/entries/0/blocks/0/rows/0", code: "table-row" },
      ],
    });
    const { sourceIndex: _, ...newRow } = table.rows[0];
    const corrected = {
      ...plan,
      entries: [{ ...plan.entries[0], blocks: [{ ...table, rows: [newRow] }] }],
    };
    expect(
      await submit(corrected, { ...context, toolCallId: "corrected-table" }),
    ).toMatchObject({ ok: true });
    expect(parseWordDocumentPlan(JSON.stringify(corrected))?.deleted).toEqual(
      [],
    );
    expect(corrected).not.toHaveProperty("deleted");
  });

  it("does not turn omitted deleted into an implicit deletion", async () => {
    const { submit, plan } = await setup();
    const { deleted: _, ...incomplete } = plan;
    expect(await submit(incomplete, context)).toMatchObject({
      ok: false,
      validationErrors: [{ path: "/entries", code: "source-coverage" }],
    });
  });

  it("pinpoints nested duplicate output IDs", async () => {
    const { submit, plan } = await setup();
    plan.entries.push({
      kind: "insert",
      blocks: [
        {
          id: "table",
          type: "table",
          text: "",
          rows: [
            {
              cells: [
                {
                  blocks: [{ id: "n1", type: "paragraph", text: "Duplicate" }],
                },
              ],
            },
          ],
        },
      ],
    });
    expect(await submit(plan, context)).toMatchObject({
      ok: false,
      validationErrors: [
        {
          path: "/entries/5/blocks/0/rows/0/cells/0/blocks/0/id",
          code: "duplicate-id",
        },
      ],
    });
  });

  it("rejects malformed arguments and reports the nested run location", async () => {
    const { submit, plan } = await setup();
    expect(await submit("not a plan", context)).toMatchObject({ ok: false });
    const entry = plan.entries[1];
    if (entry.kind !== "replace") throw new Error("fixture");
    entry.blocks[0].runs = [{ text: "different" }];
    expect(await submit(plan, context)).toMatchObject({
      ok: false,
      validationErrors: [
        { path: "/entries/1/blocks/0/runs", code: "runs-shape" },
      ],
    });
  });

  it("requires the originating chat, message, completed read, and active snapshot", async () => {
    const { session, snapshot, submit, plan } = await setup();
    for (const wrong of [
      { ...context, messageId: "different" },
      { ...context, chatId: "different" },
    ])
      expect(await submit(plan, wrong)).toMatchObject({
        ok: false,
        validationErrors: [{ code: "wrong-request" }],
      });
    snapshot.read.delete("b1");
    expect(await submit(plan, context)).toMatchObject({
      ok: false,
      validationErrors: [{ code: "incomplete-read" }],
    });
    snapshot.read.add("b1");
    snapshot.used = true;
    expect(await submit(plan, context)).toMatchObject({
      ok: false,
      validationErrors: [{ code: "expired" }],
    });
    snapshot.used = false;
    session.clear();
    expect(await submit(plan, context)).toMatchObject({ ok: false });
  });

  it("does not stage a cancelled submission", async () => {
    const { submit, plan } = await setup();
    expect(
      await submit(plan, { ...context, signal: AbortSignal.abort() }),
    ).toMatchObject({ ok: false });
  });

  it("checks compilation before accepting structurally valid duplicate bookmarks", async () => {
    const { submit, plan } = await setup();
    plan.entries.push({
      kind: "insert",
      blocks: [1, 2].map((i) => ({
        id: `bookmark-${i}`,
        type: "bookmark",
        text: "",
        bookmark: {
          name: "Repeated",
          children: [{ id: `child-${i}`, type: "paragraph", text: "Content" }],
        },
      })),
    });
    expect(await submit(plan, context)).toMatchObject({
      ok: false,
      validationErrors: [
        {
          code: "compile-plan",
          message:
            "Bookmark names must be unique across the resulting document.",
        },
      ],
    });
  });

  it("recovers the accepted card from persisted input and receipt without another proposal", async () => {
    const { submit, plan } = await setup();
    const result = await submit(plan, context);
    if (!result.ok) throw new Error("Expected accepted fixture");
    const part = {
      content_type: "tool_use",
      tool_name: WORD_SUBMIT_PLAN_TOOL,
      tool_call_id: context.toolCallId,
      input: plan,
      status: "success",
      output: {
        status: "success",
        result: result.result,
        submission: { status: "accepted", attempts_remaining: 0 },
      },
    } as unknown as Extract<ContentPart, { content_type: "tool_use" }>;
    const withPart = (overrides: Record<string, unknown>): ContentPart => ({
      ...part,
      ...overrides,
    });
    const content = JSON.parse(JSON.stringify([part])) as ContentPart[];
    const artifact = buildWordArtifact({
      facetId: "word_document_authoring",
      clientActionInfo: {
        clientActions: ["word.apply_document_plan"],
      },
      content,
      messageId: "message-A",
      capture: undefined,
    });
    expect(artifact?.submittedCard).toMatchObject({
      toolCallId: "submit-A",
      language: "erato-word-document-plan",
      content: wordPlanContentJson(plan),
    });
    expect(artifact?.proposedClientAction).toBe("word.apply_document_plan");
    expect(artifact?.isFreshCompletion).toBeUndefined();
    expect(artifact?.itemIdentity).toBeUndefined();
    expect(
      acceptedWordPlanFromHistory([withPart({ status: "error" })]),
    ).toBeUndefined();
    expect(
      acceptedWordPlanFromHistory([
        withPart({ output: { status: "success", result: result.result } }),
      ]),
    ).toBeUndefined();
    expect(
      acceptedWordPlanFromHistory([
        withPart({
          output: {
            status: "success",
            result: { ...(result.result as object), draft_id: "other" },
            submission: { status: "accepted" },
          },
        }),
      ]),
    ).toBeUndefined();
    expect(acceptedWordPlanFromHistory([part, part])).toBeUndefined();
    expect(
      buildWordArtifact({
        facetId: "word_document_authoring",
        clientActionInfo: {
          clientActions: ["word.apply_edits"],
        },
        content,
        messageId: "message-A",
        capture: undefined,
      })?.submittedCard,
    ).toBeUndefined();
  });
});

describe("Word draft repairs", () => {
  async function rejected() {
    const fixture = await setup();
    const { deleted: _, ...incomplete } = fixture.plan;
    const failure = await fixture.submit(incomplete, context);
    if (failure.ok || !failure.submissionFeedback?.draft)
      throw new Error("Expected repair handle");
    return {
      ...fixture,
      incomplete,
      failure,
      repair: {
        snapshot: fixture.snapshot.token,
        readToken: fixture.snapshot.readToken,
        draft_id: failure.submissionFeedback.draft.id,
        revision: failure.submissionFeedback.draft.revision,
        patches: [{ op: "add", path: "/deleted", value: fixture.plan.deleted }],
      },
    };
  }

  it("names omitted refs without echoing the document or proposal", async () => {
    const { failure } = await rejected();
    expect(failure.validationErrors).toEqual([
      {
        path: "/entries",
        code: "source-coverage",
        message: expect.stringContaining("Unaccounted body sources: b3."),
      },
    ]);
    expect(JSON.stringify(failure)).not.toContain("Two regions.");
  });

  it("identifies both occurrences of a duplicated captured reference", async () => {
    const { submit, plan } = await setup();
    plan.entries.push({ kind: "keep", source: ["b1"] });
    const result = await submit(plan, context);
    expect(result).toMatchObject({
      ok: false,
      validationErrors: [
        {
          path: "/entries/5/source/0",
          code: "source-ownership",
          message: expect.stringContaining(
            "b1 is already consumed at /entries/2/source/0",
          ),
        },
      ],
    });
  });

  it("accepts a small repair and restores the complete review plan after session cleanup", async () => {
    const { submit, session, plan, repair } = await rejected();
    expect(JSON.stringify(repair).length).toBeLessThan(
      JSON.stringify(plan).length,
    );
    const repairContext = { ...context, toolCallId: "repair" };
    const accepted = await submit(repair, repairContext);
    expect(accepted).toMatchObject({
      ok: true,
      result: { draft_id: "repair", plan },
    });
    expect(await submit(repair, repairContext)).toEqual(accepted);
    if (!accepted.ok) throw new Error("Expected accepted repair");
    const content = JSON.parse(
      JSON.stringify([
        {
          content_type: "tool_use",
          tool_name: WORD_SUBMIT_PLAN_TOOL,
          tool_call_id: "repair",
          input: repair,
          status: "success",
          output: {
            status: "success",
            result: accepted.result,
            submission: { status: "accepted", attempts_remaining: 0 },
          },
        },
      ]),
    ) as ContentPart[];
    session.clear();
    expect(acceptedWordPlanFromHistory(content)).toMatchObject({
      toolCallId: "repair",
      content: wordPlanContentJson(plan),
    });
    const artifact = buildWordArtifact({
      facetId: "word_document_authoring",
      clientActionInfo: {
        clientActions: ["word.apply_document_plan"],
      },
      content,
      messageId: context.messageId,
      capture: undefined,
    });
    expect(artifact?.submittedCard?.content).toBe(wordPlanContentJson(plan));
    const output = (
      content[0] as Extract<ContentPart, { content_type: "tool_use" }>
    ).output as unknown as { result: { plan?: unknown } };
    delete output.result.plan;
    expect(acceptedWordPlanFromHistory(content)).toBeUndefined();
  });

  it("distinguishes transport redelivery from a new unchanged proposal", async () => {
    const { submit, incomplete, failure } = await rejected();
    expect(await submit(incomplete, context)).toEqual(failure);
    const reordered = Object.fromEntries(Object.entries(incomplete).reverse());
    expect(
      await submit(reordered, { ...context, toolCallId: "repeated" }),
    ).toMatchObject({
      ok: false,
      submissionFeedback: { terminal: true, draft: { revision: 1 } },
      validationErrors: [{ code: "no-progress" }, { code: "source-coverage" }],
    });
  });

  it("coalesces simultaneous delivery of the same rejected submission", async () => {
    const { submit, plan } = await setup();
    const { deleted: _, ...incomplete } = plan;
    const [first, duplicate] = await Promise.all([
      submit(incomplete, context),
      submit(incomplete, context),
    ]);
    expect(duplicate).toEqual(first);
    expect(first).toMatchObject({
      ok: false,
      submissionFeedback: { terminal: false, draft: { revision: 1 } },
    });
  });

  it("advances changed rejected drafts once and rejects stale repairs", async () => {
    const { submit, repair } = await rejected();
    const changed = {
      ...repair,
      patches: [
        {
          op: "replace",
          path: "/entries/1/blocks/0/styleRef",
          value: "unknown",
        },
      ],
    };
    // add creates a previously absent property; replace requires it to exist.
    changed.patches[0].op = "add";
    const next = await submit(changed, { ...context, toolCallId: "change" });
    expect(next).toMatchObject({
      ok: false,
      submissionFeedback: { draft: { revision: 2 }, terminal: false },
    });
    expect(await submit(changed, { ...context, toolCallId: "change" })).toEqual(
      next,
    );
    expect(
      await submit(repair, { ...context, toolCallId: "stale" }),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "draft-revision" }],
    });
    expect(
      await submit(
        {
          ...repair,
          revision: 2,
          patches: [
            { op: "remove", path: "/entries/1/blocks/0/styleRef" },
            ...repair.patches,
          ],
        },
        { ...context, toolCallId: "fixed" },
      ),
    ).toMatchObject({ ok: true });
  });

  it("applies malformed patch batches atomically", async () => {
    const { submit, repair, plan } = await rejected();
    const bad = {
      ...repair,
      patches: [
        { op: "remove", path: "/entries/0" },
        { op: "remove", path: "/entries/999" },
      ],
    };
    const failed = await submit(bad, { ...context, toolCallId: "bad-patch" });
    expect(failed).toMatchObject({
      ok: false,
      validationErrors: [{ path: "/patches/1", code: "repair-patch" }],
    });
    expect(
      await submit(repair, { ...context, toolCallId: "fixed" }),
    ).toMatchObject({ ok: true, result: { plan } });
    expect(await submit(bad, { ...context, toolCallId: "bad-patch" })).toEqual(
      failed,
    );
  });

  it("binds repairs to their original chat, message, snapshot and completed read", async () => {
    const { submit, session, repair } = await rejected();
    for (const wrong of [
      { ...context, chatId: "other" },
      { ...context, messageId: "other" },
    ])
      expect(await submit(repair, wrong)).toMatchObject({ ok: false });
    expect(
      await submit(
        { ...repair, snapshot: "other" },
        { ...context, toolCallId: "wrong" },
      ),
    ).toMatchObject({ ok: false });
    expect(
      await submit(
        { ...repair, readToken: "other" },
        { ...context, toolCallId: "wrong-token" },
      ),
    ).toMatchObject({ ok: false });
    session.clear();
    expect(
      await submit(repair, { ...context, toolCallId: "expired" }),
    ).toMatchObject({ ok: false });
  });

  it("does not retain a cancelled proposal or reuse a call ID with different arguments", async () => {
    const { submit, incomplete, repair } = await rejected();
    expect(await submit(repair, context)).toMatchObject({
      ok: false,
      validationErrors: [{ code: "call-conflict" }],
    });
    const controller = new AbortController();
    const pending = submit(incomplete, {
      ...context,
      toolCallId: "cancelled",
      signal: controller.signal,
    });
    controller.abort();
    expect(await pending).toMatchObject({
      ok: false,
      error: "Document submission stopped.",
    });
    expect(
      await submit(repair, { ...context, toolCallId: "still-current" }),
    ).toMatchObject({ ok: true });
  });
});

describe("comment stories in plans", () => {
  async function commentedSetup() {
    const session = new WordDocumentReadSession();
    const snapshot = captureWordAuthoringSnapshot(
      withComments(
        packageXml(
          commentedParagraph("Keep ", "this", " text", ["0"]) +
            paragraph("Other"),
        ),
        [
          {
            id: "0",
            author: "Maya Krüger",
            date: "2026-09-08T10:15:30Z",
            text: "Why?",
            paraId: "1A2B3C4D",
            durableId: "0BC0FFEE",
          },
        ],
      ),
      "doc-A",
      "Off",
      true,
    );
    session.activate(snapshot, context);
    await session.execute(
      { snapshot: snapshot.token },
      { ...context, toolCallId: "read-A" },
    );
    const comment = snapshot.stories!.find((s) => s.type === "comment")!;
    const plan = {
      version: 1,
      snapshot: snapshot.token,
      readToken: snapshot.readToken!,
      scope: "document",
      entries: [{ kind: "keep", source: snapshot.blocks.map((b) => b.ref) }],
      deleted: [],
      stories: [
        {
          kind: "upsert",
          type: "comment",
          id: comment.id,
          author: "Erato",
          blocks: [{ id: "c1", type: "paragraph", text: "Edited" }],
        },
      ],
    };
    return {
      snapshot,
      plan,
      submit: createWordDocumentSubmissionExecutor(session),
    };
  }

  it("names the comment route before any other story or scope problem", () => {
    for (const scope of ["body", "document"]) {
      const issues: WordPlanDiagnostics = [];
      expect(
        parseWordDocumentPlan(
          JSON.stringify({
            version: 1,
            snapshot: "s",
            readToken: "r",
            scope,
            entries: [{ kind: "keep", source: ["b1"] }],
            stories: [
              { kind: "upsert", type: "footnote", id: "n", blocks: [] },
              { kind: "delete", type: "comment", id: "comment-4" },
            ],
          }),
          issues,
        ),
      ).toBeNull();
      expect(issues).toEqual([
        {
          path: "/stories/1/type",
          code: "comment-story-route",
          message: expect.stringContaining("comment actions"),
        },
      ]);
    }
  });

  it("rejects a comment story as repairable, then accepts the repair that drops it", async () => {
    const { plan, submit, snapshot } = await commentedSetup();
    const failure = await submit(plan, context);
    expect(failure).toMatchObject({
      ok: false,
      validationErrors: [
        { path: "/stories/0/type", code: "comment-story-route" },
      ],
      submissionFeedback: { recovery: "repair_arguments", terminal: false },
    });
    if (failure.ok || !failure.submissionFeedback?.draft)
      throw new Error("Expected repair handle");
    const repaired = await submit(
      {
        snapshot: snapshot.token,
        readToken: snapshot.readToken,
        draft_id: failure.submissionFeedback.draft.id,
        revision: failure.submissionFeedback.draft.revision,
        patches: [{ op: "remove", path: "/stories" }],
      },
      { ...context, toolCallId: "repair" },
    );
    expect(repaired).toMatchObject({ ok: true });
    const { stories: _, ...withoutStories } = plan;
    expect(
      (repaired as { result: { plan: unknown } }).result.plan,
    ).toMatchObject(withoutStories);
  });
});
