import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createWordApplyRevisionChangesExecutor,
  createWordReadRevisionsExecutor,
  createWordSubmitRevisionChangesExecutor,
  forgetWordRevisionState,
  WORD_REVIEW_REVISIONS_ACTION,
  wordRevisionsSupported,
  wordTrackedFieldHangs,
} from "../wordRevisionTools";

import type { WordDocumentReadSession } from "../wordDocumentReadTool";
import type { WordWriteBridge } from "../wordWriteBridge";
import type { ClientToolCallContext } from "@erato/frontend/library";

interface FakeChange {
  author: string;
  date: string;
  text: string;
  type: string;
  para: string;
  /** Word refuses to load the type of any change while a move is listed. */
  move?: boolean;
  /** Word takes the accept or reject without deciding the change. */
  stuck?: boolean;
}

/** A Word body with tracked changes; accept and reject remove a change, as Word does. */
function fakeWord(
  initial: FakeChange[],
  options: {
    paragraphIds?: boolean;
    footnoteChanges?: number;
    headerChanges?: number;
    /** The OOXML Body.getOoxml returns for the body and for every note, header and footer. */
    bodyOoxml?: string;
    storyOoxml?: string;
  } = {},
) {
  let changes = [...initial];
  const calls: string[] = [];
  let bodyOoxml = options.bodyOoxml ?? packageOf("");
  /** Reads, kept apart from `calls`, which lists the syncs and the decisions. */
  const reads: string[] = [];
  const ooxml = (xml: () => string) => () => {
    reads.push("getOoxml");
    return {
      get value() {
        return xml();
      },
    };
  };
  let pending: (() => void)[] = [];
  const queue = (run: () => void) => pending.push(run);
  const paragraphs = [...new Set(initial.map((c) => c.para))].sort();
  const paragraphId = (para: string) =>
    options.paragraphIds === false ? null : para;
  const decide = (change: FakeChange, action: string) => () => {
    calls.push(`${action}:${change.text}@${change.para}`);
    if (!change.stuck) changes = changes.filter((c) => c !== change);
  };
  const collection = () => {
    const snapshot = [...changes];
    let typeLoaded = false;
    return {
      load: (props: string) => {
        if (!props.includes("type")) return;
        if (snapshot.some((c) => c.move))
          queue(() => {
            throw new Error("GeneralException");
          });
        else typeLoaded = true;
      },
      get items() {
        return snapshot.map((change) => ({
          author: change.author,
          date: change.date,
          text: change.text,
          get type() {
            if (!typeLoaded) throw new Error("PropertyNotLoaded");
            return change.type;
          },
          getRange: () => ({
            paragraphs: {
              getFirstOrNullObject: () => ({
                load: () => {},
                isNullObject: false,
                uniqueLocalId: paragraphId(change.para),
              }),
            },
          }),
          accept: () => queue(decide(change, "accept")),
          reject: () => queue(decide(change, "reject")),
        }));
      },
      acceptAll: () =>
        queue(() => {
          calls.push("acceptAll");
          changes = [];
        }),
      rejectAll: () =>
        queue(() => {
          calls.push("rejectAll");
          changes = [];
        }),
    };
  };
  const otherStory = (count: number) => ({
    getOoxml: ooxml(() => options.storyOoxml ?? packageOf("")),
    getTrackedChanges: () => ({
      load: () => {},
      items: Array.from({ length: count }, (_, i) => ({
        author: REVIEWER_B,
        date: "9",
        text: `note ${i}`,
      })),
    }),
  });
  const context = {
    document: {
      body: {
        getOoxml: ooxml(() => bodyOoxml),
        getTrackedChanges: () => {
          reads.push("getTrackedChanges");
          return collection();
        },
        paragraphs: {
          load: () => {},
          items: paragraphs.map((id) => ({ uniqueLocalId: paragraphId(id) })),
        },
        footnotes: {
          load: () => {},
          items: options.footnoteChanges
            ? [{ body: otherStory(options.footnoteChanges) }]
            : [],
        },
        endnotes: { load: () => {}, items: [] },
      },
      sections: {
        load: () => {},
        // Both sections show the first one's header, as a linked header does.
        items: [1, 2].map(() => ({
          getHeader: () => otherStory(options.headerChanges ?? 0),
          getFooter: () => otherStory(0),
        })),
      },
    },
    sync: () => {
      const run = pending;
      pending = [];
      calls.push("sync");
      try {
        run.forEach((step) => step());
      } catch (error) {
        return Promise.reject(error);
      }
      return Promise.resolve();
    },
  };
  vi.stubGlobal("Word", {
    run: (callback: (c: typeof context) => Promise<unknown>) =>
      callback(context),
  });
  return {
    calls,
    remaining: () => changes.map((c) => c.text),
    remainingAt: () => changes.map((c) => `${c.text}@${c.para}`),
    add: (change: FakeChange) => changes.push(change),
    remove: (text: string) =>
      (changes = changes.filter((c) => c.text !== text)),
    setBodyOoxml: (xml: string) => (bodyOoxml = xml),
    reads,
  };
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const packageOf = (body: string) =>
  `<pkg:package xmlns:pkg="http://schemas.microsoft.com/office/2006/xmlPackage"><pkg:part pkg:name="/word/document.xml"><pkg:xmlData><w:document xmlns:w="${W_NS}"><w:body>${body}</w:body></w:document></pkg:xmlData></pkg:part></pkg:package>`;
const mark = (type: string) =>
  `<w:r><w:fldChar w:fldCharType="${type}"/></w:r>`;
const code = `<w:r><w:instrText xml:space="preserve"> REF _Ref7 \\r \\h </w:instrText></w:r>`;
const ins = (inner: string) =>
  `<w:ins w:id="10" w:author="Reviewer A" w:date="2026-01-01T00:00:00Z">${inner}</w:ins>`;
const del = (inner: string) =>
  `<w:del w:id="11" w:author="Reviewer A" w:date="2026-01-01T00:00:00Z">${inner}</w:del>`;
const result = `<w:r><w:t>1</w:t></w:r>`;
/** The shape office-js #7085 reports: a REF whose separator, result and end sit in an insertion. */
const hangingField = packageOf(
  `<w:p>${mark("begin")}${code}${ins(`${mark("separate")}${result}${mark("end")}`)}</w:p>`,
);

function onMac() {
  vi.stubGlobal("Office", {
    context: {
      diagnostics: { host: "Word", platform: "Mac" },
      requirements: { isSetSupported: () => true },
    },
  });
}

const REVIEWER_A = "Reviewer A";
const REVIEWER_B = "Reviewer B";
const changes: FakeChange[] = [
  {
    author: REVIEWER_A,
    date: "1",
    text: " for 2027",
    type: "Added",
    para: "p1",
  },
  {
    author: REVIEWER_B,
    date: "2",
    text: "draft ",
    type: "Deleted",
    para: "p2",
  },
  {
    author: REVIEWER_A,
    date: "3",
    text: "Budget",
    type: "Formatted",
    para: "p3",
  },
];

function bridge(identity = "doc-A"): () => WordWriteBridge {
  let busy = false;
  return () =>
    ({
      documentIdentity: () => identity,
      beginOperation: () => (busy ? false : (busy = true)),
      endOperation: () => {
        busy = false;
      },
    }) as unknown as WordWriteBridge;
}

const context = (toolCallId: string): ClientToolCallContext => ({
  toolCallId,
  messageId: "message-A",
  chatId: "chat-A",
});

beforeEach(() => {
  vi.stubGlobal("Office", {
    context: {
      diagnostics: { host: "Word", platform: "PC" },
      requirements: { isSetSupported: () => true },
    },
  });
});

afterEach(() => {
  forgetWordRevisionState();
  window.sessionStorage.clear();
  window.localStorage.clear();
  vi.unstubAllGlobals();
});

async function readAndPropose(proposal: Record<string, unknown>) {
  const read = await createWordReadRevisionsExecutor(bridge())(
    {},
    context("read-1"),
  );
  const token = (read as { result: { token: string } }).result.token;
  const submitted = await createWordSubmitRevisionChangesExecutor()(
    { token, ...proposal },
    context("submit-1"),
  );
  return { read, token, submitted };
}

const apply = (identity = "doc-A", callId = "apply-1") =>
  createWordApplyRevisionChangesExecutor({
    bridge: bridge(identity),
    readEnabled: () => false,
  })({ proposal_call_id: "submit-1" }, context(callId));

describe("reading tracked changes", () => {
  it("lists every change with an id, its type, author and paragraph number", async () => {
    fakeWord(changes);
    const read = await createWordReadRevisionsExecutor(bridge())(
      { paragraphs: { from: 2, through: 3 } },
      context("read-1"),
    );
    expect(read).toMatchObject({
      ok: true,
      result: {
        total: 3,
        revisions: [
          {
            id: "rev-2",
            type: "Deleted",
            author: REVIEWER_B,
            text: "draft ",
            para: 2,
          },
          { id: "rev-3", type: "Formatted", author: REVIEWER_A, para: 3 },
        ],
      },
    });
  });

  it("reads Unknown for the type when Word refuses it, as it does on a move", async () => {
    fakeWord([...changes.slice(0, 2), { ...changes[2], move: true }]);
    const read = await createWordReadRevisionsExecutor(bridge())(
      {},
      context("read-1"),
    );
    expect(
      (
        read as { result: { revisions: { type: string }[] } }
      ).result.revisions.map((r) => r.type),
    ).toEqual(["Unknown", "Unknown", "Unknown"]);
  });

  it("is unavailable without WordApi 1.6 or with in-place writing switched off", async () => {
    fakeWord(changes);
    vi.stubGlobal("Office", {
      context: {
        diagnostics: { host: "Word", platform: "PC" },
        requirements: { isSetSupported: () => false },
      },
    });
    expect(
      await createWordReadRevisionsExecutor(bridge())({}, context("read-1")),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revisions-unavailable" }],
    });
  });
});

describe("proposing to accept or reject", () => {
  it("names on the decision card how many changes it accepts and which", async () => {
    fakeWord(changes);
    const { submitted } = await readAndPropose({
      action: "accept",
      revisions: ["rev-1", "rev-2"],
    });
    expect(submitted).toMatchObject({
      ok: true,
      result: {
        draft_id: "submit-1",
        count: 2,
        status: "awaiting_user",
        approval_preview: {
          summary:
            "Accept 2 tracked changes: inserted “for 2027” (Reviewer A); deleted “draft” (Reviewer B)",
          actions: [WORD_REVIEW_REVISIONS_ACTION],
          decide_on_screen: false,
        },
      },
    });
  });

  it("refuses an unknown token or id and more than one way to name the changes", async () => {
    fakeWord(changes);
    const { token } = await readAndPropose({ action: "accept", all: true });
    const submit = createWordSubmitRevisionChangesExecutor();
    expect(
      await submit(
        { token: "other", action: "accept", all: true },
        context("submit-2"),
      ),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revision-token" }],
    });
    expect(
      await submit(
        { token, action: "reject", revisions: ["rev-9"] },
        context("submit-3"),
      ),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revision-unknown", path: "/revisions/0" }],
    });
    expect(
      await submit(
        { token, action: "reject", all: true, revisions: ["rev-1"] },
        context("submit-4"),
      ),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revision-shape" }],
    });
    expect(
      await submit(
        { token, action: "reject", paragraphs: { from: 7 } },
        context("submit-5"),
      ),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revision-none" }],
    });
  });
});

describe("accepting and rejecting", () => {
  it("rejects the named changes one per sync and reports them changed", async () => {
    const word = fakeWord(changes);
    await readAndPropose({
      action: "reject",
      paragraphs: { from: 1, through: 2 },
    });
    const result = await apply();
    expect(result).toEqual({
      ok: true,
      result: {
        status: "applied",
        verified: true,
        changed: ["rev-1", "rev-2"],
        left_out: [],
        undo_steps: 2,
      },
    });
    expect(word.remaining()).toEqual(["Budget"]);
    const writes = word.calls.filter((c) => c !== "sync");
    expect(writes).toEqual(["reject: for 2027@p1", "reject:draft @p2"]);
    expect(word.calls.indexOf("reject:draft @p2")).toBeGreaterThan(
      word.calls.indexOf("reject: for 2027@p1") + 1,
    );
  });

  it("leaves out a change someone else decided meanwhile, and never writes twice for one call", async () => {
    const word = fakeWord(changes);
    await readAndPropose({ action: "accept", revisions: ["rev-1", "rev-3"] });
    word.remove("Budget");
    const first = await apply();
    expect(first).toMatchObject({
      result: {
        status: "partial",
        changed: ["rev-1"],
        left_out: ["rev-3"],
        undo_steps: 1,
      },
    });
    const again = await apply();
    expect(again).toEqual(first);
    expect(word.calls.filter((c) => c.startsWith("accept"))).toHaveLength(1);
  });

  it("accepts all only while the document holds exactly the changes the user saw", async () => {
    const word = fakeWord(changes);
    await readAndPropose({ action: "accept", all: true });
    word.add({
      author: REVIEWER_B,
      date: "4",
      text: "late",
      type: "Added",
      para: "p3",
    });
    expect(await apply()).toMatchObject({
      result: { status: "stale", reason: "document_changed" },
    });
    expect(word.calls).not.toContain("acceptAll");
    word.remove("late");
    expect(await apply("doc-A", "apply-2")).toMatchObject({
      result: {
        status: "applied",
        changed: ["rev-1", "rev-2", "rev-3"],
        undo_steps: 1,
      },
    });
    expect(word.remaining()).toEqual([]);
  });

  it("does nothing when another document is open", async () => {
    const word = fakeWord(changes);
    await readAndPropose({ action: "accept", all: true });
    expect(await apply("doc-B")).toMatchObject({
      result: { status: "unavailable", reason: "other_document" },
    });
    expect(word.remaining()).toHaveLength(3);
  });
});

describe("identical changes and moves", () => {
  const comma = (para: string): FakeChange => ({
    author: REVIEWER_A,
    date: "5",
    text: ",",
    type: "Deleted",
    para,
  });

  it("rejects the named one of two identical deletions and leaves the other", async () => {
    const word = fakeWord([comma("p1"), comma("p2")]);
    await readAndPropose({ action: "reject", revisions: ["rev-2"] });
    expect(await apply()).toMatchObject({
      result: { status: "applied", changed: ["rev-2"], left_out: [] },
    });
    expect(word.remainingAt()).toEqual([",@p1"]);
  });

  it("decides both of two identical changes when both are named, in any order", async () => {
    const word = fakeWord([comma("p1"), comma("p2")]);
    await readAndPropose({ action: "accept", revisions: ["rev-2", "rev-1"] });
    expect(await apply()).toMatchObject({
      result: { status: "applied", changed: ["rev-2", "rev-1"] },
    });
    expect(word.remaining()).toEqual([]);
  });

  it("leaves out a change whose identical twin came or went since the read", async () => {
    const word = fakeWord([comma("p1"), comma("p2"), changes[0]]);
    await readAndPropose({ action: "reject", revisions: ["rev-2", "rev-3"] });
    word.add(comma("p3"));
    expect(await apply()).toMatchObject({
      result: { status: "partial", changed: ["rev-3"], left_out: ["rev-2"] },
    });
    expect(word.remainingAt()).toEqual([",@p1", ",@p2", ",@p3"]);
  });

  it("decides a change named after a move once the move is gone and Word reads real types again", async () => {
    const word = fakeWord([
      { ...changes[2], move: true },
      changes[0],
      changes[1],
    ]);
    await readAndPropose({ action: "accept", revisions: ["rev-1", "rev-2"] });
    expect(await apply()).toMatchObject({
      result: { status: "applied", changed: ["rev-1", "rev-2"] },
    });
    expect(word.remaining()).toEqual(["draft "]);
  });

  it("never reports done a change Word kept after the accept", async () => {
    const word = fakeWord([{ ...changes[0], stuck: true }, changes[1]]);
    await readAndPropose({ action: "accept", revisions: ["rev-1", "rev-2"] });
    expect(await apply()).toMatchObject({
      result: { status: "partial", changed: ["rev-2"], left_out: ["rev-1"] },
    });
    expect(word.remaining()).toEqual([" for 2027"]);
  });
});

describe("where the body is not everything", () => {
  it("names no paragraphs and refuses a paragraph range when Word gives no paragraph IDs", async () => {
    fakeWord(changes, { paragraphIds: false });
    expect(
      await createWordReadRevisionsExecutor(bridge())(
        { paragraphs: { from: 1 } },
        context("read-1"),
      ),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revision-paragraphs-unavailable" }],
    });
    const { read, submitted } = await readAndPropose({
      action: "accept",
      paragraphs: { from: 1, through: 3 },
    });
    expect(
      (read as { result: { revisions: { para?: number }[] } }).result.revisions
        .map((r) => r.para)
        .every((para) => para === undefined),
    ).toBe(true);
    expect(submitted).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revision-paragraphs-unavailable" }],
    });
  });

  it("counts the changes in notes, headers and footers that accept all leaves pending", async () => {
    fakeWord(changes, { footnoteChanges: 2, headerChanges: 1 });
    const { read, submitted } = await readAndPropose({
      action: "accept",
      all: true,
    });
    expect(read).toMatchObject({ result: { total: 3, outside_body: 3 } });
    expect(submitted).toMatchObject({
      result: {
        outside_body: 3,
        approval_preview: {
          summary: expect.stringContaining(
            "(3 changes in notes, headers or footers are not included.)",
          ),
        },
      },
    });
    expect(await apply()).toMatchObject({
      result: { status: "applied", outside_body: 3 },
    });
  });

  it("is unavailable on Word for the web until its Undo is probed", async () => {
    fakeWord(changes);
    vi.stubGlobal("Office", {
      context: {
        diagnostics: { host: "Word", platform: "OfficeOnline" },
        requirements: { isSetSupported: () => true },
      },
    });
    expect(
      await createWordReadRevisionsExecutor(bridge())({}, context("read-1")),
    ).toMatchObject({
      ok: false,
      validationErrors: [{ code: "revisions-unavailable" }],
    });
  });

  it("is offered only on Word for Windows and Mac, never on the web or iPad, whose Undo is unmeasured", () => {
    const on = (platform: string) => {
      vi.stubGlobal("Office", {
        context: {
          diagnostics: { host: "Word", platform },
          requirements: { isSetSupported: () => true },
        },
      });
      return wordRevisionsSupported();
    };
    expect(["PC", "Mac", "OfficeOnline", "iOS", "Android"].map(on)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
  });

  it("refuses a read token once a decision of the same answer changed the list", async () => {
    fakeWord(changes);
    const { token } = await readAndPropose({
      action: "reject",
      revisions: ["rev-1"],
    });
    expect(await apply()).toMatchObject({ result: { status: "applied" } });
    for (const proposal of [{ revisions: ["rev-2"] }, { all: true }])
      expect(
        await createWordSubmitRevisionChangesExecutor()(
          { token, action: "reject", ...proposal },
          context("submit-2"),
        ),
      ).toMatchObject({
        ok: false,
        validationErrors: [{ code: "revision-token", path: "/token" }],
        submissionFeedback: { recovery: "read_current_context" },
      });
    const again = await createWordReadRevisionsExecutor(bridge())(
      {},
      context("read-2"),
    );
    const fresh = (again as { result: { token: string } }).result.token;
    expect(
      await createWordSubmitRevisionChangesExecutor()(
        { token: fresh, action: "reject", revisions: ["rev-1"] },
        context("submit-3"),
      ),
    ).toMatchObject({ ok: true });
  });

  it("voids the answer's document copy after a decision, so a later plan reads again", async () => {
    fakeWord(changes);
    await readAndPropose({ action: "accept", revisions: ["rev-1"] });
    const session = {
      holdsCopyFor: vi.fn(() => true),
      reserveSuccessor: vi.fn(() => "copy-2"),
    };
    const result = await createWordApplyRevisionChangesExecutor({
      session: session as unknown as WordDocumentReadSession,
      readEnabled: () => true,
      bridge: bridge(),
    })({ proposal_call_id: "submit-1" }, context("apply-1"));
    expect(result).toMatchObject({
      result: { status: "applied", snapshot: "copy-2" },
    });
    expect(session.reserveSuccessor).toHaveBeenCalledWith({
      chatId: "chat-A",
      messageId: "message-A",
      identity: "doc-A",
    });
  });
});

describe("the Word for Mac hang (office-js #7085)", () => {
  it.each([
    ["separator, result and end in an insertion", hangingField, true],
    [
      "only the end in an insertion",
      packageOf(
        `<w:p>${mark("begin")}${code}${mark("separate")}${result}${ins(mark("end"))}</w:p>`,
      ),
      true,
    ],
    [
      "only the end in a deletion",
      packageOf(
        `<w:p>${mark("begin")}${code}${mark("separate")}${result}${del(mark("end"))}</w:p>`,
      ),
      true,
    ],
    [
      "the whole field in an insertion",
      packageOf(
        `<w:p>${ins(`${mark("begin")}${code}${mark("separate")}${result}${mark("end")}`)}</w:p>`,
      ),
      false,
    ],
    [
      "the begin in an insertion, the end outside",
      packageOf(
        `<w:p>${ins(`${mark("begin")}${code}`)}${mark("separate")}${result}${mark("end")}</w:p>`,
      ),
      false,
    ],
    [
      "the field outside, an insertion after it",
      packageOf(
        `<w:p>${mark("begin")}${code}${mark("separate")}${result}${mark("end")}${ins(result)}</w:p>`,
      ),
      false,
    ],
  ])("reads %s as hanging: %s", (_shape, xml, hangs) => {
    expect(wordTrackedFieldHangs(xml)).toBe(hangs);
  });

  it("lists nothing on Mac for such a document and tells the model why", async () => {
    const word = fakeWord(changes, { bodyOoxml: hangingField });
    onMac();
    expect(
      await createWordReadRevisionsExecutor(bridge())({}, context("read-1")),
    ).toMatchObject({
      ok: false,
      validationErrors: [
        {
          code: "revisions-unavailable",
          message: expect.stringContaining("Word for Mac stops responding"),
        },
      ],
    });
    expect(word.reads).toContain("getOoxml");
    expect(word.reads).not.toContain("getTrackedChanges");
  });

  it("decides nothing on Mac when such a field appeared after the read", async () => {
    const word = fakeWord(changes);
    onMac();
    await readAndPropose({ action: "accept", revisions: ["rev-1"] });
    word.setBodyOoxml(hangingField);
    const listed = word.reads.filter((c) => c === "getTrackedChanges").length;
    expect(await apply()).toMatchObject({
      result: { status: "failed", reason: "mac_listing_hangs" },
    });
    expect(word.remaining()).toEqual(changes.map((c) => c.text));
    expect(word.reads.filter((c) => c === "getTrackedChanges")).toHaveLength(
      listed,
    );
  });

  it("counts no changes outside the body on Mac when a note or header holds such a field", async () => {
    fakeWord(changes, {
      footnoteChanges: 2,
      headerChanges: 1,
      storyOoxml: hangingField,
    });
    onMac();
    const read = await createWordReadRevisionsExecutor(bridge())(
      {},
      context("read-1"),
    );
    expect(read).toMatchObject({ ok: true, result: { total: 3 } });
    expect(
      (read as { result: Record<string, unknown> }).result,
    ).not.toHaveProperty("outside_body");
  });

  it("checks nothing on Windows, where the listing does not hang", async () => {
    const word = fakeWord(changes, { bodyOoxml: hangingField });
    expect(
      await createWordReadRevisionsExecutor(bridge())({}, context("read-1")),
    ).toMatchObject({ ok: true });
    expect(word.reads).not.toContain("getOoxml");
  });
});
