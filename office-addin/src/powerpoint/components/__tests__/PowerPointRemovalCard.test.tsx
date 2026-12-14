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

import { activateEnglish } from "../../../test/helpers/chatCatalogs";
import { cardText } from "../../../test/helpers/powerpointCard";
import { BOARD, boardDeck } from "../../../test/mocks/powerpoint/boardDeck";
import {
  applyChange,
  submitChange,
} from "../../../test/mocks/powerpoint/changeRun";
import { removeFakePowerPoint } from "../../../test/mocks/powerpoint/fakePowerPoint";
import { forgetPowerPointChangesForTests } from "../../utils/powerpointAcceptedChanges";
import { resetPowerPointApplyForTests } from "../../utils/powerpointApplyCall";
import {
  powerpointCardView,
  mayCollapse,
} from "../../utils/powerpointCardView";
import { forgetLayoutAnalysesForTests } from "../../utils/powerpointLayouts";
import { PowerPointApplyOutcomeNote } from "../PowerPointApplyOutcomeNote";
import { PowerPointApprovalItemCard } from "../PowerPointApprovalItemCard";

import type {
  FakeDeck,
  FakeShape,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { CardItem } from "../../utils/powerpointCardItems";
import type { CardReceipt } from "../../utils/powerpointCardReceipt";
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

const [S1, S2, S3, S4] = BOARD;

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

type Receipt = Record<string, unknown> & {
  approval_preview: { items: CardItem[] };
};

/** A fictive list on slide 2, each item at its level with a bullet. */
const ITEMS = [
  "Approve budget",
  "Capex of 24 m",
  "Launch wave 2",
  "Note risks",
];
function listDeck(extra: Partial<FakeShape> = {}, text = ITEMS.join("\r")) {
  const deck = boardDeck();
  deck.slides[1].shapes.push({
    id: "21",
    name: "Decisions",
    type: "TextBox",
    text,
    left: 60,
    top: 330,
    width: 600,
    height: 40,
    paragraphs: [1, 2, 1, 2].map((level) => ({ level, bullet: "•" })),
    ...extra,
  });
  return deck;
}
const remove = (slideId: string, paragraph: number, old: string) => ({
  op: "set_paragraph",
  slideId,
  shapeId: "21",
  paragraph,
  old,
  text: "",
  level: null,
});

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
    if (element.tagName === "P") {
      out.push(element.textContent ?? "");
      return;
    }
    [...element.children].forEach(walk);
  };
  walk(root);
  return out;
}

async function run(deck: FakeDeck, changes: unknown[], language = "de") {
  const { answer, callId } = await submitChange(deck, changes, { language });
  expect(answer).toMatchObject({ ok: true });
  const receipt = (answer as unknown as { result: Receipt }).result;
  const result = (await applyChange(callId)) as unknown as Record<
    string,
    unknown
  >;
  return { receipt, result };
}

function outcomeOf(result: Record<string, unknown>) {
  return {
    callId: "sub.apply",
    toolName: "powerpoint_apply_changes",
    submissionCallId: "sub",
    title: "Change",
    state:
      result.status === "partial"
        ? {
            kind: "partial",
            changed: result.changes_made,
            leftOut: result.changes_left_out,
            undoSteps: result.undo_steps,
          }
        : {
            kind: "applied",
            changed: result.changes_made,
            undoSteps: result.undo_steps,
          },
  } as unknown as ChainedApplyOutcomeNoteProps["outcome"];
}

async function resultLines(receipt: Receipt, result: Record<string, unknown>) {
  stored(receipt, result);
  const { container } = render(
    <PowerPointApplyOutcomeNote messageId="m1" outcome={outcomeOf(result)} />,
  );
  await screen.findAllByTestId("powerpoint-change-list");
  return lines(container);
}

async function approvalLines(receipt: Receipt) {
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

describe("a removed paragraph on the cards", () => {
  it("says the paragraph goes, in the conversation's language, on both cards, and never collapses", async () => {
    const { receipt, result } = await run(listDeck(), [
      remove(S2, 1, "Capex of 24 m"),
    ]);
    const item = receipt.approval_preview.items[0];
    expect(item).toMatchObject({
      kind: "remove_paragraph",
      old: "Capex of 24 m",
    });
    expect(mayCollapse(item)).toBe(false);
    for (const shown of [
      await approvalLines(receipt),
      await resultLines(receipt, result),
    ]) {
      expect(shown).toContain("Absatz „Capex of 24 m“ entfernen");
      expect(shown.join("\n")).not.toMatch(/leeren|Empty the paragraph/);
    }
  });

  it("says a blank line goes without quoting it", async () => {
    const { receipt } = await run(
      listDeck({}, "Approve budget\r\rNote risks"),
      [remove(S2, 1, "")],
      "en",
    );
    expect(cardText(receipt)).toContain("Remove a blank line");
    expect(cardText(receipt)).not.toMatch(/“\s*\/?\s*”/);
  });

  it("lists a removal the check found not as intended as not made", async () => {
    // The neighbour's level is not written back: the check sees it changed.
    const { receipt, result } = await run(
      listDeck({ paragraphFormatsStay: true }),
      [remove(S2, 0, "Approve budget")],
      "en",
    );
    expect(result).toMatchObject({
      status: "partial",
      not_made_items: [0],
      changes_made: 0,
      changes_left_out: 1,
    });
    expect(await resultLines(receipt, result)).toEqual(
      expect.arrayContaining([
        "Not made",
        "Remove the paragraph “Approve budget”",
      ]),
    );
  });

  it("lists a removal the check could not read back as not confirmed, and counts it as left out", async () => {
    // PowerPoint does not hand over the bullets: the merge cannot be checked.
    const { receipt, result } = await run(
      listDeck({ bulletsUnread: true }),
      [remove(S2, 0, "Approve budget")],
      "en",
    );
    expect(result).toMatchObject({
      status: "partial",
      unconfirmed_items: [0],
      changes_made: 0,
      changes_left_out: 1,
    });
    expect(result).not.toHaveProperty("not_made_items");
    const shown = await resultLines(receipt, result);
    expect(shown).toEqual(
      expect.arrayContaining([
        "Not confirmed – please check",
        "Remove the paragraph “Approve budget”",
      ]),
    );
  });

  it("words the bullet a removal changed by the shape's label, in the conversation's language", async () => {
    const deck = listDeck({
      paragraphs: [
        { level: 1 },
        { level: 2, bullet: "•" },
        { level: 1, bullet: "•" },
        { level: 2, bullet: "•" },
      ],
    });
    const { receipt, result } = await run(deck, [
      remove(S2, 0, "Approve budget"),
    ]);
    const check = (await resultLines(receipt, result)).find((line) =>
      line.includes("Aufzählungszeichen"),
    );
    expect(check).toBe(
      "Folie 2: Text „Approve budget / Capex of 24 m…“: das Entfernen eines Absatzes hat das Aufzählungszeichen der Zeile daneben geändert. Bitte von Hand zurücksetzen (Start > Aufzählungszeichen).",
    );
  });
});

describe("a removal not made next to a renumbered reference", () => {
  it("lists the renumbering as made and only the removal as not made", async () => {
    // Slide 3 goes, so the old slide 4 is slide 3: the first line goes, the second is renumbered.
    // PowerPoint keeps the removed line's break: the removal is not made, the renumbering is.
    const deck = boardDeck();
    deck.slides[0].shapes.push({
      id: "21",
      name: "Note",
      type: "TextBox",
      text: "Intro\rDetails: see slide 3\rDetails: see slide 4",
      left: 60,
      top: 330,
      width: 600,
      height: 40,
      breaksStay: true,
    });
    const { receipt, result } = await run(
      deck,
      [
        { op: "delete_slide", slideId: S3 },
        remove(S1, 1, "Details: see slide 3"),
        {
          op: "replace_text",
          slideId: S1,
          shapeId: "21",
          find: "see slide 4",
          replace: "see slide 3",
          occurrence: null,
        },
      ],
      "en",
    );
    expect(result).toMatchObject({ status: "partial", not_made_items: [1] });
    const shown = await resultLines(receipt, result);
    const notMade = shown.indexOf("Not made");
    expect(notMade).toBeGreaterThan(0);
    expect(shown.slice(0, notMade)).toContain("“see slide 4” → “see slide 3”");
    expect(shown.slice(notMade)).toEqual(
      expect.arrayContaining(["Remove the paragraph “Details: see slide 3”"]),
    );
    expect(shown.slice(notMade)).not.toContain("“see slide 4” → “see slide 3”");
  });
});

describe("one name per shape on the result card", () => {
  it("names a reference's shape as its changes are named, not by its text after the change", async () => {
    const deck = boardDeck();
    deck.slides[0].shapes.push({
      id: "21",
      name: "Note",
      type: "TextBox",
      text: "Intro\rSee slide 4\rSee slide 2",
      left: 60,
      top: 330,
      width: 600,
      height: 40,
    });
    const { receipt, result } = await run(deck, [
      { op: "move_slide", slideId: S4, afterSlideId: S1 },
      remove(S1, 0, "Intro"),
    ]);
    const shown = await resultLines(receipt, result);
    const label = "Text „Intro / See slide 4 / See slide…“";
    expect(shown).toContain(label);
    const references = shown.filter((line) =>
      line.includes("Foliennummer führt womöglich"),
    );
    expect(references.length).toBeGreaterThan(0);
    for (const line of references)
      expect(line.startsWith(`Folie 1: ${label}`)).toBe(true);
  });
});

describe("copy warnings several slides share", () => {
  it("says each once for all of them, and one a single slide has under it", () => {
    const receipt: CardReceipt = {
      language: "en",
      items: [],
      notes: [],
      warnings: [
        { kind: "copy_risk", slide: 3 },
        { kind: "copy_links", slide: 3, references: null },
        { kind: "copy_risk", slide: 2 },
        { kind: "copy_links", slide: 2, references: null },
        { kind: "copy_losses", slide: 4 },
      ],
      undoSteps: 0,
      mac: false,
    };
    const view = powerpointCardView(receipt, [], 0);
    expect(view.groups.map((group) => [group.slide, group.warnings])).toEqual([
      [4, ["The copy may lack the slide's speaker notes and comments."]],
    ]);
    expect(view.tail).toEqual([
      "Comments on slides 2, 3 may not come along to the copies.",
      "Links, zooms and custom shows that lead to slides 2, 3 will no longer reach them once the copies replace them.",
    ]);
  });
});

describe("the result card's notes", () => {
  it("names the slides of a note where they are after the change", () => {
    const receipt: CardReceipt = {
      language: "en",
      items: [],
      notes: [{ kind: "copies", slides: [2] }],
      warnings: [],
      undoSteps: 2,
      mac: false,
    };
    const tail = (renumber?: (slide: number) => number | null) =>
      powerpointCardView(receipt, [], 0, renumber ? { renumber } : {}).tail[0];
    expect(tail()).toMatch(/^Slide 2 is replaced/);
    expect(tail((slide) => (slide === 2 ? 3 : slide))).toMatch(
      /^Slide 3 is replaced/,
    );
  });
});
