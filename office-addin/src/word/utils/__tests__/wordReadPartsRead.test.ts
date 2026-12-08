import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  complexField,
  footnoteRef,
  headingP,
  noteHeavyPackageXml,
  onPlatform,
  p,
  para,
  partsReport,
  partsSnapshot,
  run,
} from "../../../test/mocks/word/partsFixtures";
import { checkWordAuthoringBudget } from "../wordAuthoringBudget";
import { WordDocumentReadSession } from "../wordDocumentReadTool";
import { noteWordBodyCapture, wordSnapshotParts } from "../wordReadParts";
import { wordStyleProfile } from "../wordStyleProfile";

import type { ClientToolExecutionResult } from "@erato/frontend/library";
import type { WordAuthoringSnapshot } from "@erato/frontend/word-review";

const estimate = vi.hoisted(() => vi.fn());
vi.mock("@erato/frontend/library", async (original) => ({
  ...(await original()),
  fetchTokenUsageEstimate: estimate,
}));

const context = { chatId: "chat-A", messageId: "message-A", toolCallId: "r" };
type Body = Record<string, unknown> & {
  blocks: Record<string, unknown>[];
  nextCursor: string | null;
};
const body = (result: ClientToolExecutionResult): Body => {
  expect(result.ok, JSON.stringify(result).slice(0, 300)).toBe(true);
  if (!result.ok) throw new Error(result.error);
  return result.result as Body;
};

function open(snapshot: WordAuthoringSnapshot, readParts?: boolean) {
  const session = new WordDocumentReadSession();
  session.activate(
    snapshot,
    context,
    undefined,
    readParts === undefined ? undefined : { readParts },
  );
  const scoped = (extra: Record<string, unknown>) =>
    session.execute(
      {
        snapshot: snapshot.token,
        documentIdentity: snapshot.identity,
        ...extra,
      },
      context,
    );
  const complete = async () => {
    const pages: Body[] = [];
    let cursor: string | null = null;
    do {
      const page = body(
        await session.execute({ snapshot: snapshot.token, cursor }, context),
      );
      pages.push(page);
      cursor = page.nextCursor;
    } while (cursor);
    return pages;
  };
  return { session, scoped, complete };
}

// Section reads already say `"access":"read-only"`; parts say "own" or "ro".
const PART_KEYS = [
  '"holds"',
  '"styleProfile"',
  '"partsNote"',
  '"partLines"',
  '"usedBy"',
  '"access":"own"',
  '"access":"ro"',
];
const strip = (value: unknown): unknown =>
  JSON.parse(
    JSON.stringify(value, (key, v: unknown) =>
      ["holds", "access", "number", "anchors", "usedBy"].includes(key)
        ? undefined
        : v,
    ),
  );

describe("read_document_blocks with the parts of a document", () => {
  beforeEach(() => onPlatform("PC"));
  afterEach(() => onPlatform());

  it("reads exactly as before for a package that does not advertise read_parts", async () => {
    const snapshot = partsSnapshot(partsReport);
    for (const readParts of [undefined, false]) {
      const { complete, scoped } = open(snapshot, readParts);
      const text = JSON.stringify([
        await complete(),
        await scoped({ section: { ref: "b1" } }),
        await scoped({ target: { ref: "b2" } }),
        await scoped({ target: { ref: "story_footnote-1" } }),
      ]);
      for (const key of PART_KEYS) expect(text).not.toContain(key);
    }
  });

  it("lists parts on the blocks and stories of a complete read, with the style profile on page 1", async () => {
    const snapshot = partsSnapshot(partsReport);
    const plain = await open(snapshot).complete();
    const pages = await open(snapshot, true).complete();
    const [first] = pages;
    expect(first.styleProfile).toMatch(/^Style: German \(de-DE\)\./);
    expect(first).not.toHaveProperty("partsNote");
    const blocks = pages.flatMap((page) => page.blocks);
    const field = blocks.find((b) =>
      String(b.text).includes("dritten Quartal"),
    );
    expect(field).toMatchObject({
      text: "Der Umsatz stieg im dritten Quartal auf 84,2 Mio. EUR (Vj. 79,9 Mio. EUR).",
      holds: [
        '[story_footnote-1|footnote 1, own] after "EUR (Vj. 79,9 Mio. EUR)."',
        "[field-1|REF, ro] 84,2",
      ],
    });
    expect(blocks.find((b) => b.ref === "story_footnote-1")).toMatchObject({
      type: "story",
      access: "own",
      number: "1",
      anchors: [{ block: field!.ref, start: 74 }],
    });
    expect(blocks.find((b) => b.ref === "story_footer1")).toMatchObject({
      access: "own",
      usedBy: ["section-1 default", "section-2 default (inherited)"],
      holds: ["[field-1|PAGE, ro]"],
    });
    // Everything else is what an older package reads.
    expect(strip(blocks)).toEqual(strip(plain.flatMap((page) => page.blocks)));
  });

  it("puts a block's parts on its first fragment only", async () => {
    const long = "Langer Absatz über die Lagerplanung. ".repeat(160);
    const snapshot = partsSnapshot({
      body: p(
        `${run(long)}${complexField("REF _Ref1 \\h", "2.1")}${footnoteRef(1)}`,
      ),
      footnotes: { 1: "Eine Fußnote." },
    });
    const blocks = (await open(snapshot, true).complete()).flatMap(
      (page) => page.blocks,
    );
    const pieces = blocks.filter((b) => b.ref === "b1" && b.text);
    expect(pieces.length).toBeGreaterThan(1);
    expect(pieces[0].holds).toHaveLength(2);
    expect(pieces.slice(1).every((b) => !("holds" in b))).toBe(true);
  });

  it("gives a section read its holds, its notes and headers as part lines, and the profile once", async () => {
    const snapshot = partsSnapshot(partsReport);
    const { scoped } = open(snapshot, true);
    const first = body(await scoped({ section: { ref: "b1" } }));
    expect(first.styleProfile).toMatch(/^Style: German/);
    expect(first.partLines).toEqual([
      "[story_header1|header section-1, own] Brendholm Logistik GmbH · Quartalsbericht Q3 2026",
      "[story_footer1|footer section-1, own] Seite {PAGE}",
      "[story_header2|header section-2, own] Anhang",
      "[story_footnote-1|footnote 1 at b2, own] Ohne die im Juli übernommene Velstra Kühllogistik; einschließlich betrug der Umsatz 86,0 Mio. EUR.",
      "[story_endnote-1|endnote i at b11, own] Alle Werte sind ungeprüft.",
    ]);
    expect(first.blocks.find((b) => b.ref === "b2")?.holds).toHaveLength(2);
    const again = body(await scoped({ section: { ref: "b1" } }));
    expect(again).not.toHaveProperty("styleProfile");
    expect(again.partLines).toEqual(first.partLines);
  });

  it("adds holds to a block target and a story's access, uses and note anchors to a story target", async () => {
    const snapshot = partsSnapshot(partsReport);
    const { scoped } = open(snapshot, true);
    const block = body(await scoped({ target: { ref: "b2" } }));
    const [target] = block.targets as { content: Record<string, unknown> }[];
    expect(target.content.holds).toEqual(
      wordSnapshotParts(snapshot).holds.get("b2"),
    );
    expect(block.styleProfile).toBeTruthy();
    const note = body(await scoped({ target: { ref: "story_footnote-1" } }));
    expect(note).not.toHaveProperty("styleProfile");
    expect(
      (note.targets as { content: Record<string, unknown> }[])[0].content,
    ).toMatchObject({
      access: "own",
      number: "1",
      anchors: [{ ref: "b2", start: 74 }],
    });
    const footer = body(await scoped({ target: { ref: "story_footer1" } }));
    expect(
      (footer.targets as { content: Record<string, unknown> }[])[0].content,
    ).toMatchObject({
      usedBy: ["section-1 default", "section-2 default (inherited)"],
    });
  });

  it("says on a body read which parts it lacks", async () => {
    onPlatform("OfficeOnline");
    const snapshot = partsSnapshot(
      {
        body: p(`${run("Umsatz")}${footnoteRef(1)}`),
        footnotes: { 1: "Ohne die Kühllogistik." },
      },
      "Off",
      false,
    );
    const { scoped } = open(snapshot, true);
    const section = body(await scoped({ section: { ref: "b1" } }));
    expect(section.partsNote).toBe(
      "Headers and footers are not in this read: only the document body was read.",
    );
    expect(JSON.stringify(section)).not.toContain(", own]");
    expect(JSON.stringify(section)).toContain("footnote 1, ro]");
  });

  it("keeps listing parts in the copy an applied change leaves for the answer", async () => {
    const session = new WordDocumentReadSession(async () => ({
      snapshot: partsSnapshot(partsReport),
      capture: {},
      reusedVerifiedBody: false,
    }));
    session.activate(partsSnapshot(partsReport), context, undefined, {
      readParts: true,
      budgetFor: () => async () => undefined,
    });
    const token = session.reserveSuccessor({
      chatId: context.chatId,
      messageId: context.messageId,
      identity: "doc-parts",
    });
    const page = body(await session.execute({ snapshot: token }, context));
    expect(page.styleProfile).toMatch(/^Style: German/);
    expect(JSON.stringify(page.blocks)).toContain('"holds"');
  });

  it("counts today's read in the complete-read budget check, with or without parts", async () => {
    estimate.mockResolvedValue({
      stats: { total_tokens: 1000, max_tokens: 128000 },
    });
    const snapshot = partsSnapshot(partsReport);
    const sent = async () => {
      await checkWordAuthoringBudget(snapshot, {
        message: "Kürzen",
        chatId: "chat",
        mode: "complete",
      });
      return String(estimate.mock.calls.at(-1)?.[0].body.user_message);
    };
    const today = await sent();
    expect(today).not.toContain("[field-1|REF, ro]");
    open(snapshot, true);
    // The parts never take the complete read away: they go only where they fit.
    expect(await sent()).toBe(today);
  });

  it("sends the complete read without its parts where they would make it too large", async () => {
    const ooxml = noteHeavyPackageXml(400);
    const today = await open(partsSnapshot(ooxml), false).complete();
    const snapshot = partsSnapshot(ooxml);
    const { complete, scoped } = open(snapshot, true);
    expect(snapshot.completeReadIssue).toBeUndefined();
    const pages = await complete();
    expect(pages).toHaveLength(today.length);
    expect(JSON.stringify(pages)).not.toContain('"holds"');
    expect(pages[0].partsNote).toBe(
      "Notes, fields, pictures and other parts are not listed in this complete read: with them it would be too large. A section or target read of a block lists them.",
    );
    const target = body(await scoped({ target: { ref: "b1" } }));
    expect(
      (target.targets as { content: Record<string, unknown> }[])[0].content
        .holds,
    ).toHaveLength(2);
  }, 30_000);

  it("lists parts in a copy reserved after the pane reloaded, where the package asks for them", async () => {
    // A reload leaves a new session: no copy of the answer and no earlier successor.
    const session = new WordDocumentReadSession(async () => ({
      snapshot: partsSnapshot(partsReport),
      capture: {},
      reusedVerifiedBody: false,
    }));
    session.advertiseReadParts(true);
    const token = session.reserveSuccessor({
      chatId: context.chatId,
      messageId: context.messageId,
      identity: "doc-parts",
    });
    const read = body(
      await session.execute(
        {
          snapshot: token,
          documentIdentity: "doc-parts",
          target: { ref: "b2" },
        },
        context,
      ),
    );
    expect(read.styleProfile).toMatch(/^Style: German/);
    expect(
      (read.targets as { content: Record<string, unknown> }[])[0].content.holds,
    ).toEqual(wordSnapshotParts(partsSnapshot(partsReport)).holds.get("b2"));
  });

  it("keeps Word for the web's reason in the copy an apply leaves", async () => {
    onPlatform("OfficeOnline");
    const bodyOnly = () =>
      partsSnapshot(
        {
          body: p(`${run("Umsatz")}${footnoteRef(1)}`),
          footnotes: { 1: "Ohne die Kühllogistik." },
        },
        "Off",
        false,
      );
    const first = bodyOnly();
    noteWordBodyCapture(first, "package-blocked");
    const session = new WordDocumentReadSession(async () => {
      // As captureWordDocumentForRequest marks a copy read from the verified body.
      const snapshot = bodyOnly();
      noteWordBodyCapture(snapshot, "after-apply");
      return { snapshot, capture: {}, reusedVerifiedBody: true };
    });
    session.activate(first, context, undefined, { readParts: true });
    const token = session.reserveSuccessor({
      chatId: context.chatId,
      messageId: context.messageId,
      identity: "doc-parts",
    });
    const read = body(
      await session.execute(
        {
          snapshot: token,
          documentIdentity: "doc-parts",
          section: { ref: "b1" },
        },
        context,
      ),
    );
    expect(read.partsNote).toBe(
      "Headers and footers are not in this read: Word for the web did not share the whole file.",
    );
  });

  it("keeps the first copy's style profile in the copies an apply leaves", async () => {
    const first = partsSnapshot(partsReport);
    // The copy after the apply holds the model's own edits, here in another style altogether.
    const edited = () =>
      partsSnapshot({
        lang: "en-GB",
        body: [
          headingP("1. SCOPE OF SERVICES"),
          para(
            "The supplier shall deliver the services within thirty (30) days, and the customer shall pay within ten (10) days.",
          ),
        ].join(""),
      });
    const session = new WordDocumentReadSession(async () => ({
      snapshot: edited(),
      capture: {},
      reusedVerifiedBody: false,
    }));
    session.activate(first, context, undefined, {
      readParts: true,
      budgetFor: () => async () => undefined,
    });
    const token = session.reserveSuccessor({
      chatId: context.chatId,
      messageId: context.messageId,
      identity: "doc-parts",
    });
    const page = body(await session.execute({ snapshot: token }, context));
    expect(wordStyleProfile(edited())).toMatch(/^Style: English/);
    expect(page.styleProfile).toBe(wordStyleProfile(first));
  });
});
