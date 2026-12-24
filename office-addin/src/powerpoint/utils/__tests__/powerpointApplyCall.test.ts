import { i18n } from "@lingui/core";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import {
  aurelisLayoutTwin,
  CONTENT_LAYOUT_ID,
  MASTER_ID,
  WIDE_LAYOUT_ID,
} from "../../../test/mocks/powerpoint/aurelisMaster";
import {
  BOARD,
  boardDeck,
  chatFiles,
  generatedFile,
  LAYOUT_NAMES,
} from "../../../test/mocks/powerpoint/boardDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  setPowerPointFit,
  setPowerPointLimits,
} from "../../../test/mocks/powerpoint/limits";
import { buildPptx, sp } from "../../../test/mocks/powerpoint/pptxFixture";
import { forgetPowerPointChangesForTests } from "../powerpointAcceptedChanges";
import {
  createPowerPointApplyExecutor,
  resetPowerPointApplyForTests,
} from "../powerpointApplyCall";
import { powerpointApplyCallMarkers } from "../powerpointApplyCallMarkers";
import { createPowerPointSubmissionExecutor } from "../powerpointChangeSubmission";
import { forgetLayoutAnalysesForTests } from "../powerpointLayouts";
import { powerpointReadSupport } from "../powerpointReadSupport";

import type {
  FakeDeck,
  FakeShape,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { PowerPointApplyResult } from "../powerpointChangeWrite";
import type { FileDownloader } from "../powerpointGeneratedFile";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  return mock.createEratoLibraryMock({});
});

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const URL_NOW = "https://files.example/board.pptx";
const [S1, S2, S3, S4] = BOARD;

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => {
  removeFakePowerPoint();
  vi.useRealTimers();
});

const submissionContext = (toolCallId: string) => ({
  toolCallId,
  messageId: "m1",
  chatId: "c1",
});
const applyContext = (callId = "call-1", signal?: AbortSignal) => ({
  toolCallId: `${callId}.apply`,
  messageId: "m1",
  chatId: "c1",
  ...(signal ? { signal } : {}),
});
const applyInput = (callId = "call-1") => ({
  proposal_call_id: callId,
  draft_id: callId,
  confirmation: null,
});

async function stage(
  deck: FakeDeck,
  changes: unknown[],
  {
    download,
    callId = "call-1",
  }: { download?: FileDownloader; callId?: string } = {},
) {
  const submit = createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    ...(download ? { download } : {}),
    presentationName: () => "Board review",
    identity: () => URL_NOW,
    mac: () => true,
  });
  const answer = await submit(
    { intent: "Rework the board deck", changes, more_changes: null },
    submissionContext(callId),
  );
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: { undo_steps: number } }).result;
}

function setup(
  deck: FakeDeck,
  { readEnabled = true, identity = URL_NOW } = {},
) {
  const host = installFakePowerPoint(deck);
  const apply = createPowerPointApplyExecutor({
    readEnabled: () => readEnabled,
    identity: () => identity,
  });
  return { host, apply };
}

const result = (answer: ClientToolExecutionResult) => {
  expect(answer.ok).toBe(true);
  return (answer as { result: PowerPointApplyResult }).result;
};
const titles = (deck: FakeDeck) =>
  deck.slides.map(
    (slide) => slide.shapes.find((shape) => shape.role === "Title")?.text ?? "",
  );

describe("powerpoint_apply_changes", () => {
  it("inserts with the layout, adds, then writes the final batch, as many undo steps as predicted", async () => {
    const files = chatFiles({ f: { titles: ["Order intake by region"] } });
    const deck = boardDeck({ insertedSlides: files.insertedSlides });
    const { host, apply } = setup(deck);
    const receipt = await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S2,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "add_slide",
          layoutId: WIDE_LAYOUT_ID,
          afterSlideId: S3,
          fill: [{ key: "title", paragraphs: ["Next steps"] }],
        },
        { op: "delete_slide", slideId: S4 },
      ],
      { download: files.download },
    );
    const done = result(await apply(applyInput(), applyContext()));
    // The final batch also leaves off the empty placeholders the layout brought to the inserted slide.
    expect(host.writeSyncs).toEqual([
      ["insert"],
      ["applyLayout"],
      ["add"],
      ["shapeDelete", "shapeDelete", "text", "delete"],
    ]);
    expect(host.inserts[0].options).toEqual({
      formatting: "UseDestinationTheme",
      targetSlideId: S2,
    });
    expect(titles(deck)).toEqual([
      "Board review",
      "Revenue",
      "Order intake by region",
      "Order intake",
      "Next steps",
    ]);
    expect(done).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: receipt.undo_steps,
      reason: null,
      left_out: [],
      changed: [
        "slide 3 (new): inserted, layout Title, subline and content",
        "slide 5 (new): added, layout Title and wide text",
        "slide 4: deleted",
      ],
    });
    expect(done.undo_steps).toBe(4);
    expect(
      done.slides?.map(({ id, position, change }) => [id, position, change]),
    ).toEqual([
      [deck.slides[2].id, 3, "inserted"],
      [deck.slides[4].id, 5, "added"],
    ]);
  });

  it("places several slides after one slide in list order, starts without a target and moves a slide forward", async () => {
    const files = chatFiles({
      two: { titles: ["Intake A", "Intake B"] },
      one: { titles: ["Backlog"] },
      cover: { titles: ["Cover"] },
    });
    const deck = boardDeck({ insertedSlides: files.insertedSlides });
    const { host, apply } = setup(deck);
    const receipt = await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "two",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "insert_slides",
          fileId: "one",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        {
          op: "add_slide",
          layoutId: WIDE_LAYOUT_ID,
          afterSlideId: S1,
          fill: [{ key: "title", paragraphs: ["Summary"] }],
        },
        {
          op: "insert_slides",
          fileId: "cover",
          afterSlideId: "start",
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        { op: "move_slide", slideId: S2, afterSlideId: S4 },
      ],
      { download: files.download },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(titles(deck)).toEqual([
      "Cover",
      "Board review",
      "Intake A",
      "Intake B",
      "Backlog",
      "Summary",
      "Order intake",
      "Outlook",
      "Revenue",
    ]);
    expect(host.inserts[1].options?.targetSlideId).toBe(deck.slides[3].id);
    expect(host.inserts[2].options).toEqual({
      formatting: "UseDestinationTheme",
    });
    expect(done).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: receipt.undo_steps,
    });
    expect(host.writeSyncs.length).toBe(receipt.undo_steps);
  });

  it("matches two adds by layout when PowerPoint puts them in the other order", async () => {
    const deck = boardDeck({ addsReversed: true });
    const { apply } = setup(deck);
    await stage(deck, [
      {
        op: "add_slide",
        layoutId: CONTENT_LAYOUT_ID,
        afterSlideId: S1,
        fill: [{ key: "title", paragraphs: ["First"] }],
      },
      {
        op: "add_slide",
        layoutId: WIDE_LAYOUT_ID,
        afterSlideId: S1,
        fill: [{ key: "title", paragraphs: ["Second"] }],
      },
    ]);
    expect(result(await apply(applyInput(), applyContext()))).toMatchObject({
      status: "applied",
    });
    expect(
      deck.slides
        .slice(0, 3)
        .map((slide) => [slide.shapes[0].text, slide.layoutId]),
    ).toEqual([
      ["Board review", CONTENT_LAYOUT_ID],
      ["First", CONTENT_LAYOUT_ID],
      ["Second", WIDE_LAYOUT_ID],
    ]);
  });

  it("replaces a slide in place and deletes the old one", async () => {
    const files = chatFiles({ chart: { titles: ["Margins by quarter"] } });
    const deck = boardDeck({ insertedSlides: files.insertedSlides });
    const { host, apply } = setup(deck);
    const receipt = await stage(
      deck,
      [
        {
          op: "replace_slide",
          slideId: S3,
          fileId: "chart",
          applyLayoutId: null,
        },
      ],
      {
        download: files.download,
      },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(titles(deck)).toEqual([
      "Board review",
      "Revenue",
      "Margins by quarter",
      "Outlook",
    ]);
    expect(deck.slides[2].layoutId).toBe(CONTENT_LAYOUT_ID);
    expect(host.writeSyncs).toEqual([
      ["insert"],
      ["applyLayout"],
      ["shapeDelete", "delete"],
    ]);
    expect(done).toMatchObject({
      status: "applied",
      undo_steps: receipt.undo_steps,
      changed: ["slide 3: replaced, layout Title, subline and content"],
    });
  });

  it("keeps the layout of a replaced slide that was the last on it: the old slide moves off it first", async () => {
    const files = chatFiles({ chart: { titles: ["Margins by quarter"] } });
    const deck = boardDeck({ insertedSlides: files.insertedSlides });
    // An applied master's layouts are not preserved: PowerPoint takes one along with its last slide.
    for (const layout of deck.masters![0].layouts) layout.preserve = false;
    Object.assign(deck.slides[2], {
      layout: LAYOUT_NAMES[WIDE_LAYOUT_ID],
      layoutId: WIDE_LAYOUT_ID,
    });
    const { host, apply } = setup(deck);
    const receipt = await stage(
      deck,
      [
        {
          op: "replace_slide",
          slideId: S3,
          fileId: "chart",
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ],
      { download: files.download },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(deck.slides[2].layoutId).toBe(CONTENT_LAYOUT_ID);
    expect(host.layoutApplies).toContainEqual({
      slideId: S3,
      layoutId: CONTENT_LAYOUT_ID,
    });
    expect(deck.masters![0].layouts.map((layout) => layout.id)).toContain(
      WIDE_LAYOUT_ID,
    );
    expect(done).toMatchObject({
      status: "applied",
      undo_steps: receipt.undo_steps,
      warnings: [],
    });
  });

  it("counts the late delete of a replaced slide as its own Undo step, with its move", async () => {
    const files = chatFiles({ chart: { titles: ["Margins by quarter"] } });
    const deck = boardDeck({ insertedSlides: files.insertedSlides });
    for (const layout of deck.masters![0].layouts) layout.preserve = false;
    Object.assign(deck.slides[2], {
      layout: LAYOUT_NAMES[WIDE_LAYOUT_ID],
      layoutId: WIDE_LAYOUT_ID,
    });
    // The final batch stops at its first command, the tidy-up of the new slide.
    deck.failWrite = "shapeDelete";
    const { host, apply } = setup(deck);
    const receipt = await stage(
      deck,
      [
        {
          op: "replace_slide",
          slideId: S3,
          fileId: "chart",
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ],
      { download: files.download },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.writeSyncs).toEqual([
      ["insert"],
      ["applyLayout"],
      ["applyLayout", "delete"],
    ]);
    expect(titles(deck)).toEqual([
      "Board review",
      "Revenue",
      "Margins by quarter",
      "Outlook",
    ]);
    expect(deck.masters![0].layouts.map((layout) => layout.id)).toContain(
      WIDE_LAYOUT_ID,
    );
    expect(done).toMatchObject({
      status: "partial",
      undo_steps: receipt.undo_steps,
    });
    expect(done.undo_steps).toBe(3);
  });

  const twinFiles = (titles: string[]) =>
    chatFiles({
      f: {
        titles,
        bytes: generatedFile(
          titles,
          undefined,
          aurelisLayoutTwin(CONTENT_LAYOUT_ID),
        ),
      },
    });
  const onContent = <T extends object>(slide: T) => ({
    ...slide,
    layout: LAYOUT_NAMES[CONTENT_LAYOUT_ID],
    layoutId: CONTENT_LAYOUT_ID,
  });
  const insertF = {
    op: "insert_slides",
    fileId: "f",
    afterSlideId: S1,
    applyLayoutId: CONTENT_LAYOUT_ID,
  };

  it("applies no layout to slides a file with the layout's twin put on it: one undo step, as the card says", async () => {
    // The files' own title sizes and boxes would be evened out; these count layout steps.
    onTestFinished(setPowerPointFit({ even_out: false }));
    const files = twinFiles(["Order intake by region"]);
    const deck = boardDeck({
      insertedSlides: (base64) => files.insertedSlides(base64).map(onContent),
    });
    const { host, apply } = setup(deck);
    const receipt = await stage(deck, [insertF], { download: files.download });
    expect(receipt.undo_steps).toBe(1);
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.writeSyncs).toEqual([["insert"]]);
    expect(host.layoutApplies).toEqual([]);
    expect(done).toMatchObject({
      status: "applied",
      verified: true,
      undo_steps: 1,
      changed: ["slide 2 (new): inserted, layout Title, subline and content"],
    });
  });

  it("applies the layout to the slides PowerPoint put elsewhere, and counts that step", async () => {
    // The files' own title sizes and boxes would be evened out; these count layout steps.
    onTestFinished(setPowerPointFit({ even_out: false }));
    const files = twinFiles(["Intake A", "Intake B"]);
    const deck = boardDeck({
      insertedSlides: (base64) =>
        files
          .insertedSlides(base64)
          .map((slide, i) => (i === 0 ? onContent(slide) : slide)),
    });
    const { host, apply } = setup(deck);
    const receipt = await stage(deck, [insertF], { download: files.download });
    expect(receipt.undo_steps).toBe(1);
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.layoutApplies).toEqual([
      { slideId: deck.slides[2].id, layoutId: CONTENT_LAYOUT_ID },
    ]);
    expect(host.writeSyncs).toEqual([
      ["insert"],
      ["applyLayout"],
      ["shapeDelete"],
    ]);
    expect(done).toMatchObject({ status: "applied", undo_steps: 3 });
  });

  it("applies the layout to a file without the twin even where its slides land on it, as the card counts", async () => {
    const files = chatFiles({ f: { titles: ["Order intake by region"] } });
    const deck = boardDeck({
      insertedSlides: (base64) => files.insertedSlides(base64).map(onContent),
    });
    const { host, apply } = setup(deck);
    const receipt = await stage(deck, [insertF], { download: files.download });
    expect(receipt.undo_steps).toBe(3);
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.layoutApplies).toEqual([
      { slideId: deck.slides[1].id, layoutId: CONTENT_LAYOUT_ID },
    ]);
    expect(host.writeSyncs).toEqual([
      ["insert"],
      ["applyLayout"],
      ["shapeDelete"],
    ]);
    expect(done).toMatchObject({ status: "applied", undo_steps: 3 });
  });

  it("counts no final batch where the layout brings no placeholder the slide lacks, as the write finds", async () => {
    // The files' own title sizes and boxes would be evened out; these count layout steps.
    onTestFinished(setPowerPointFit({ even_out: false }));
    const subline: FakeShape = {
      id: "4",
      name: "Subline",
      type: "Placeholder",
      role: "Body",
      text: "Fictive subline",
    };
    const bytes = buildPptx([
      {
        sldId: 256,
        shapes: [
          sp(
            "2",
            "Backlog",
            { left: 50, top: 20, width: 800, height: 60 },
            {
              placeholder: "title",
            },
          ),
          sp(
            "4",
            "Fictive subline",
            { left: 60, top: 80, width: 600, height: 24 },
            { placeholder: "body" },
          ),
        ],
      },
    ]);
    const files = chatFiles({
      f: { titles: ["Backlog"], bytes, extra: [subline] },
    });
    for (const addsNothing of [false, true]) {
      const deck = boardDeck({
        applyLayoutAddsNothing: addsNothing,
        insertedSlides: files.insertedSlides,
      });
      const { host, apply } = setup(deck);
      const receipt = await stage(deck, [insertF], {
        download: files.download,
        callId: `subline-${addsNothing}`,
      });
      expect(receipt.undo_steps).toBe(2);
      const done = result(
        await apply(
          applyInput(`subline-${addsNothing}`),
          applyContext(`subline-${addsNothing}`),
        ),
      );
      expect(host.writeSyncs).toEqual([["insert"], ["applyLayout"]]);
      expect(done.undo_steps).toBe(receipt.undo_steps);
      removeFakePowerPoint();
    }
  });

  it("changes a layout and moves a slide in one final batch", async () => {
    const deck = boardDeck();
    const { host, apply } = setup(deck);
    const receipt = await stage(deck, [
      { op: "change_layout", slideId: S2, layoutId: WIDE_LAYOUT_ID },
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
    ]);
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.writeSyncs).toEqual([["applyLayout", "moveTo"]]);
    expect(titles(deck)).toEqual([
      "Board review",
      "Outlook",
      "Revenue",
      "Order intake",
    ]);
    expect(done).toMatchObject({
      status: "applied",
      undo_steps: 1,
      changed: ["slide 3: layout Title and wide text", "slide 2: moved from 4"],
    });
    expect(receipt.undo_steps).toBe(1);
  });

  it("lists as many changes as one call may hold", async () => {
    onTestFinished(setPowerPointLimits({ changes_per_call: 2 }));
    const files = chatFiles({ f: { titles: ["Intake A", "Intake B", "C"] } });
    const deck = boardDeck({ insertedSlides: files.insertedSlides });
    const { apply } = setup(deck);
    await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S2,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ],
      { download: files.download },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(deck.slides).toHaveLength(7);
    expect(done.changed).toEqual([
      "slide 3 (new): inserted, layout Title, subline and content",
      "slide 4 (new): inserted, layout Title, subline and content",
    ]);
    expect(done.slides).toHaveLength(2);
  });

  it("writes nothing when a slide the change names went since the check", async () => {
    const deck = boardDeck();
    const { host, apply } = setup(deck);
    await stage(deck, [
      { op: "delete_slide", slideId: S2 },
      { op: "move_slide", slideId: S3, afterSlideId: "end" },
    ]);
    deck.slides.splice(1, 1);
    expect(result(await apply(applyInput(), applyContext()))).toEqual({
      status: "stale",
      reason: "deck_changed",
      left_out: ["slide 2: deleted since the check"],
    });
    expect(host.writeSyncs).toEqual([]);
  });

  it("answers stale without a draft and unconfirmed for a write that began before a reload", async () => {
    const deck = boardDeck();
    const { host, apply } = setup(deck);
    expect(
      result(await apply(applyInput("other"), applyContext("other"))),
    ).toEqual({
      status: "stale",
      reason: "draft_lost",
    });
    await stage(deck, [{ op: "delete_slide", slideId: S2 }]);
    powerpointApplyCallMarkers.markWriting("call-1.apply", URL_NOW);
    expect(result(await apply(applyInput(), applyContext()))).toEqual({
      status: "unconfirmed",
      reason: "reloaded_during_write",
    });
    expect(host.writeSyncs).toEqual([]);
  });

  it("writes once per call id, and after a reload answers from the stored result", async () => {
    const deck = boardDeck();
    const { host, apply } = setup(deck);
    await stage(deck, [{ op: "delete_slide", slideId: S2 }]);
    const first = apply(applyInput(), applyContext());
    expect(apply(applyInput(), applyContext())).toBe(first);
    const done = result(await first);
    forgetPowerPointChangesForTests();
    const reloaded = createPowerPointApplyExecutor({
      readEnabled: () => true,
      identity: () => URL_NOW,
    });
    expect(result(await reloaded(applyInput(), applyContext()))).toEqual(done);
    expect(host.writeSyncs).toEqual([["delete"]]);
  });

  it("stops only before the first write", async () => {
    const files = chatFiles({ f: { titles: ["Backlog"] } });
    const stop = new AbortController();
    const deck = boardDeck({
      insertedSlides: (base64) => {
        stop.abort();
        return files.insertedSlides(base64);
      },
    });
    const { host, apply } = setup(deck);
    await stage(deck, [{ op: "delete_slide", slideId: S4 }], {
      callId: "early",
    });
    const early = new AbortController();
    early.abort();
    expect(
      result(
        await apply(applyInput("early"), applyContext("early", early.signal)),
      ),
    ).toEqual({
      status: "failed",
      reason: "stopped",
    });
    expect(host.writeSyncs).toEqual([]);
    await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ],
      {
        download: files.download,
      },
    );
    expect(
      result(await apply(applyInput(), applyContext("call-1", stop.signal))),
    ).toMatchObject({
      status: "applied",
    });
    expect(stop.signal.aborted).toBe(true);
  });

  it("reports a failed layout sync as partial, with what the read-back finds", async () => {
    const files = chatFiles({ f: { titles: ["Backlog"] } });
    const deck = boardDeck({
      insertedSlides: files.insertedSlides,
      failWrite: "applyLayout",
    });
    const { host, apply } = setup(deck);
    await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
        { op: "delete_slide", slideId: S4 },
      ],
      { download: files.download },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.writeSyncs).toEqual([["insert"]]);
    expect(done).toMatchObject({
      status: "partial",
      verified: false,
      needs_follow_up: true,
      undo_steps: 1,
      reason: "host_error:layout",
      changed: ["slide 2 (new): inserted, layout DEFAULT"],
      left_out: [
        "slide 2: layout Title, subline and content not applied",
        "slide 4: not deleted",
      ],
    });
  });

  it("answers unconfirmed when a read after a committed insert fails, naming the new slide", async () => {
    const files = chatFiles({ f: { titles: ["Backlog"] } });
    const deck = boardDeck({ insertedSlides: files.insertedSlides });
    const { host, apply } = setup(deck);
    await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ],
      { download: files.download },
    );
    const office = globalThis as unknown as {
      PowerPoint: {
        run: (
          batch: (context: { sync: () => Promise<void> }) => unknown,
        ) => unknown;
      };
    };
    const run = office.PowerPoint.run;
    office.PowerPoint.run = (batch) =>
      run((context) => {
        const sync = context.sync;
        let refused = false;
        return batch({
          ...context,
          sync: () => {
            if (host.writeSyncs.length === 1 && !refused) {
              refused = true;
              return Promise.reject(new Error("busy"));
            }
            return sync();
          },
        });
      });
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.writeSyncs).toEqual([["insert"]]);
    expect(done).toMatchObject({
      status: "unconfirmed",
      reason: "host_error:read",
      undo_steps: 1,
      left_out: [
        "1 of 1 new slide: not confirmed, and the presentation has new slides at 2: read the slides before you add them again",
      ],
    });
  });

  it("keeps the old slide when the replacement's insert added none", async () => {
    const files = chatFiles({ chart: { titles: ["Margins by quarter"] } });
    const deck = boardDeck({ insertedSlides: () => [] });
    const { host, apply } = setup(deck);
    await stage(
      deck,
      [
        {
          op: "replace_slide",
          slideId: S3,
          fileId: "chart",
          applyLayoutId: null,
        },
      ],
      { download: files.download },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(host.deletes).toEqual([]);
    expect(titles(deck)).toEqual([
      "Board review",
      "Revenue",
      "Order intake",
      "Outlook",
    ]);
    expect(done).toMatchObject({
      status: "partial",
      left_out: ["slide 3: not replaced"],
    });
  });

  it("checks new slides: keep-out zones, the slide's edges, empty placeholders and added layouts", async () => {
    const extra: FakeShape[] = [
      {
        id: "7",
        name: "Badge",
        type: "GeometricShape",
        left: 820,
        top: 480,
        width: 60,
        height: 40,
      },
      {
        id: "8",
        name: "Margin note",
        type: "TextBox",
        left: 900,
        top: 200,
        width: 100,
        height: 40,
        text: "n",
      },
    ];
    const files = chatFiles({ f: { titles: ["Backlog"], extra } });
    const deck = boardDeck({
      insertedSlides: files.insertedSlides,
      insertAddsLayout: { id: "2147483690#9001", name: "DEFAULT", shapes: [] },
    });
    const { apply } = setup(deck);
    await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ],
      {
        download: files.download,
      },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(done).toMatchObject({
      status: "applied",
      needs_follow_up: true,
      warnings: [
        "The inserted file added 1 layout to the master Aurelis that the new slides do not use; Office.js cannot remove layouts, but the user can delete unused ones in View > Slide Master.",
      ],
      layoutsAdded: [{ master: "Aurelis", layout: "DEFAULT" }],
      leftOff: [{ slide: 2, name: "Subline 2", type: "Body" }],
    });
    // The layout's empty subline is left off; a content placeholder waits for the user's content.
    expect(done.slides?.[0].checks).toEqual({
      titlePlaceholder: true,
      collisions: [{ shape: "Badge", kind: "picture", areaPt2: 968 }],
      offSlide: [{ shape: "Margin note", byPt: { right: 40 } }],
      emptyPlaceholders: [
        {
          id: expect.any(String),
          key: "idx:1",
          name: "Content Placeholder 3",
          type: "Content",
        },
      ],
      fitUnchecked: [],
    });
  });

  it("flags a slide that lacks the title placeholder its layout has", async () => {
    const files = chatFiles({ f: { titles: ["Backlog"] } });
    const deck = boardDeck({
      applyLayoutAddsNothing: true,
      insertedSlides: (base64) =>
        files.insertedSlides(base64).map((slide) => ({
          ...slide,
          shapes: slide.shapes.filter((shape) => shape.role !== "Title"),
        })),
    });
    const { apply } = setup(deck);
    await stage(
      deck,
      [
        {
          op: "insert_slides",
          fileId: "f",
          afterSlideId: S1,
          applyLayoutId: CONTENT_LAYOUT_ID,
        },
      ],
      {
        download: files.download,
      },
    );
    const done = result(await apply(applyInput(), applyContext()));
    expect(done).toMatchObject({ status: "applied", needs_follow_up: true });
    expect(done.slides?.[0].checks?.titlePlaceholder).toBe(false);
  });

  it("answers busy while another apply runs, and unavailable for another presentation or inclusion off", async () => {
    const deck = boardDeck();
    const { apply } = setup(deck);
    await stage(deck, [{ op: "delete_slide", slideId: S2 }], {
      callId: "first",
    });
    await stage(deck, [{ op: "delete_slide", slideId: S3 }], {
      callId: "second",
    });
    const office = globalThis as unknown as {
      PowerPoint: { run: (batch: unknown) => Promise<unknown> };
    };
    const run = office.PowerPoint.run;
    let release = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    office.PowerPoint.run = async (batch) => {
      await gate;
      return run(batch);
    };
    vi.useFakeTimers();
    const first = apply(applyInput("first"), applyContext("first"));
    const second = apply(applyInput("second"), applyContext("second"));
    await vi.advanceTimersByTimeAsync(10_200);
    expect(result(await second)).toEqual({ status: "failed", reason: "busy" });
    release();
    expect(result(await first)).toMatchObject({ status: "applied" });
    vi.useRealTimers();

    await stage(deck, [{ op: "delete_slide", slideId: S3 }], {
      callId: "elsewhere",
    });
    const other = createPowerPointApplyExecutor({
      readEnabled: () => true,
      identity: () => "https://files.example/other.pptx",
    });
    expect(
      result(await other(applyInput("elsewhere"), applyContext("elsewhere"))),
    ).toEqual({
      status: "unavailable",
      reason: "other_presentation",
    });
    const off = createPowerPointApplyExecutor({
      readEnabled: () => false,
      identity: () => URL_NOW,
    });
    expect(
      result(await off(applyInput("elsewhere"), applyContext("elsewhere"))),
    ).toEqual({
      status: "unavailable",
      reason: "inclusion_off",
    });
    expect(MASTER_ID).toBeTruthy();
  });
});
