import { cleanup, render, screen } from "@testing-library/react";
import * as CFB from "cfb";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { activateEnglish } from "../../../test/helpers/chatCatalogs";
import { BOARD, boardDeck } from "../../../test/mocks/powerpoint/boardDeck";
import {
  applyChange,
  issueCodes,
  submitChange,
} from "../../../test/mocks/powerpoint/changeRun";
import { removeFakePowerPoint } from "../../../test/mocks/powerpoint/fakePowerPoint";
import { buildSlideExport } from "../../../test/mocks/powerpoint/slideExportFixture";
import { forgetPowerPointChangesForTests } from "../../utils/powerpointAcceptedChanges";
import { resetPowerPointApplyForTests } from "../../utils/powerpointApplyCall";
import { forgetLayoutAnalysesForTests } from "../../utils/powerpointLayouts";
import { PowerPointApplyOutcomeNote } from "../PowerPointApplyOutcomeNote";
import { PowerPointApprovalItemCard } from "../PowerPointApprovalItemCard";

import type {
  FakeDeck,
  FakeSlide,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type {
  ApprovalItemCardProps,
  ChainedApplyOutcomeNoteProps,
} from "@erato/frontend/library";
import type { ReactNode } from "react";

const { mockUseChatContext } = vi.hoisted(() => ({
  mockUseChatContext: vi.fn(),
}));

vi.mock("@erato/frontend/library", async () => {
  const mock = await import("../../../test/helpers/eratoLibraryMock");
  const { chatCatalogStubs } = await import(
    "../../../test/helpers/chatCatalogs"
  );
  return mock.createEratoLibraryMock({
    ...chatCatalogStubs(),
    useChatContext: () => mockUseChatContext(),
  });
});

const [S1, S2, S3] = BOARD;

beforeAll(() => activateEnglish());
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  resetPowerPointApplyForTests();
});
afterEach(() => {
  cleanup();
  removeFakePowerPoint();
  activateEnglish();
});

/** The tags a package carries on its slide, as an insert that keeps them would show them. */
function packageTags(bytes: Uint8Array): Record<string, string> {
  const archive = CFB.read(bytes, { type: "array" });
  const tags: Record<string, string> = {};
  archive.FullPaths.forEach((name, i) => {
    const content = archive.FileIndex[i].content;
    if (!content || !/ppt\/tags\/.*\.xml$/.test(name)) return;
    const xml = new TextDecoder().decode(content as Uint8Array);
    for (const match of xml.matchAll(/<p:tag name="([^"]+)" val="([^"]*)"\/>/g))
      tags[match[1]] = match[2];
  });
  return tags;
}

/**
 * The board deck with a fictive list on slide 2; slide 3 exports as its fixture, hidden, and
 * an insert puts in a copy of the target slide whose export is the inserted package.
 */
function deck(): FakeDeck {
  const fake = boardDeck();
  fake.slides[1].shapes.push({
    id: "21",
    name: "Decisions",
    type: "TextBox",
    text: ["Approve budget", "Capex of 24 m", "Launch wave 2"].join("\r"),
    left: 60,
    top: 330,
    width: 600,
    height: 40,
    paragraphs: [1, 2, 1].map((level) => ({ level, bullet: "•" })),
  });
  fake.slideExports = {
    [S3]: buildSlideExport({ sldId: 258, hidden: true, notes: [] }),
  };
  fake.insertedSlides = (base64, options) => {
    const target = fake.slides.find(
      (slide) => slide.id === options?.targetSlideId,
    )!;
    const exported = Uint8Array.from(atob(base64), (char) =>
      char.charCodeAt(0),
    );
    const copy: FakeSlide = {
      ...target,
      shapes: target.shapes.map((shape) => ({ ...shape, tags: undefined })),
      tags: packageTags(exported),
      exported,
    };
    return [copy];
  };
  return fake;
}

function stored(receipt: unknown, result?: unknown) {
  mockUseChatContext.mockReturnValue({
    messages: {
      m1: {
        id: "m1",
        role: "assistant",
        content: [
          {
            content_type: "tool_use",
            tool_call_id: "sub",
            tool_name: "powerpoint_submit_changes",
            status: "success",
            input: {},
            output: { status: "success", result: receipt },
          },
          ...(result
            ? [
                {
                  content_type: "tool_use",
                  tool_call_id: "sub.apply",
                  tool_name: "powerpoint_apply_changes",
                  status: "success",
                  input: {},
                  output: { status: "success", result },
                },
              ]
            : []),
        ],
      },
    },
  });
}

/** The card's lines in reading order: list items and paragraphs. */
function lines(root: Element): string[] {
  const out: string[] = [];
  const walk = (element: Element) => {
    if (element.tagName === "LI") {
      out.push(
        [...element.childNodes]
          .filter((node) => !(node instanceof Element && node.tagName === "UL"))
          .map((node) => node.textContent)
          .join(""),
      );
      [...element.children]
        .filter((child) => child.tagName === "UL")
        .forEach(walk);
      return;
    }
    if (element.tagName === "P" || /^H\d$/.test(element.tagName)) {
      out.push(element.textContent ?? "");
      return;
    }
    [...element.children].forEach(walk);
  };
  walk(root);
  return out;
}

async function approvalLines(receipt: unknown) {
  stored(receipt);
  const { container } = render(
    <PowerPointApprovalItemCard
      {...({
        item: {
          approval_id: "sub.apply",
          tool_call_id: "sub.apply",
          tool_name: "powerpoint_apply_changes",
          input: { proposal_call_id: "sub" },
          display: { title: "Change" },
          child: null,
          follows: { proposal_call_id: "sub", decide_on_screen: false },
        },
        serverId: "powerpoint",
        messageId: "m1",
        chatId: "c1",
        allowAlways: true,
        status: "pending",
        resolvedLabel: undefined,
        isBusy: false,
        onDecide: vi.fn(),
        renderDefault: (options?: { note?: ReactNode }) => (
          <div>{options?.note}</div>
        ),
      } as unknown as ApprovalItemCardProps)}
    />,
  );
  await screen.findByTestId("powerpoint-change-list");
  const shown = lines(container);
  cleanup();
  return shown;
}

async function resultLines(receipt: unknown, result: Record<string, unknown>) {
  stored(receipt, result);
  const { container } = render(
    <PowerPointApplyOutcomeNote
      messageId="m1"
      outcome={
        {
          callId: "sub.apply",
          toolName: "powerpoint_apply_changes",
          submissionCallId: "sub",
          title: "Change",
          state: {
            kind: "applied",
            changed: result.changes_made,
            undoSteps: result.undo_steps,
          },
        } as unknown as ChainedApplyOutcomeNoteProps["outcome"]
      }
    />,
  );
  await screen.findAllByTestId("powerpoint-change-list");
  const shown = lines(container);
  cleanup();
  return shown;
}

/** The "Slide N" heading a line sits under, or null for the deck's own lines. */
function slideOf(shown: readonly string[], needle: string): string | null {
  const at = shown.findIndex((line) => line.includes(needle));
  expect(at).toBeGreaterThanOrEqual(0);
  for (let i = at; i >= 0; i--)
    if (/^Slide \d+$/.test(shown[i])) return shown[i];
  return null;
}

// The items' own lines (the shape's label quotes its text too).
const REMOVED = "Remove the paragraph “Capex of 24 m”";
const SHOWN = "Show in the slide show again";

const count = (shown: readonly string[], needle: string) =>
  shown.filter((line) => line.includes(needle)).length;

describe("a slide round trip beside a removed paragraph", () => {
  it("names every change once on both cards, by slide before the change and after it", async () => {
    const { answer, callId } = await submitChange(
      deck(),
      [
        { op: "delete_slide", slideId: S1 },
        {
          op: "set_paragraph",
          slideId: S2,
          shapeId: "21",
          paragraph: 1,
          old: "Capex of 24 m",
          text: "",
          level: null,
        },
        { op: "unhide_slide", slideId: S3 },
      ],
      { language: "en" },
    );
    expect(answer).toMatchObject({ ok: true });
    const receipt = (answer as unknown as { result: unknown }).result;
    const result = (await applyChange(callId)) as unknown as Record<
      string,
      unknown
    >;
    expect(result).toMatchObject({ status: "applied" });

    const before = await approvalLines(receipt);
    const after = await resultLines(receipt, result);
    for (const shown of [before, after]) {
      expect(count(shown, REMOVED)).toBe(1);
      expect(count(shown, SHOWN)).toBe(1);
    }
    expect(count(before, "Delete this slide")).toBe(1);
    expect(count(after, "Former slide 1 (“Board review”) deleted")).toBe(1);
    // The copies note names the copy where it is after the change too.
    expect(count(after, "Slide 2 is replaced by an updated copy")).toBe(1);
    // While the card asks: positions before the change.
    expect(slideOf(before, REMOVED)).toBe("Slide 2");
    expect(slideOf(before, SHOWN)).toBe("Slide 3");
    // After it: slide 1 went, and the copy that replaced slide 3 is slide 2.
    expect(slideOf(after, REMOVED)).toBe("Slide 1");
    expect(slideOf(after, SHOWN)).toBe("Slide 2");
  });

  it("refuses a paragraph removal on the slide the round trip replaces, so no card shows either twice", async () => {
    const fake = deck();
    fake.slideExports![S2] = buildSlideExport({ sldId: 257, notes: [] });
    const { answer } = await submitChange(
      fake,
      [
        { op: "hide_slide", slideId: S2 },
        {
          op: "set_paragraph",
          slideId: S2,
          shapeId: "21",
          paragraph: 1,
          old: "Capex of 24 m",
          text: "",
          level: null,
        },
      ],
      { language: "en" },
    );
    expect(issueCodes(answer)).toEqual([["/changes/1", "conflict"]]);
  });
});
