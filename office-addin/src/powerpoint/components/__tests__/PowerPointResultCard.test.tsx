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

const [, , S3, S4, S5, S6, S7] = DEFAULT_NAMES_DECK;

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
): Promise<{ receipt: Receipt; result: Record<string, unknown> }> {
  const { answer, callId } = await submitChange(deck, changes, {
    language: "de",
  });
  expect(answer).toMatchObject({ ok: true });
  const receipt = (answer as unknown as { result: Receipt }).result;
  const result = (await applyChange(callId)) as unknown as Record<
    string,
    unknown
  >;
  return { receipt, result };
}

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
  it("lists as made only what the checks confirmed, the rest as not confirmed, with the undo steps the apply took", async () => {
    // The cell writes fail after the text writes landed: partly applied.
    const { receipt, result } = await run(
      [CELLS, replace(S3, "6", "14,0 %", "16,4 %")],
      { ...defaultNamesDeck(), failWrite: "cell" },
    );
    expect(result).toMatchObject({
      status: "partial",
      changes_made: 1,
      changes_left_out: 2,
      unconfirmed_items: [0, 1],
    });
    expect(await showResult(receipt, result)).toEqual([
      "Folie 3",
      "Text „Nordamerika wächst um 14,0 %, APAC…“",
      "„14,0 %“ → „16,4 %“",
      "Not confirmed – please check",
      "Folie 3",
      "Tabelle „Region | GJ2025 | GJ2026“",
      "Nordamerika · GJ2026: „172,4“ → „176,0“",
      "APAC · GJ2026: „87,7“ → „84,1“",
      `Zum Rückgängigmachen: auf die Folie klicken, dann ${result.undo_steps === 1 ? "einmal" : `${String(result.undo_steps)}-mal`} Ctrl+Z drücken.`,
    ]);
  });

  it("lists nothing as made and names no undo count where the pane closed or could not check", async () => {
    const { answer } = await submitChange(defaultNamesDeck(), [CELLS], {
      language: "de",
    });
    const receipt = (answer as unknown as { result: Receipt }).result;
    // The pane closed before it heard back; the write ran, but reading it back failed.
    for (const result of [
      null,
      { status: "unconfirmed", reason: "host_error:verify", undo_steps: 2 },
    ]) {
      const shown = await showResult(receipt, result);
      expect(shown).toEqual([
        "Not confirmed – please check",
        "Folie 3",
        "Tabelle „Region | GJ2025 | GJ2026“",
        "Nordamerika · GJ2026: „172,4“ → „176,0“",
        "APAC · GJ2026: „87,7“ → „84,1“",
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

  it("counts the changes made as the summary counts them", async () => {
    const { receipt, result } = await run([
      CELLS,
      replace(S3, "6", "14,0 %", "16,4 %"),
      replace(S3, "6", "3,2 %", "−1,1 %"),
      ...MOVES,
      replace(S5, "3", "siehe Folie 6", "siehe Folie 5"),
    ]);
    const count = cardChangeCount(receipt.approval_preview.items);
    expect(count).toBe(7);
    expect(receipt.approval_preview.summary).toContain("7 Änderungen");
    // The outcome row's "N changes made" reads this, not the length of the model's list.
    expect(result).toMatchObject({
      status: "applied",
      changes_made: 7,
      changes_left_out: 0,
    });
    expect((result.changed as unknown[]).length).not.toBe(7);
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
    renderDefault: (options?: { note?: ReactNode }) => (
      <div data-testid="generic-card">{options?.note}</div>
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
    ])
      expect(shown).toContain(line);
    // Only ordinary text edits went behind the button.
    expect(shown).toContain("“old 4” → “new 4”");
    expect(shown).not.toContain("“old 5” → “new 5”");
    fireEvent.click(
      screen.getByRole("button", { name: "Show all 20 changes" }),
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
  it("falls back to the interface's language, not to English, where the conversation's has no complete catalog", async () => {
    i18n.load("de", deMessages as unknown as Messages);
    i18n.activate("de");
    stored(receiptWith([text(2, 1)], "fr"));
    const { container } = render(
      <PowerPointApprovalItemCard {...approvalProps()} />,
    );
    await screen.findByTestId("powerpoint-change-list");
    expect(lines(container)).toEqual([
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
      summary: "Tidy the board deck. 2 changes on 1 slide.",
    });
  }, 10_000);
});
