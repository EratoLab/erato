import {
  AGENDA_LAYOUT_ID,
  aurelisDeck,
  CONTENT_LAYOUT_ID,
  MASTER_ID,
  WIDE_LAYOUT_ID,
} from "./aurelisMaster";
import { buildPptx, sp } from "./pptxFixture";
import { bytesToBase64 } from "../../../powerpoint/utils/powerpointGeneratedFile";

import type { FakeDeck, FakeShape, FakeSlide } from "./fakePowerPoint";
import type { FileDownloader } from "../../../powerpoint/utils/powerpointGeneratedFile";

/** A fictive board deck on the Aurelis master, and generated slide files to put into it. */
export const LAYOUT_NAMES: Record<string, string> = {
  [CONTENT_LAYOUT_ID]: "Title, subline and content",
  [WIDE_LAYOUT_ID]: "Title and wide text",
  [AGENDA_LAYOUT_ID]: "Agenda",
};

export const BOARD = ["256#1001", "257#1002", "258#1003", "259#1004"];
const BOARD_TITLES = ["Board review", "Revenue", "Order intake", "Outlook"];

export const PLAIN_MASTER_ID = "2147483700#4100100";
export const PLAIN_LAYOUT_ID = "2147483701#4100101";

export function titleShape(text: string, id = "2"): FakeShape {
  return {
    id,
    name: "Title 1",
    type: "Placeholder",
    role: "Title",
    text,
    left: 60,
    top: 30,
    width: 780,
    height: 44,
  };
}

export function boardSlide(
  id: string,
  title: string,
  layoutId = CONTENT_LAYOUT_ID,
): FakeSlide {
  return {
    id,
    layout: LAYOUT_NAMES[layoutId],
    layoutId,
    master: "Aurelis",
    masterId: MASTER_ID,
    shapes: [titleShape(title)],
  };
}

/** Four slides; a second master "Plain" exists only when `plain` is set. */
export function boardDeck(
  overrides: Partial<FakeDeck> = {},
  { plain = false }: { plain?: boolean } = {},
): FakeDeck {
  const deck = aurelisDeck({
    slides: BOARD.map((id, i) => boardSlide(id, BOARD_TITLES[i])),
    ...overrides,
  });
  if (plain)
    deck.masters!.push({
      id: PLAIN_MASTER_ID,
      name: "Plain",
      layouts: [
        {
          id: PLAIN_LAYOUT_ID,
          name: "Plain title",
          shapes: [titleShape("")],
        },
      ],
    });
  return deck;
}

/** A generated file: one slide per title, each with a title placeholder and a chart-sized box. */
export function generatedFile(
  titles: string[],
  slideSize = { width: 960, height: 540 },
): Uint8Array {
  return buildPptx(
    titles.map((title, i) => ({
      sldId: 256 + i,
      shapes: [
        sp(
          "2",
          title,
          { left: 50, top: 20, width: 800, height: 60 },
          { placeholder: "title" },
        ),
        sp(
          "3",
          "",
          { left: 60, top: 130, width: 840, height: 300 },
          { name: "Chart area" },
        ),
      ],
    })),
    { slideSize },
  );
}

/** The live slides PowerPoint shows for a generated file, on the layout the file brought along. */
export function generatedSlides(
  titles: string[],
  extra: FakeShape[] = [],
): FakeSlide[] {
  return titles.map((title, i) => ({
    id: `file-${i}`,
    layout: "DEFAULT",
    master: "Aurelis",
    masterId: MASTER_ID,
    shapes: [
      { ...titleShape(title), left: 50, top: 20, width: 800, height: 60 },
      {
        id: "3",
        name: "Chart area",
        type: "GeometricShape",
        left: 60,
        top: 130,
        width: 840,
        height: 300,
      },
      ...extra,
    ],
  }));
}

/** Files by id for the validator, and what the fake host inserts for each. */
export function chatFiles(
  files: Record<
    string,
    { titles: string[]; bytes?: Uint8Array; extra?: FakeShape[] }
  >,
) {
  const calls: string[] = [];
  const bytes = new Map(
    Object.entries(files).map(([id, file]) => [
      id,
      file.bytes ?? generatedFile(file.titles),
    ]),
  );
  const download: FileDownloader = async (fileId, maxBytes) => {
    calls.push(fileId);
    const found = bytes.get(fileId);
    if (!found)
      return { ok: false, notFound: true, reason: "HTTP 404, not accepted" };
    if (found.length > maxBytes)
      return { ok: false, notFound: false, reason: "", tooLarge: true };
    return { ok: true, file: { name: `${fileId}.pptx`, bytes: found } };
  };
  const bySource = new Map(
    Object.entries(files).map(([id, file]) => [
      bytesToBase64(bytes.get(id)!),
      generatedSlides(file.titles, file.extra),
    ]),
  );
  const insertedSlides = (base64: string) => bySource.get(base64) ?? [];
  return { calls, download, insertedSlides };
}
