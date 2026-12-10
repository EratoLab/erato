import { i18n } from "@lingui/core";
import { cleanup, render, screen } from "@testing-library/react";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import {
  MASTER_1,
  placeholder,
  templateDeck,
} from "../../../test/mocks/powerpoint/templateDeck";
import { forgetPowerPointChangesForTests } from "../../utils/powerpointAcceptedChanges";
import {
  createPowerPointApplyExecutor,
  resetPowerPointApplyForTests,
} from "../../utils/powerpointApplyCall";
import { createPowerPointSubmissionExecutor } from "../../utils/powerpointChangeSubmission";
import { forgetLayoutAnalysesForTests } from "../../utils/powerpointLayouts";
import { powerpointReadSupport } from "../../utils/powerpointReadSupport";
import { PowerPointApplyOutcomeNote } from "../PowerPointApplyOutcomeNote";

import type {
  FakeDeck,
  FakeLayout,
  FakeShape,
  FakeSlide,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { TemplateDeckLayout } from "../../../test/mocks/powerpoint/templateDeck";
import type { PowerPointApplyResult } from "../../utils/powerpointChangeWrite";
import type { ChainedApplyOutcomeNoteProps } from "@erato/frontend/library";

const mockUseChatContext = vi.fn();

vi.mock("@erato/frontend/library", async () =>
  (
    await import("../../../test/helpers/eratoLibraryMock")
  ).createEratoLibraryMock({ useChatContext: () => mockUseChatContext() }),
);

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const MASTER_ID = `${MASTER_1}#6101`;
const live = (sldLayoutId: number) => `${sldLayoutId}#${sldLayoutId % 83}`;

interface Ph {
  id: number;
  name: string;
  xmlType: string | null;
  idx: number | null;
  /** Office.js placeholder type. */
  role: string;
  box: [number, number, number, number];
  text?: string;
}

/** One layout as the file and as Office.js describe it. */
function layout(sldLayoutId: number, name: string, type: string, phs: Ph[]) {
  const file: TemplateDeckLayout = {
    sldLayoutId,
    name,
    type,
    shapes: phs.map((ph) =>
      placeholder(ph.id, ph.name, ph.xmlType, ph.idx, ph.box, ph.text),
    ),
  };
  const shapes: FakeShape[] = phs.map((ph) => ({
    id: String(ph.id),
    name: ph.name,
    type: "Placeholder",
    role: ph.role,
    left: ph.box[0],
    top: ph.box[1],
    width: ph.box[2],
    height: ph.box[3],
    text: ph.text ?? "",
  }));
  return { file, live: { id: live(sldLayoutId), name, shapes } as FakeLayout };
}

const FOOTER: Ph = {
  id: 9,
  name: "Footer Placeholder 8",
  xmlType: "ftr",
  idx: 11,
  role: "Footer",
  box: [300, 500, 360, 30],
  text: "Presentation title",
};
const title = (box: Ph["box"] = [40, 30, 820, 80]): Ph => ({
  id: 2,
  name: "Title 1",
  xmlType: "title",
  idx: null,
  role: "Title",
  box,
});
const body = (id: number, idx: number, box: Ph["box"]): Ph => ({
  id,
  name: `Text Placeholder ${id - 1}`,
  xmlType: "body",
  idx,
  role: "Body",
  box,
});

const TITLE_SLIDE = layout(2147483649, "Title Slide", "title", [
  {
    id: 2,
    name: "Title 1",
    xmlType: "ctrTitle",
    idx: null,
    role: "CenterTitle",
    box: [80, 120, 800, 160],
  },
  FOOTER,
]);
const CONTENT = layout(2147483650, "Title and Content", "obj", [
  title(),
  {
    id: 3,
    name: "Content Placeholder 2",
    xmlType: null,
    idx: 1,
    role: "Content",
    box: [40, 140, 880, 340],
  },
  FOOTER,
]);
const CLOSING = layout(2147483651, "Closing", "cust", [
  title([80, 150, 800, 200]),
  FOOTER,
]);
const TITLE_ONLY = layout(2147483652, "Title Only", "titleOnly", [
  title(),
  FOOTER,
]);
const TEXT = layout(2147483653, "Title and Text", "tx", [
  title(),
  body(3, 1, [40, 140, 880, 340]),
  FOOTER,
]);
const AGENDA = layout(2147483654, "Agenda", "cust", [
  title(),
  body(3, 13, [40, 140, 400, 100]),
  body(4, 14, [40, 260, 400, 100]),
  body(5, 15, [40, 380, 400, 100]),
  FOOTER,
]);
/** A house-style closing layout typed title-only: a big title over a subline. */
const HOUSE_CLOSING = layout(2147483655, "Final words", "titleOnly", [
  title([160, 150, 640, 120]),
  body(3, 13, [160, 300, 640, 120]),
  FOOTER,
]);
const LAYOUTS = [
  TITLE_SLIDE,
  CONTENT,
  CLOSING,
  TITLE_ONLY,
  TEXT,
  AGENDA,
  HOUSE_CLOSING,
];

beforeAll(() => i18n.loadAndActivate({ locale: "en", messages: {} }));
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
  globalThis.localStorage.clear();
});
afterEach(() => {
  cleanup();
  removeFakePowerPoint();
});

/** `count` slides on the content layout with a title and the deck's footer line. */
async function openDeck(count: number): Promise<FakeDeck> {
  return {
    masters: [
      {
        id: MASTER_ID,
        name: "Fictive Nordwind",
        layouts: LAYOUTS.map((item) => item.live),
      },
    ],
    slides: Array.from(
      { length: count },
      (_, i): FakeSlide => ({
        id: `${256 + i}#${i + 1}`,
        layout: "Title and Content",
        layoutId: CONTENT.live.id,
        masterId: MASTER_ID,
        shapes: [
          {
            id: "2",
            name: "Title 1",
            type: "Placeholder",
            role: "Title",
            text: `Existing ${i + 1}`,
          },
          {
            id: "9",
            name: "Footer Placeholder 8",
            type: "Placeholder",
            role: "Footer",
            text: "Fictive board",
          },
        ],
      }),
    ),
    file: {
      bytes: await templateDeck({
        photoBytes: 1000,
        layouts: LAYOUTS.map((item) => item.file),
        footers: ["Fictive board", "Fictive board"],
        slideLayouts: [CONTENT.file.sldLayoutId, CONTENT.file.sldLayoutId],
      }),
    },
  };
}

async function submitAndApply(
  changes: unknown[],
): Promise<PowerPointApplyResult> {
  const staged = await createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    presentationName: () => "Fictive board",
    identity: () => "https://files.example/fictive.pptx",
    mac: () => true,
  })(
    { intent: "Rework the deck", changes },
    { toolCallId: "call-1", messageId: "m1", chatId: "c1" },
  );
  expect(staged).toMatchObject({ ok: true });
  const answer = await createPowerPointApplyExecutor({
    readEnabled: () => true,
    identity: () => "https://files.example/fictive.pptx",
  })(
    { proposal_call_id: "call-1", draft_id: "call-1", confirmation: null },
    { toolCallId: "call-1.apply", messageId: "m1", chatId: "c1" },
  );
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: PowerPointApplyResult }).result;
}

const addSlide = (
  layoutId: string,
  fill: { key: string; paragraphs: string[] }[],
) => ({ op: "add_slide", layoutId, afterSlideId: "end", fill });
const withFooter = (
  text: string,
  more: { key: string; paragraphs: string[] }[] = [],
) => [
  { key: "title", paragraphs: [text] },
  ...more,
  { key: "idx:11", paragraphs: ["Fictive board"] },
];

/** The outcome note under the apply, read from an answer that stores `result`. */
function renderNote(result: PowerPointApplyResult) {
  mockUseChatContext.mockReturnValue({
    messages: {
      answer: {
        id: "answer",
        role: "assistant",
        content: [
          {
            content_type: "tool_use",
            tool_call_id: "call-1",
            tool_name: "powerpoint_submit_changes",
            status: "success",
            input: {},
            output: { status: "success", result: { status: "awaiting_user" } },
          },
          {
            content_type: "tool_use",
            tool_call_id: "call-1.apply",
            tool_name: "powerpoint_apply_changes",
            status: "success",
            input: {},
            output: { status: "success", result },
          },
        ],
      },
    },
  });
  const outcome = {
    callId: "call-1.apply",
    toolName: "powerpoint_apply_changes",
    submissionCallId: "call-1",
    title: "Change “Fictive board”",
    state: { kind: "applied", changed: 1, undoSteps: 1 },
  } as ChainedApplyOutcomeNoteProps["outcome"];
  return render(
    <PowerPointApplyOutcomeNote messageId="answer" outcome={outcome} />,
  );
}

const items = () =>
  screen.queryAllByRole("listitem").map((item) => item.textContent);

describe("open checks of the last change", () => {
  it("shows a missing footer on a new content slide, never on a new title or closing slide", async () => {
    installFakePowerPoint(await openDeck(2));
    const done = await submitAndApply([
      addSlide(TITLE_SLIDE.live.id, withFooter("Fictive board review")),
      addSlide(
        CONTENT.live.id,
        withFooter("Revenue", [{ key: "idx:1", paragraphs: ["Up 4 %"] }]),
      ),
      addSlide(CLOSING.live.id, withFooter("Thank you")),
    ]);
    expect(done).toMatchObject({ status: "applied", needs_follow_up: false });
    // The result's checks still name all three; the open checks only the content slide.
    expect(done.slides?.map((item) => item.checks?.footers)).toEqual([
      "missing",
      "missing",
      "missing",
    ]);
    expect(done.openChecks).toEqual({ noFooter: [4] });
    renderNote(done);
    expect(items()).toEqual(["Slide 4 has no footer line"]);
  });

  it("never shows a missing footer on a closing slide on a title-only layout with a big title and a subline", async () => {
    installFakePowerPoint(await openDeck(2));
    const done = await submitAndApply([
      addSlide(
        CONTENT.live.id,
        withFooter("Revenue", [{ key: "idx:1", paragraphs: ["Up 4 %"] }]),
      ),
      addSlide(
        HOUSE_CLOSING.live.id,
        withFooter("Thank you", [
          { key: "idx:13", paragraphs: ["Questions welcome"] },
        ]),
      ),
    ]);
    expect(done).toMatchObject({ status: "applied", needs_follow_up: false });
    expect(done.slides?.map((item) => item.checks?.footers)).toEqual([
      "missing",
      "missing",
    ]);
    expect(done.openChecks).toEqual({ noFooter: [3] });
    renderNote(done);
    expect(items()).toEqual(["Slide 3 has no footer line"]);
  });

  it("leaves an empty title out, which asks for a model round already", async () => {
    installFakePowerPoint(await openDeck(2));
    const done = await submitAndApply([
      addSlide(HOUSE_CLOSING.live.id, [
        { key: "idx:13", paragraphs: ["Questions welcome"] },
        { key: "idx:11", paragraphs: ["Fictive board"] },
      ]),
    ]);
    expect(done).toMatchObject({ status: "applied", needs_follow_up: true });
    expect(
      done.slides?.[0]?.checks?.emptyPlaceholders.map((item) => item.type),
    ).toEqual(["Title"]);
    expect(done.openChecks).toBeUndefined();
  });

  it("lists the empty placeholders twelve re-laid-out slides leave on three of them, without a model round", async () => {
    const deck = await openDeck(12);
    installFakePowerPoint(deck);
    const target = (i: number) =>
      i === 0 || i === 8 ? TEXT : i === 1 ? AGENDA : TITLE_ONLY;
    const done = await submitAndApply(
      deck.slides.map((item, i) => ({
        op: "change_layout",
        slideId: item.id,
        layoutId: target(i).live.id,
      })),
    );
    expect(done).toMatchObject({ status: "applied", needs_follow_up: false });
    expect(done.slides).toHaveLength(12);
    expect(
      done.slides?.filter(
        (item) => (item.checks?.emptyPlaceholders.length ?? 0) > 0,
      ),
    ).toHaveLength(3);
    expect(done.openChecks).toEqual({
      emptyPlaceholders: { "1": 1, "2": 3, "9": 1 },
    });
    renderNote(done);
    expect(screen.getByTestId("powerpoint-check-this")).toBeTruthy();
    expect(items()).toEqual([
      "Slide 1: 1 empty text placeholder",
      "Slide 2: 3 empty text placeholders",
      "Slide 9: 1 empty text placeholder",
    ]);
  });

  it("keeps the receipt field under 512 bytes for 30 re-laid-out slides", async () => {
    const deck = await openDeck(30);
    installFakePowerPoint(deck);
    const done = await submitAndApply(
      deck.slides.map((item) => ({
        op: "change_layout",
        slideId: item.id,
        layoutId: AGENDA.live.id,
      })),
    );
    expect(done.needs_follow_up).toBe(false);
    expect(Object.keys(done.openChecks?.emptyPlaceholders ?? {})).toHaveLength(
      30,
    );
    expect(
      new TextEncoder().encode(JSON.stringify(done.openChecks)).length,
    ).toBeLessThan(512);
    // The note names ten slides and counts the rest.
    renderNote(done);
    expect(items()).toEqual([
      ...Array.from(
        { length: 10 },
        (_, i) => `Slide ${i + 1}: 3 empty text placeholders`,
      ),
      "20 more slides to check",
    ]);
  });

  it("adds nothing where the slides leave nothing open, and shows no note for it", async () => {
    const deck = await openDeck(2);
    installFakePowerPoint(deck);
    const done = await submitAndApply([
      {
        op: "change_layout",
        slideId: deck.slides[0].id,
        layoutId: TITLE_ONLY.live.id,
      },
    ]);
    expect(done).toMatchObject({ status: "applied", needs_follow_up: false });
    expect(done.openChecks).toBeUndefined();
    renderNote(done);
    expect(screen.queryByTestId("powerpoint-check-this")).toBeNull();
  });

  it("reads only well-formed entries of a stored result, and counts the slides past the cap", () => {
    renderNote({
      status: "applied",
      needs_follow_up: false,
      openChecks: {
        emptyPlaceholders: { "3": 2, x: 5, "4": -1, "5": 1.5 },
        noFooter: [5, "6", 0] as number[],
        moreSlides: 2,
      },
    });
    expect(items()).toEqual([
      "Slide 3: 2 empty text placeholders",
      "Slide 5 has no footer line",
      "2 more slides to check",
    ]);
  });
});
