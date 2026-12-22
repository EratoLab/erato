import { i18n } from "@lingui/core";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import { messages as deMessages } from "../../../locales/de/messages.json";
import {
  activateEnglish,
  catalogControl,
} from "../../../test/helpers/chatCatalogs";
import {
  applyChange,
  submitChange,
} from "../../../test/mocks/powerpoint/changeRun";
import {
  DEFAULT_NAMES_DECK,
  defaultNamesDeck,
} from "../../../test/mocks/powerpoint/defaultNamesDeck";
import { removeFakePowerPoint } from "../../../test/mocks/powerpoint/fakePowerPoint";
import { forgetPowerPointChangesForTests } from "../../utils/powerpointAcceptedChanges";
import { powerpointUndoText } from "../../utils/powerpointApprovalPreview";
import { cardChangeCount } from "../../utils/powerpointCardItems";
import { cardItemText } from "../../utils/powerpointCardText";
import { forgetLayoutAnalysesForTests } from "../../utils/powerpointLayouts";
import { PowerPointApplyOutcomeNote } from "../PowerPointApplyOutcomeNote";
import { PowerPointApprovalItemCard } from "../PowerPointApprovalItemCard";

import type { FakeDeck } from "../../../test/mocks/powerpoint/fakePowerPoint";
import type { CardItem } from "../../utils/powerpointCardItems";
import type {
  ApprovalItemCardProps,
  ChainedApplyOutcomeNoteProps,
} from "@erato/frontend/library";
import type { Messages } from "@lingui/core";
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

const [, S2, S3, S4, S5, S6, S7, S8] = DEFAULT_NAMES_DECK;

beforeAll(() => activateEnglish());
afterEach(() => {
  cleanup();
  removeFakePowerPoint();
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
  catalogControl.hang = false;
  activateEnglish();
});

const CELLS = {
  op: "edit_table",
  slideId: S3,
  shapeId: "4",
  cells: [
    { row: 1, column: 2, old: "172,4", text: "176,0" },
    { row: 2, column: 2, old: "87,7", text: "84,1" },
  ],
};
const replace = (
  slideId: string,
  shapeId: string,
  find: string,
  to: string,
) => ({
  op: "replace_text",
  slideId,
  shapeId,
  find,
  replace: to,
  occurrence: null,
});
const MOVES = [
  { op: "move_slide", slideId: S6, afterSlideId: S4 },
  { op: "move_slide", slideId: S7, afterSlideId: S4 },
];
// Cells, a text, two slides that move before slide 5, slide 5's text and a deleted slide 8.
const MIX = [
  CELLS,
  replace(S3, "6", "14,0 %", "16,4 %"),
  ...MOVES,
  replace(S5, "3", "siehe Folie 6", "siehe Folie 5"),
  { op: "delete_slide", slideId: S8 },
];

type Receipt = Record<string, unknown> & {
  approval_preview: { summary: string; items: CardItem[] };
};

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

/** The outcome as the frontend reads it from the apply's result. */
function outcomeOf(
  result: Record<string, unknown> | null,
): ChainedApplyOutcomeNoteProps["outcome"] {
  const state =
    result === null
      ? { kind: "unconfirmed", undoSteps: 0, paneGone: true }
      : result.status === "partial"
        ? {
            kind: "partial",
            changed: result.changes_made,
            leftOut: result.changes_left_out,
            undoSteps: result.undo_steps,
          }
        : result.status === "unconfirmed"
          ? { kind: "unconfirmed", undoSteps: result.undo_steps }
          : {
              kind: "applied",
              changed: result.changes_made,
              undoSteps: result.undo_steps,
            };
  return {
    callId: "sub.apply",
    toolName: "powerpoint_apply_changes",
    submissionCallId: "sub",
    title: "Change “Vorstand Q3”",
    state,
  } as unknown as ChainedApplyOutcomeNoteProps["outcome"];
}

/** What a card shows, line by line. */
function lines(root: Element): string[] {
  const out: string[] = [];
  const walk = (element: Element) => {
    // The generic card's own buttons are not the change list's.
    if (element.hasAttribute("data-decision")) return;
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
    if (["P", "BUTTON"].includes(element.tagName)) {
      out.push(element.textContent ?? "");
      return;
    }
    [...element.children].forEach(walk);
  };
  walk(root);
  return out;
}

async function run(
  changes: unknown[],
  deck = defaultNamesDeck(),
  between: (deck: FakeDeck) => void = () => {},
): Promise<{ receipt: Receipt; result: Record<string, unknown> }> {
  const { answer, callId } = await submitChange(deck, changes, {
    language: "de",
  });
  expect(answer).toMatchObject({ ok: true });
  const receipt = (answer as unknown as { result: Receipt }).result;
  // What the user does in the deck between the card and Apply.
  between(deck);
  const result = (await applyChange(callId)) as unknown as Record<
    string,
    unknown
  >;
  return { receipt, result };
}

const undoLine = (steps: unknown) =>
  `Zum Rückgängigmachen: auf die Folie klicken, dann ${steps === 1 ? "einmal" : `${String(steps)}-mal`} Ctrl+Z drücken.`;

async function showResult(
  receipt: Receipt,
  result: Record<string, unknown> | null,
) {
  stored(receipt, result ?? undefined);
  const { container } = render(
    <PowerPointApplyOutcomeNote messageId="m1" outcome={outcomeOf(result)} />,
  );
  await screen.findAllByTestId("powerpoint-change-list");
  return lines(container);
}

describe("the result card", () => {
  it("lists as made what the checks confirmed, as not made, worded as planned, what they found not as intended, and numbers slides as the deck has them", async () => {
    // The cell writes fail after the texts landed; the moves and the delete then are not made.
    const { receipt, result } = await run(MIX, {
      ...defaultNamesDeck(),
      failWrite: "cell",
    });
    expect(result).toMatchObject({
      status: "partial",
      changes_made: 2,
      changes_left_out: 5,
      not_made_items: [0, 1, 2, 5],
      // No slide moved: the apply says so, and the card does not number by the plan.
      positions: {},
    });
    expect(result).not.toHaveProperty("unconfirmed_items");
    expect(await showResult(receipt, result)).toEqual([
      "Folie 3",
      "Text „Nordamerika wächst um 14,0 %, APAC…“",
      "„14,0 %“ → „16,4 %“",
      "Folie 5",
      "Text „Risiken: siehe Folie 6 / Budget 2027:…“",
      "„siehe Folie 6“ → „siehe Folie 5“",
      "Not made",
      "Folien 6–7 werden Folien 5–6, in dieser Reihenfolge",
      "Folie 3",
      "Tabelle „Region | GJ2025 | GJ2026“",
      "Nordamerika · GJ2026: „172,4“ → „176,0“",
      "APAC · GJ2026: „87,7“ → „84,1“",
      "Folie 8",
      "Diese Folie löschen („Anhang“)",
      undoLine(result.undo_steps),
    ]);
  });

  it("lists nothing as made, names no undo count and keeps the card's slide numbers where the pane closed or could not check", async () => {
    const { answer } = await submitChange(
      defaultNamesDeck(),
      [CELLS, ...MOVES, replace(S5, "3", "siehe Folie 6", "siehe Folie 5")],
      { language: "de" },
    );
    const receipt = (answer as unknown as { result: Receipt }).result;
    // The pane closed before it heard back; the write ran, but reading it back failed.
    for (const result of [
      null,
      { status: "unconfirmed", reason: "host_error:verify", undo_steps: 2 },
    ]) {
      const shown = await showResult(receipt, result);
      expect(shown).toEqual([
        "Not confirmed – please check",
        "Folien 6–7 werden Folien 5–6, in dieser Reihenfolge",
        "Folie 3",
        "Tabelle „Region | GJ2025 | GJ2026“",
        "Nordamerika · GJ2026: „172,4“ → „176,0“",
        "APAC · GJ2026: „87,7“ → „84,1“",
        // Where the slides are is not known: the number the card showed, not the plan's 7.
        "Folie 5",
        "Text „Risiken: siehe Folie 6 / Budget 2027:…“",
        "„siehe Folie 6“ → „siehe Folie 5“",
      ]);
      expect(shown.join("\n")).not.toMatch(/Rückgängig|undo/i);
      cleanup();
    }
  });

  it("numbers slides as they are while the card asks, and as they are after the change on the result card", async () => {
    const changes = [
      ...MOVES,
      replace(S5, "3", "siehe Folie 6", "siehe Folie 5"),
    ];
    const { receipt, result } = await run(changes);
    // Before the change the text is on slide 5; the moves put two slides before it.
    stored(receipt);
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    expect(lines(container)).toContain("Folie 5");
    cleanup();
    const after = await showResult(receipt, result);
    expect(after).toContain("Folie 7");
    expect(after).not.toContain("Folie 5");
    expect(after).toContain(
      "Folien 6–7 werden Folien 5–6, in dieser Reihenfolge",
    );
  });

  it("says where the slides are where the user moved one between the card and Apply", async () => {
    // Slide 2 goes to the end before Apply: everything after it is one place further up.
    const { receipt, result } = await run(MIX, defaultNamesDeck(), (deck) => {
      const at = deck.slides.findIndex((slide) => slide.id === S2);
      deck.slides.push(...deck.slides.splice(at, 1));
    });
    expect(result).toMatchObject({ status: "applied" });
    const shown = await showResult(receipt, result);
    expect(shown.slice(0, 2)).toEqual([
      "Folien 6–7 werden Folien 4–5, in dieser Reihenfolge",
      "Bisherige Folie 8 („Anhang“) gelöscht",
    ]);
    expect(shown).toEqual(expect.arrayContaining(["Folie 2", "Folie 6"]));
    expect(shown).not.toContain("Folie 3");
  });

  it("counts the changes in a line of its own, as the outcome counts the changes made", async () => {
    const { receipt, result } = await run([
      CELLS,
      replace(S3, "6", "14,0 %", "16,4 %"),
      replace(S3, "6", "3,2 %", "−1,1 %"),
      ...MOVES,
      replace(S5, "3", "siehe Folie 6", "siehe Folie 5"),
    ]);
    const count = cardChangeCount(receipt.approval_preview.items);
    expect(count).toBe(7);
    // The summary is the model's sentence; the pane's count is not in it.
    expect(receipt.approval_preview.summary).toBe("Tidy the board deck.");
    stored(receipt);
    render(<PowerPointApprovalItemCard {...approvalProps()} />);
    expect(
      (await screen.findByTestId("powerpoint-change-count")).textContent,
    ).toBe("7 Änderungen auf 4 Folien.");
    // The outcome row's "N changes made" reads this, not the length of the model's list.
    expect(result).toMatchObject({
      status: "applied",
      changes_made: 7,
      changes_left_out: 0,
    });
    expect((result.changed as unknown[]).length).not.toBe(7);
  });

  it("keeps every item in its place where the receipt has one it cannot read", async () => {
    const receipt = receiptWith([
      text(2, 0),
      { kind: "a_later_kind", slide: 3, what: "?" },
      text(4, 2),
    ]);
    const result = {
      status: "partial",
      changes_made: 2,
      changes_left_out: 1,
      not_made_items: [2],
      positions: {},
      undo_steps: 1,
    };
    expect(await showResult(receipt as unknown as Receipt, result)).toEqual([
      "Slide 2",
      "Text “Agenda”",
      "“old 0” → “new 0”",
      "Slide 3",
      "Another change, which this version of the pane cannot describe",
      "Not made",
      "Slide 4",
      "Text “Agenda”",
      "“old 2” → “new 2”",
      "To undo: click on the slide, then press Ctrl+Z once.",
    ]);
  });

  it("numbers alike shapes the same in every part of the card", async () => {
    const chart = (ref: string, nth: number, to: number) => ({
      kind: "chart",
      slide: 5,
      shape: { kind: "chart", text: "Umsatz" },
      ref,
      nth,
      of: 2,
      what: "value",
      name: "Umsatz",
      at: "Q1",
      from: 1,
      to,
    });
    const receipt = receiptWith([chart("12", 2, 3), chart("11", 1, 2)]);
    const result = {
      status: "partial",
      changes_made: 1,
      changes_left_out: 1,
      not_made_items: [1],
      positions: {},
      undo_steps: 1,
    };
    expect(await showResult(receipt as unknown as Receipt, result)).toEqual([
      "Slide 5",
      "Chart “Umsatz” (2 of 2)",
      "Umsatz · Q1: 1 → 3",
      "Not made",
      "Slide 5",
      "Chart “Umsatz” (1 of 2)",
      "Umsatz · Q1: 1 → 2",
      "To undo: click on the slide, then press Ctrl+Z once.",
    ]);
  });
});

function approvalProps(): ApprovalItemCardProps {
  return {
    item: {
      approval_id: "sub.apply",
      tool_call_id: "sub.apply",
      tool_name: "powerpoint_apply_changes",
      input: { proposal_call_id: "sub" },
      display: { title: "Change “Vorstand Q3”" },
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
    renderDefault: (options?: { note?: ReactNode; busy?: boolean }) => (
      <div data-testid="generic-card">
        <button type="button" data-decision disabled={options?.busy === true}>
          Allow once
        </button>
        {options?.note}
      </div>
    ),
  } as unknown as ApprovalItemCardProps;
}

/** A receipt with these items, as the stored answer has it. */
const receiptWith = (items: unknown[], language = "en") => ({
  status: "awaiting_user",
  approval_preview: {
    language,
    items,
    notes: [],
    warnings: [],
    undo_steps: 1,
    mac: false,
  },
});

const text = (slide: number, n: number) => ({
  kind: "text",
  slide,
  shape: { kind: "text", text: "Agenda" },
  ref: "9",
  old: `old ${n}`,
  new: `new ${n}`,
});

describe("the approval card's list", () => {
  it("keeps notes, chart data, hidden slides, layouts, links, removals and slides that go in view while a long list is shortened", async () => {
    const mustStay = [
      { kind: "notes", slide: 4, old: "Alt", new: "Neu" },
      {
        kind: "chart",
        slide: 5,
        shape: { kind: "chart" },
        ref: "c",
        what: "value",
        name: "Umsatz",
        at: "Q1",
        from: 1,
        to: 2,
      },
      { kind: "hidden", slide: 6, hidden: true },
      { kind: "layout", slide: 7, layout: "Title Only" },
      {
        kind: "link",
        slide: 8,
        shape: { kind: "text", text: "Links" },
        ref: "l",
        new: "https://example.org",
      },
      {
        kind: "text",
        slide: 8,
        shape: { kind: "text", text: "Links" },
        ref: "l",
        old: "removed words",
        new: "",
      },
      {
        kind: "cell",
        slide: 8,
        shape: { kind: "table" },
        ref: "t",
        row: { index: 1 },
        column: { index: 1 },
        old: "emptied",
        new: "",
      },
      { kind: "delete_slide", slide: 9, title: "Anhang" },
      { kind: "replace_slide", slide: 10, new: "Neu" },
      { kind: "delete_shape", slide: 11, shape: { kind: "picture" }, ref: "p" },
      {
        kind: "text",
        slide: 12,
        shape: { kind: "text", text: "Punkte" },
        ref: "q",
        old: "Alpha / Beta / Gamma",
        new: "Beta",
      },
      {
        kind: "level",
        slide: 12,
        shape: { kind: "text", text: "Punkte" },
        ref: "q",
        old: "Beta",
        level: 1,
      },
    ];
    const ordinary = Array.from({ length: 10 }, (_, n) => text(2, n));
    stored(receiptWith([...ordinary, ...mustStay]));
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    const shown = lines(container).join("\n");
    for (const line of [
      "Speaker notes: “Alt” → “Neu”",
      "Umsatz · Q1: 1 → 2",
      "Hide in the slide show",
      "New layout: Title Only",
      "Link to https://example.org",
      "Remove “removed words”",
      "row 2 · column 2: empty “emptied”",
      "Delete this slide (“Anhang”)",
      "Replace this slide with “Neu”",
      "Delete from the slide",
      "“Alpha / Beta / Gamma” → “Beta”",
      "“Beta” to indent level 1",
    ])
      expect(shown).toContain(line);
    // Only ordinary text edits went behind the button.
    expect(shown).toContain("“old 4” → “new 4”");
    expect(shown).not.toContain("“old 5” → “new 5”");
    fireEvent.click(
      screen.getByRole("button", { name: "Show all 22 changes" }),
    );
    expect(lines(container).join("\n")).toContain("“old 9” → “new 9”");
  });

  it("keeps two shapes the card names alike apart, numbered", async () => {
    stored(
      receiptWith([
        {
          kind: "chart",
          slide: 5,
          shape: { kind: "chart" },
          ref: "11",
          what: "value",
          name: "Umsatz",
          at: "Q1",
          from: 1,
          to: 2,
        },
        {
          kind: "chart",
          slide: 5,
          shape: { kind: "chart" },
          ref: "12",
          what: "value",
          name: "Umsatz",
          at: "Q1",
          from: 1,
          to: 3,
        },
        {
          kind: "delete_shape",
          slide: 5,
          shape: { kind: "picture" },
          ref: "21",
        },
        {
          kind: "delete_shape",
          slide: 5,
          shape: { kind: "picture" },
          ref: "22",
        },
      ]),
    );
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    expect(lines(container)).toEqual([
      "4 changes on 1 slide.",
      "Slide 5",
      "Chart (1 of 2)",
      "Umsatz · Q1: 1 → 2",
      "Chart (2 of 2)",
      "Umsatz · Q1: 1 → 3",
      "Picture (1 of 2)",
      "Delete from the slide",
      "Picture (2 of 2)",
      "Delete from the slide",
      "To undo: click on the slide, then press Ctrl+Z once.",
    ]);
  });

  it("numbers a shape by its place among the slide's alike shapes, also where only it changes, on both cards", async () => {
    const deck = defaultNamesDeck();
    const box = (id: string, name: string, top: number) => ({
      id,
      name,
      type: "GeometricShape",
      left: 60,
      top,
      width: 100,
      height: 40,
    });
    // Two rectangles without text: the lower one goes, the upper one stays.
    deck.slides[2].shapes.push(
      box("9", "Rectangle 4", 400),
      box("10", "Rectangle : coins arrondis 7", 120),
    );
    const { receipt, result } = await run(
      [{ op: "delete_shape", slideId: S3, shapeId: "9" }],
      deck,
    );
    stored(receipt);
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    expect(lines(container)).toContain("Form (2 von 2)");
    cleanup();
    expect(await showResult(receipt, result)).toContain("Form (2 von 2)");
  });

  it("lists alike shapes in their order on the slide, whatever the change's order", async () => {
    const chart = (ref: string, nth: number, to: number) => ({
      kind: "chart",
      slide: 5,
      shape: { kind: "chart" },
      ref,
      nth,
      of: 2,
      what: "value",
      name: "Umsatz",
      at: "Q1",
      from: 1,
      to,
    });
    stored(receiptWith([chart("12", 2, 3), chart("11", 1, 2)]));
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    expect(lines(container).slice(1, 6)).toEqual([
      "Slide 5",
      "Chart (1 of 2)",
      "Umsatz · Q1: 1 → 2",
      "Chart (2 of 2)",
      "Umsatz · Q1: 1 → 3",
    ]);
  });

  it("shows deck text as text: no markup, no links, nothing reordered", async () => {
    stored(
      receiptWith([
        {
          kind: "text",
          slide: 1,
          shape: { kind: "text", text: "<b>Agenda</b>" },
          ref: "3",
          old: "Umsatz",
          new: '<img src=x onerror="alert(1)"> **fett** [x](javascript:alert(1))',
        },
        {
          kind: "link",
          slide: 1,
          shape: { kind: "text", text: "<b>Agenda</b>" },
          ref: "3",
          new: "javascript:alert(1)",
        },
      ]),
    );
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    expect(container.querySelector("img, a, b, strong, script")).toBeNull();
    expect(container.textContent).toContain(
      '“Umsatz” → “<img src=x onerror="alert(1)"> **fett** [x](javascript:alert(1))”',
    );
    expect(container.textContent).toContain("Text “<b>Agenda</b>”");
  });
});

describe("the card's language", () => {
  it("keeps the decisions disabled until the list is drawn, also while the catalog does not come", async () => {
    catalogControl.loaded.clear();
    catalogControl.hang = true;
    stored(receiptWith([text(2, 1)], "de"));
    render(<PowerPointApprovalItemCard {...approvalProps()} />);
    const allow = screen.getByRole("button", { name: "Allow once" });
    expect(allow).toBeDisabled();
    expect(screen.queryByTestId("powerpoint-change-list")).toBeNull();
    // After the timeout the list draws in the interface's language, and then Apply opens.
    await screen.findByTestId("powerpoint-change-list", {}, { timeout: 4000 });
    expect(allow).toBeEnabled();
  }, 10_000);

  it("keeps the pane's count apart from the model's sentence where the conversation's language falls back", async () => {
    i18n.load("de", deMessages as unknown as Messages);
    i18n.activate("de");
    const { answer } = await submitChange(
      defaultNamesDeck(),
      [replace(S3, "6", "14,0 %", "16,4 %")],
      { language: "fr", intent: "Corriger la croissance" },
    );
    const receipt = (answer as unknown as { result: Receipt }).result;
    expect(receipt.approval_preview.summary).toBe("Corriger la croissance.");
    stored(receipt);
    render(<PowerPointApprovalItemCard {...approvalProps()} />);
    const count = await screen.findByTestId("powerpoint-change-count");
    expect(count.tagName).toBe("P");
    expect(count.textContent).toBe("1 Änderung auf 1 Folie.");
  });

  it("falls back to the interface's language, not to English, where the conversation's has no complete catalog", async () => {
    i18n.load("de", deMessages as unknown as Messages);
    i18n.activate("de");
    stored(receiptWith([text(2, 1)], "fr"));
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    expect(lines(container)).toEqual([
      "1 Änderung auf 1 Folie.",
      "Folie 2",
      "Text „Agenda“",
      "„old 1“ → „new 1“",
      "Zum Rückgängigmachen: auf die Folie klicken, dann einmal Ctrl+Z drücken.",
    ]);
  });

  it("says one slide in the singular also where a language has one plural form", () => {
    i18n.loadAndActivate({ locale: "zh", messages: {} });
    expect(
      cardItemText({ kind: "move", slide: null, from: 10, to: 3, count: 1 }),
    ).toBe("Slide 10 becomes slide 3");
    expect(powerpointUndoText(1, false)).toBe(
      "To undo: click on the slide, then press Ctrl+Z once.",
    );
  });

  it("writes the change in the interface's language when the conversation's catalog does not come within the timeout", async () => {
    catalogControl.hang = true;
    const { answer } = await submitChange(defaultNamesDeck(), [CELLS], {
      language: "de",
    });
    const receipt = (answer as unknown as { result: Receipt }).result;
    expect(receipt.approval_preview).toMatchObject({
      language: "en",
      summary: "Tidy the board deck.",
    });
  }, 10_000);
});
