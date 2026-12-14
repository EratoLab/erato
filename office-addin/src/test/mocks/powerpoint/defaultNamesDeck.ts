import { boardDeck, boardSlide } from "./boardDeck";

import type { FakeDeck, FakeShape } from "./fakePowerPoint";

/**
 * A fictive German board deck whose shapes carry PowerPoint's own default names, as real decks
 * do: English ones ("Title 3", "Chart 0", "Table 0", "TextBox 12"), German ones ("Titel 1",
 * "Inhaltsplatzhalter 2") and a Google Slides export's ("Google Shape;104;p3"). The card must
 * name none of them. All figures and names are invented.
 */
export const DEFAULT_NAMES_DECK = [
  "256#2001",
  "257#2002",
  "258#2003",
  "259#2004",
  "260#2005",
  "261#2006",
  "262#2007",
  "263#2008",
];

/** Every default name the deck's shapes carry, which no card text may show. */
export const DEFAULT_SHAPE_NAMES = [
  "Titel 1",
  "Inhaltsplatzhalter 2",
  "Title 3",
  "Content 3",
  "Table 0",
  "Chart 0",
  "Text 4",
  "TextBox 12",
  "Google Shape;104;p3",
];

const title = (text: string, name = "Title 3"): FakeShape => ({
  id: "2",
  name,
  type: "Placeholder",
  role: "Title",
  text,
  left: 60,
  top: 30,
  width: 780,
  height: 44,
});

const body = (id: string, name: string, text: string): FakeShape => ({
  id,
  name,
  type: "Placeholder",
  role: "Content",
  text,
  left: 60,
  top: 130,
  width: 420,
  height: 240,
});

const textBox = (id: string, name: string, text: string): FakeShape => ({
  id,
  name,
  type: "TextBox",
  text,
  left: 520,
  top: 400,
  width: 380,
  height: 40,
});

export function defaultNamesDeck(): FakeDeck {
  const [s1, s2, s3, s4, s5, s6, s7, s8] = DEFAULT_NAMES_DECK;
  const slide = (id: string, heading: string, shapes: FakeShape[]) => ({
    ...boardSlide(id, heading),
    shapes,
  });
  return boardDeck({
    slides: [
      slide(s1, "Agenda", [
        title("Agenda", "Titel 1"),
        body(
          "3",
          "Inhaltsplatzhalter 2",
          "Ergebnis Q3\rRegionen\rProgramm Eisvogel\rBudget 2027\rRisiken",
        ),
      ]),
      slide(s2, "Ergebnis Q3", [
        title("Ergebnis Q3"),
        body("3", "Content 3", "Umsatz 472,0 Mio. €\rWachstum +6,5 %"),
      ]),
      slide(s3, "Umsatz nach Region", [
        title("Umsatz nach Region"),
        {
          id: "4",
          name: "Table 0",
          type: "Table",
          table: [
            ["Region", "GJ2025", "GJ2026"],
            ["Nordamerika", "151,2", "172,4"],
            ["APAC", "85,0", "87,7"],
            ["Gesamt", "236,2", "260,1"],
          ],
          left: 60,
          top: 130,
          width: 420,
          height: 200,
        },
        {
          id: "5",
          name: "Chart 0",
          type: "Chart",
          left: 520,
          top: 130,
          width: 380,
          height: 240,
        },
        textBox("6", "Text 4", "Nordamerika wächst um 14,0 %, APAC um 3,2 %."),
      ]),
      slide(s4, "Programm Eisvogel", [
        title("Programm Eisvogel"),
        body(
          "3",
          "Content 3",
          "Eisvogel spart 4,0 Mio. €\rEisvogel läuft bis 2027",
        ),
        textBox("7", "TextBox 12", "Verantwortlich: Team Eisvogel"),
      ]),
      slide(s5, "Budget 2027", [
        title("Budget 2027"),
        body(
          "3",
          "Content 3",
          "Risiken: siehe Folie 6\rBudget 2027: 18,5 Mio. €",
        ),
      ]),
      slide(s6, "Risiken", [title("Risiken")]),
      slide(s7, "Risiken (Fortsetzung)", [title("Risiken (Fortsetzung)")]),
      slide(s8, "Anhang", [
        title("Anhang"),
        textBox("8", "Google Shape;104;p3", "Eisvogel: Kennzahlen je Quartal"),
      ]),
    ],
  });
}
