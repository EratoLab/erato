import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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
import { cardContractViolations } from "../../../test/helpers/powerpointCardContract";
import {
  DEFAULT_NAMES_DECK,
  DEFAULT_SHAPE_NAMES,
  defaultNamesDeck,
} from "../../../test/mocks/powerpoint/defaultNamesDeck";
import {
  installFakePowerPoint,
  removeFakePowerPoint,
  requirementsUpTo,
} from "../../../test/mocks/powerpoint/fakePowerPoint";
import { forgetPowerPointChangesForTests } from "../../utils/powerpointAcceptedChanges";
import {
  chatLanguage,
  createPowerPointSubmissionExecutor,
} from "../../utils/powerpointChangeSubmission";
import { parsePowerPointChanges } from "../../utils/powerpointChanges";
import { forgetLayoutAnalysesForTests } from "../../utils/powerpointLayouts";
import { powerpointReadSupport } from "../../utils/powerpointReadSupport";
import { PowerPointApprovalItemCard } from "../PowerPointApprovalItemCard";

import type { CardContractChange } from "../../../test/helpers/powerpointCardContract";
import type {
  ApprovalItemCardProps,
  ClientToolExecutionResult,
} from "@erato/frontend/library";
import type { ReactNode } from "react";

const { mockUseChatContext } = vi.hoisted(() => ({
  mockUseChatContext: vi.fn(),
}));

// The pane as it runs: the interface in English (Office's display language), the conversation's
// language loaded beside it for the change's own text.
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

const MAC = powerpointReadSupport(requirementsUpTo("1.10"), {
  platform: "Mac",
  fileApi: true,
});
const [S1, , S3, S4, S5, S6, S7, S8] = DEFAULT_NAMES_DECK;

beforeAll(() => activateEnglish());
beforeEach(() => {
  forgetPowerPointChangesForTests();
  forgetLayoutAnalysesForTests();
});
afterEach(() => {
  cleanup();
  removeFakePowerPoint();
});

let calls = 0;
async function submit(
  changes: CardContractChange[],
  flags: unknown[],
  intent: string,
  language: string | null = "de",
) {
  installFakePowerPoint(defaultNamesDeck());
  const executor = createPowerPointSubmissionExecutor({
    support: MAC,
    readEnabled: () => true,
    presentationName: () => "Vorstand Q3",
    identity: () => "https://files.example/vorstand.pptx",
    mac: () => true,
  });
  calls += 1;
  const answer: ClientToolExecutionResult = await executor(
    {
      intent,
      changes,
      flags,
      more_changes: null,
      ...(language ? { language } : {}),
    },
    { toolCallId: `call-${calls}`, messageId: "m1", chatId: "c1" },
  );
  expect(answer).toMatchObject({ ok: true });
  return (answer as { result: Record<string, unknown> }).result;
}

/** The generic card around the PowerPoint note, with its buttons in the interface's language. */
function renderDefault(summary: string) {
  return function GenericCard(options?: { note?: ReactNode }): ReactNode {
    return (
      <div data-testid="generic-card">
        <p>{summary}</p>
        {options?.note}
        <button type="button">Allow once</button>
      </div>
    );
  };
}

function showCard(result: Record<string, unknown>) {
  mockUseChatContext.mockReturnValue({
    messages: {
      m1: {
        id: "m1",
        role: "assistant",
        content: [
          {
            content_type: "tool_use",
            tool_call_id: "call-submit",
            tool_name: "powerpoint_submit_changes",
            status: "success",
            input: {},
            output: { status: "success", result },
          },
        ],
      },
    },
  });
  const preview = result.approval_preview as { summary: string };
  const props = {
    item: {
      approval_id: "call-submit.apply",
      tool_call_id: "call-submit.apply",
      tool_name: "powerpoint_apply_changes",
      input: { proposal_call_id: "call-submit" },
      display: { title: "Change “Vorstand Q3”" },
      child: null,
      follows: { proposal_call_id: "call-submit", decide_on_screen: false },
    },
    serverId: "powerpoint",
    messageId: "m1",
    chatId: "c1",
    allowAlways: true,
    status: "pending",
    resolvedLabel: undefined,
    isBusy: false,
    onDecide: vi.fn(),
    renderDefault: renderDefault(preview.summary),
  } as unknown as ApprovalItemCardProps;
  render(<PowerPointApprovalItemCard {...props} />);
}

/** What the card shows, line by line: each paragraph, list line and button on its own line. */
function cardLines(): string[] {
  const card = screen.getByTestId("generic-card");
  const lines: string[] = [];
  const walk = (element: Element) => {
    if (element.tagName === "LI") {
      const own = [...element.childNodes]
        .filter((node) => !(node instanceof Element && node.tagName === "UL"))
        .map((node) => node.textContent)
        .join("");
      lines.push(own);
      [...element.children]
        .filter((child) => child.tagName === "UL")
        .forEach(walk);
      return;
    }
    if (element.tagName === "P" || element.tagName === "BUTTON") {
      lines.push(element.textContent ?? "");
      return;
    }
    [...element.children].forEach(walk);
  };
  walk(card);
  return lines;
}

/** Opens a shortened list, so every item is on the card. */
function openAll() {
  const more = screen.queryByRole("button", { name: /^Show all/ });
  if (more) fireEvent.click(more);
}

/**
 * Phrases the card's own sentences use in English, and the English closing quote (German closes
 * with “): none belongs in a German conversation's card.
 */
const ENGLISH_CONTENT =
  /\b(?:Slide|Table|Text box|Chart|Title|Delete|becomes?|change on|changes on|To undo|cannot make|Speaker notes|Paragraphs in|Check it|by hand)\b|”/;

const D04_CHANGES: CardContractChange[] = [
  {
    op: "edit_table",
    slideId: S3,
    shapeId: "4",
    cells: [
      { row: 1, column: 2, old: "172,4", text: "176,0" },
      { row: 2, column: 2, old: "87,7", text: "84,1" },
    ],
  } as CardContractChange,
  {
    op: "replace_text",
    slideId: S3,
    shapeId: "6",
    find: "14,0 %",
    replace: "16,4 %",
    occurrence: null,
  } as CardContractChange,
  {
    op: "replace_text",
    slideId: S3,
    shapeId: "6",
    find: "3,2 %",
    replace: "−1,1 %",
    occurrence: null,
  } as CardContractChange,
];
const D04_FLAGS = [
  {
    slideId: S3,
    shapeId: "5",
    kind: "chart",
    proposed: "Nordamerika 172,4 → 176,0; APAC 87,7 → 84,1",
    reason: "Diagrammdaten schreibt der Bereich nicht.",
  },
];

const D09_CHANGES: CardContractChange[] = [
  { op: "move_slide", slideId: S6, afterSlideId: S4 } as CardContractChange,
  // As the model sends it: both after the same slide, in list order.
  { op: "move_slide", slideId: S7, afterSlideId: S4 } as CardContractChange,
  {
    op: "reorder_paragraphs",
    slideId: S1,
    shapeId: "3",
    order: [0, 1, 2, 4, 3],
  } as CardContractChange,
  {
    op: "replace_text",
    slideId: S5,
    shapeId: "3",
    find: "siehe Folie 6",
    replace: "siehe Folie 5",
    occurrence: null,
  } as CardContractChange,
];

const rename = (slideId: string, shapeId: string, occurrence: number | null) =>
  ({
    op: "replace_text",
    slideId,
    shapeId,
    find: "Eisvogel",
    replace: "Silberreiher",
    occurrence,
  }) as CardContractChange;
const D10_CHANGES: CardContractChange[] = [
  rename(S1, "3", null),
  rename(S4, "2", null),
  rename(S4, "3", 1),
  rename(S4, "3", 2),
  rename(S4, "7", null),
  rename(S8, "8", null),
];
const D10_FLAGS = [
  {
    slideId: S3,
    shapeId: "5",
    kind: "chart",
    proposed: "Kategorie „Eisvogel“ → „Silberreiher“",
    reason: "Diagrammbeschriftungen schreibt der Bereich nicht.",
  },
];

describe("the card in the conversation's language, the interface in Office's", () => {
  it("D04-style: table cells by row and column, old → new, the texts, and the chart under Check this", async () => {
    const result = await submit(
      D04_CHANGES,
      D04_FLAGS,
      "Umsatz Nordamerika und APAC 2026 korrigieren",
    );
    // The heading is the interface's; the summary is about the change, so the conversation's.
    expect(result.approval_preview).toMatchObject({
      title: "Change “Vorstand Q3”",
      summary:
        "Umsatz Nordamerika und APAC 2026 korrigieren. 4 Änderungen auf 1 Folie.",
      language: "de",
    });
    showCard(result);
    const lines = cardLines();
    expect(lines).toMatchInlineSnapshot(`
      [
        "Umsatz Nordamerika und APAC 2026 korrigieren. 4 Änderungen auf 1 Folie.",
        "Folie 3",
        "Tabelle „Region | GJ2025 | GJ2026“",
        "Nordamerika · GJ2026: „172,4“ → „176,0“",
        "APAC · GJ2026: „87,7“ → „84,1“",
        "Text „Nordamerika wächst um 14,0 %, APAC…“",
        "„14,0 %“ → „16,4 %“",
        "„3,2 %“ → „−1,1 %“",
        "PowerPoint kann 1 Änderung nicht von hier aus vornehmen: bitte von Hand prüfen. Zum Rückgängigmachen: auf die Folie klicken, dann einmal ⌘Z drücken.",
        "Check this",
        "Folie 3: Diagramm „Nordamerika 172,4 → 176,0; APAC 87,7 → 84,1“Diagrammdaten schreibt der Bereich nicht.",
        "Allow once",
      ]
    `);
    expect(lines.join("\n")).not.toMatch(ENGLISH_CONTENT);
    expect(
      cardContractViolations({
        changes: D04_CHANGES,
        flags: D04_FLAGS,
        card: lines.join("\n"),
        before: DEFAULT_NAMES_DECK,
        forbidden: DEFAULT_SHAPE_NAMES,
      }),
    ).toEqual([]);
  });

  it("D09-style: two slides that move together are one line, in that order, with the agenda and the reference", async () => {
    const result = await submit(
      D09_CHANGES,
      [],
      "Risiken vor das Budget 2027 ziehen",
    );
    showCard(result);
    const lines = cardLines();
    expect(lines).toMatchInlineSnapshot(`
      [
        "Risiken vor das Budget 2027 ziehen. 4 Änderungen auf 4 Folien.",
        "Folien 6–7 werden Folien 5–6, in dieser Reihenfolge",
        "Folie 1",
        "Text „Ergebnis Q3 / Regionen / Programm Eisvo…“",
        "Absätze in neuer Reihenfolge: „Ergebnis Q3“, „Regionen“, „Programm Eisvogel“, „Risiken“, „Budget 2027“",
        "Folie 5",
        "Text „Risiken: siehe Folie 6 / Budget 2027:…“",
        "„siehe Folie 6“ → „siehe Folie 5“",
        "Zum Rückgängigmachen: auf die Folie klicken, dann einmal ⌘Z drücken.",
        "Allow once",
      ]
    `);
    expect(lines.join("\n")).not.toMatch(ENGLISH_CONTENT);
    expect(
      cardContractViolations({
        changes: D09_CHANGES,
        card: lines.join("\n"),
        before: DEFAULT_NAMES_DECK,
        forbidden: DEFAULT_SHAPE_NAMES,
      }),
    ).toEqual([]);
  });

  it("D10-style: every rename is on the card after “Show all”, none hidden as “and N more”", async () => {
    const result = await submit(
      D10_CHANGES,
      D10_FLAGS,
      "Programm Eisvogel in Silberreiher umbenennen",
    );
    showCard(result);
    // Seven items: short enough to show whole, with no button.
    expect(screen.queryByRole("button", { name: /^Show all/ })).toBeNull();
    const lines = cardLines();
    expect(lines).toMatchInlineSnapshot(`
      [
        "Programm Eisvogel in Silberreiher umbenennen. 6 Änderungen auf 3 Folien.",
        "Folie 1",
        "Text „Ergebnis Q3 / Regionen / Programm Eisvo…“",
        "„Eisvogel“ → „Silberreiher“",
        "Folie 4",
        "Titel",
        "„Eisvogel“ → „Silberreiher“",
        "Text „Eisvogel spart 4,0 Mio. € / Eisvogel…“",
        "„Eisvogel“ → „Silberreiher“",
        "„Eisvogel“ → „Silberreiher“",
        "Text „Verantwortlich: Team Eisvogel“",
        "„Eisvogel“ → „Silberreiher“",
        "Folie 8",
        "Text „Eisvogel: Kennzahlen je Quartal“",
        "„Eisvogel“ → „Silberreiher“",
        "PowerPoint kann 1 Änderung nicht von hier aus vornehmen: bitte von Hand prüfen. Zum Rückgängigmachen: auf die Folie klicken, dann einmal ⌘Z drücken.",
        "Check this",
        "Folie 3: Diagramm „Kategorie „Eisvogel“ → „Silberreiher““Diagrammbeschriftungen schreibt der Bereich nicht.",
        "Allow once",
      ]
    `);
    expect(lines.join("\n")).not.toMatch(/and \d+ more|und \d+ weitere/);
    expect(lines.join("\n")).not.toMatch(ENGLISH_CONTENT);
    expect(
      cardContractViolations({
        changes: D10_CHANGES,
        flags: D10_FLAGS,
        card: lines.join("\n"),
        before: DEFAULT_NAMES_DECK,
        forbidden: DEFAULT_SHAPE_NAMES,
      }),
    ).toEqual([]);
  });

  it("shortens a long list behind “Show all N changes” in the interface's language, and opens it whole", async () => {
    const changes = [
      ...D04_CHANGES,
      ...D10_CHANGES,
      {
        op: "replace_text",
        slideId: S5,
        shapeId: "3",
        find: "18,5",
        replace: "19,0",
        occurrence: null,
      } as CardContractChange,
    ];
    const result = await submit(changes, [], "Zahlen und Namen anpassen");
    showCard(result);
    const shortened = cardLines();
    expect(shortened).toContain("Show all 11 changes");
    expect(shortened.join("\n")).not.toContain("Silberreiher spart");
    openAll();
    const lines = cardLines();
    expect(lines).toContain("Show fewer");
    expect(
      cardContractViolations({
        changes,
        card: lines.join("\n"),
        before: DEFAULT_NAMES_DECK,
        forbidden: DEFAULT_SHAPE_NAMES,
      }),
    ).toEqual([]);
  });

  it("shows the change in the interface's language where the call names no language", async () => {
    const result = await submit(
      D04_CHANGES,
      [],
      "Fix the regional revenue",
      null,
    );
    expect(result.approval_preview).toMatchObject({ language: "en" });
    showCard(result);
    const lines = cardLines();
    expect(lines).toContain("Slide 3");
    expect(lines).toContain("  Nordamerika · GJ2026: “172,4” → “176,0”".trim());
  });
});

describe("the conversation's language", () => {
  const parsed = (language: unknown) => {
    const result = parsePowerPointChanges({
      intent: "x",
      changes: [{ op: "delete_slide", slideId: S8 }],
      flags: [],
      more_changes: null,
      language,
    });
    return result.ok ? result.language : "refused";
  };

  it("takes a language tag as the call gives it, and counts anything else as none", () => {
    expect(parsed("de")).toBe("de");
    expect(parsed("de-DE")).toBe("de-DE");
    expect(parsed("pt_BR")).toBe("pt-BR");
    expect(parsed("Deutsch!")).toBeNull();
    expect(parsed(null)).toBeNull();
    expect(parsed(undefined)).toBeNull();
  });

  it("shows the change in the conversation's language where the card has a complete catalog for it, else in the interface's", () => {
    expect(chatLanguage("de-DE")).toBe("de");
    expect(chatLanguage("en-GB")).toBe("en");
    // French, Spanish, Polish and Chinese catalogs miss card messages: the interface's language,
    // not a mix with English.
    for (const tag of ["fr", "es", "pl", "zh"])
      expect(chatLanguage(tag)).toBe("en");
    // A tag the pane does not know, or no tag at all.
    expect(chatLanguage("it")).toBe("en");
    expect(chatLanguage("German")).toBe("en");
    expect(chatLanguage(null)).toBe("en");
  });

  it("writes the flags an operation turns into in the conversation's language", async () => {
    const result = await submit(
      [
        {
          op: "set_format",
          slideId: S3,
          shapeId: "5",
          find: null,
          occurrence: null,
          paragraph: null,
          font: null,
          size: 24,
          color: null,
          bold: true,
          italic: null,
          underline: null,
          alignment: null,
        } as unknown as CardContractChange,
      ],
      [],
      "Diagrammtext hervorheben",
    );
    expect(result).toMatchObject({
      nothing_to_apply: true,
      language: "de",
      flags: [
        {
          kind: "chart",
          shape: "the chart",
          label: { kind: "chart" },
          proposed: "fett, 24 pt",
        },
      ],
    });
  });
});

describe("the card contract", () => {
  const card = [
    "Folie 3",
    "Tabelle „Region | GJ2025 | GJ2026“",
    "Nordamerika · GJ2026: „172,4“ → „176,0“",
    "APAC · GJ2026: „87,7“ → „84,1“",
    "Text „Nordamerika wächst um 14,0 %,…“",
    "„14,0 %“ → „16,4 %“",
    "„3,2 %“ → „−1,1 %“",
    "Folie 3: Diagramm „Nordamerika 172,4 → 176,0; APAC 87,7 → 84,1“",
  ].join("\n");
  const check = (text: string) =>
    cardContractViolations({
      changes: D04_CHANGES,
      flags: D04_FLAGS,
      card: text,
      before: DEFAULT_NAMES_DECK,
      forbidden: DEFAULT_SHAPE_NAMES,
    });

  it("holds for a card that shows everything", () => {
    expect(check(card)).toEqual([]);
  });

  it("fails a card that leaves a change out, or a flag", () => {
    expect(check(card.replace(/APAC · GJ2026.*\n/, ""))).toEqual([
      "/changes/0: cell “84,1” missing",
    ]);
    expect(check(card.replace(/„3,2 %“.*\n/, ""))).toEqual([
      "/changes/2: new text “−1,1 %” missing",
    ]);
    expect(check(card.replace(/\nFolie 3: Diagramm.*$/, ""))).toEqual([
      "/flags/0: proposed “Nordamerika 172,4 → 176,0; APAC 87,7 → 84,1” missing",
    ]);
  });

  it("fails a table cell without old → new", () => {
    expect(
      check(
        card.replace(
          "Nordamerika · GJ2026: „172,4“ → „176,0“",
          "Nordamerika · GJ2026: „172,4“ auf „176,0“",
        ),
      ),
    ).toEqual(["/changes/0: cell “176,0” without →"]);
    expect(check(card.replace("„172,4“ → „176,0“", "„176,0“"))).toEqual([
      "/changes/0: cell “176,0” missing",
    ]);
  });

  it("fails a card that shows a default name or an id", () => {
    expect(
      check(
        card.replace("Tabelle „Region | GJ2025 | GJ2026“", "Tabelle „Table 0“"),
      ),
    ).toEqual(["shows PowerPoint's name “Table 0”"]);
    expect(check(`${card}\nInhaltsplatzhalter 2`)).toEqual([
      "shows PowerPoint's name “Inhaltsplatzhalter 2”",
    ]);
    expect(check(`${card}\nFolie 258#2003`)).toEqual(["shows an id: 258#2003"]);
  });

  it("fails a move the card leaves out", () => {
    const violations = (text: string) =>
      cardContractViolations({
        changes: D09_CHANGES.slice(0, 2),
        card: text,
        before: DEFAULT_NAMES_DECK,
        forbidden: [],
      });
    expect(
      violations("Folien 6–7 werden Folien 5–6, in dieser Reihenfolge"),
    ).toEqual([]);
    expect(violations("Folie 6 wird Folie 5")).toEqual([
      "/changes/1: move of slide 7 missing",
    ]);
  });
});
