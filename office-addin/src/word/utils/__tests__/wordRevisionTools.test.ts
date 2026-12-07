import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createWordApplyRevisionChangesExecutor,
  createWordReadRevisionsExecutor,
  createWordSubmitRevisionChangesExecutor,
  forgetWordRevisionState,
  WORD_REVIEW_REVISIONS_ACTION,
} from "../wordRevisionTools";

import type { WordWriteBridge } from "../wordWriteBridge";
import type { ClientToolCallContext } from "@erato/frontend/library";

interface FakeChange {
  author: string;
  date: string;
  text: string;
  type: string;
  para: string;
}

/** A Word body with tracked changes; accept and reject remove a change, as Word does. */
function fakeWord(
  initial: FakeChange[],
  options: { moveTypes?: boolean } = {},
) {
  let changes = [...initial];
  const calls: string[] = [];
  let pending: (() => void)[] = [];
  const queue = (run: () => void) => pending.push(run);
  const paragraphs = [...new Set(initial.map((c) => c.para))].sort();
  const collection = () => {
    const snapshot = [...changes];
    let typeLoaded = false;
    return {
      load: (props: string) => {
        if (props.includes("type")) typeLoaded = true;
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
                uniqueLocalId: change.para,
              }),
            },
          }),
          accept: () =>
            queue(() => {
              calls.push(`accept:${change.text}`);
              changes = changes.filter((c) => c !== change);
            }),
          reject: () =>
            queue(() => {
              calls.push(`reject:${change.text}`);
              changes = changes.filter((c) => c !== change);
            }),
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
      typeLoadedFor: () => typeLoaded,
    };
  };
  const context = {
    document: {
      body: {
        getTrackedChanges: () => {
          const list = collection();
          if (options.moveTypes)
            return {
              ...list,
              load: (props: string) => {
                if (props.includes("type"))
                  queue(() => {
                    throw new Error("GeneralException");
                  });
                list.load(props.replace("items/type", ""));
              },
              get items() {
                return list.items;
              },
            };
          return list;
        },
        paragraphs: {
          load: () => {},
          items: paragraphs.map((id) => ({ uniqueLocalId: id })),
        },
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
    add: (change: FakeChange) => changes.push(change),
    remove: (text: string) =>
      (changes = changes.filter((c) => c.text !== text)),
  };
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
  createWordApplyRevisionChangesExecutor(bridge(identity))(
    { proposal_call_id: "submit-1" },
    context(callId),
  );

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
    fakeWord(changes, { moveTypes: true });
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
      context: { requirements: { isSetSupported: () => false } },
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
    expect(writes).toEqual(["reject: for 2027", "reject:draft "]);
    expect(word.calls.indexOf("reject:draft ")).toBeGreaterThan(
      word.calls.indexOf("reject: for 2027") + 1,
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
