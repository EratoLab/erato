import { describe, expect, it } from "vitest";

import { layoutFrame } from "../powerpointLayoutFrame";

import type { Box, FramePlaceholder, Zone } from "../powerpointLayoutFrame";

const SLIDE = { width: 960, height: 540 };
const box = (
  left: number,
  top: number,
  width: number,
  height: number,
): Box => ({
  left,
  top,
  width,
  height,
});
const zone = (b: Box, kind = "shape", name = kind): Zone => ({
  box: b,
  kind,
  name,
});
const TITLE: FramePlaceholder = {
  name: "Title",
  type: "Title",
  box: box(60, 30, 780, 44),
};
const LOGO = zone(box(836, 498, 92, 30), "picture", "Logo");
const FOOTER: FramePlaceholder = {
  name: "Footer",
  type: "Footer",
  box: box(130, 506, 300, 18),
};

function frameOf(...args: Parameters<typeof layoutFrame>) {
  const { frame } = layoutFrame(...args);
  if (!frame) throw new Error("no frame");
  return frame;
}

describe("layoutFrame", () => {
  it("names the small text placeholder right under the title as the subtitle and frames the area below it", () => {
    const frame = frameOf(
      SLIDE,
      [
        TITLE,
        { name: "Subline", type: "Body", box: box(60, 80, 600, 24), idx: 12 },
      ],
      [LOGO],
    );
    expect(frame).toMatchObject({
      title: { x: 0.833, y: 0.417, w: 10.833, h: 0.611 },
      subtitle: { x: 0.833, y: 1.111, w: 8.333, h: 0.333, idx: 12 },
      content: { x: 0.833, y: 1.444, w: 11.667, h: 5.472 },
    });
  });

  it("takes a small Subtitle placeholder as the subtitle, and keeps a content placeholder as the content", () => {
    const frame = frameOf(
      SLIDE,
      [
        TITLE,
        {
          name: "Subtitle",
          type: "Subtitle",
          box: box(60, 78, 500, 30),
          idx: 1,
        },
        { name: "Body", type: "Body", box: box(60, 130, 840, 320), idx: 2 },
      ],
      [],
    );
    expect(frame.subtitle).toEqual({
      x: 0.833,
      y: 1.083,
      w: 6.944,
      h: 0.417,
      idx: 1,
    });
    expect(frame.content).toEqual({ x: 0.833, y: 1.806, w: 11.667, h: 4.444 });
  });

  it("has no subtitle where the first field starts more than half an inch under the title, or holds no text", () => {
    const far = frameOf(
      SLIDE,
      [
        TITLE,
        { name: "Note", type: "Body", box: box(60, 114, 600, 24), idx: 12 },
      ],
      [LOGO],
    );
    expect(far.subtitle).toBeNull();
    expect(far.content.y).toBe(1.028);

    const chart = frameOf(
      SLIDE,
      [
        TITLE,
        { name: "Spark", type: "Chart", box: box(60, 80, 300, 40), idx: 5 },
      ],
      [LOGO],
    );
    expect(chart.subtitle).toBeNull();
    expect(chart.content.y).toBe(1.667);
  });

  it("has no subtitle without the placeholder's idx or without a title, and still frames below the band", () => {
    const subline = {
      name: "Subline",
      type: "Body",
      box: box(60, 80, 600, 24),
    };
    const noIdx = frameOf(SLIDE, [TITLE, subline], [LOGO]);
    expect(noIdx.subtitle).toBeNull();
    expect(noIdx.content.y).toBe(1.444);

    expect(frameOf(SLIDE, [{ ...subline, idx: 12 }], [LOGO])).toMatchObject({
      title: null,
      subtitle: null,
    });
  });

  it("frames the area below a rule under the title, not the whole slide", () => {
    const frame = frameOf(
      SLIDE,
      [TITLE, FOOTER],
      [zone(box(60, 84, 840, 0), "line", "Title rule")],
    );
    expect(frame.title).toEqual({ x: 0.833, y: 0.417, w: 10.833, h: 0.611 });
    expect(frame.content).toEqual({ x: 0.833, y: 1.181, w: 11.667, h: 5.847 });
  });

  it("lets a zone beside the title's column not end the area", () => {
    const frame = frameOf(
      SLIDE,
      [TITLE, FOOTER],
      [zone(box(900, 110, 30, 30), "shape", "Marker")],
    );
    expect(frame.content).toEqual({ x: 0.833, y: 1.028, w: 11.667, h: 6 });
  });

  it("frames the larger side of a title that leaves no inch, never over it", () => {
    const frame = frameOf(
      SLIDE,
      [{ name: "Title", type: "Title", box: box(60, 30, 840, 440) }],
      [],
    );
    expect(frame.content).toEqual({ x: 0.667, y: 6.528, w: 12, h: 0.597 });
  });

  it("names no subtitle for column headings side by side or a field off to the title's side", () => {
    const emu = (...values: number[]) =>
      box(
        ...(values.map((v) => v / 12700) as [number, number, number, number]),
      );
    const comparison = frameOf(
      { width: 720, height: 540 },
      [
        {
          name: "Title",
          type: "Title",
          box: emu(457200, 274638, 8229600, 1143000),
        },
        {
          name: "Left heading",
          type: "Body",
          box: emu(457200, 1535113, 4040188, 639762),
          idx: 1,
        },
        {
          name: "Left content",
          type: "Content",
          box: emu(457200, 2174875, 4040188, 3951288),
          idx: 2,
        },
        {
          name: "Right heading",
          type: "Body",
          box: emu(4645025, 1535113, 4041775, 639762),
          idx: 3,
        },
        {
          name: "Right content",
          type: "Content",
          box: emu(4645025, 2174875, 4041775, 3951288),
          idx: 4,
        },
      ],
      [],
    );
    expect(comparison.subtitle).toBeNull();
    expect(comparison.content).toEqual({ x: 0.5, y: 2.378, w: 9, h: 4.321 });

    const aside = frameOf(
      SLIDE,
      [
        { name: "Title", type: "Title", box: box(60, 30, 400, 44) },
        { name: "Tag", type: "Body", box: box(600, 80, 300, 24), idx: 5 },
      ],
      [LOGO],
    );
    expect(aside.subtitle).toBeNull();
  });

  it("gives no frame where the title or a text placeholder has no box, and skips an unplaced footer", () => {
    const none = box(0, 0, 0, 0);
    expect(
      layoutFrame(SLIDE, [{ ...TITLE, box: none }, FOOTER], []).frame,
    ).toBeNull();
    expect(
      layoutFrame(
        SLIDE,
        [TITLE, { name: "Body", type: "Content", box: none, idx: 1 }],
        [],
      ).frame,
    ).toBeNull();
    expect(
      frameOf(SLIDE, [TITLE, { ...FOOTER, box: none }], []).keepOut,
    ).toEqual([]);
  });

  it("frames the area above a title that sits at the bottom", () => {
    const frame = frameOf(
      SLIDE,
      [{ name: "Title", type: "Title", box: box(100, 440, 430, 64) }],
      [],
    );
    expect(frame.content).toEqual({ x: 1.389, y: 0.375, w: 10.556, h: 5.736 });
  });

  it("keeps no backdrop: a shape over half the slide, a panel behind a content placeholder, or one off the slide", () => {
    const frame = frameOf(
      SLIDE,
      [
        { name: "Title", type: "Title", box: box(60, 30, 500, 44) },
        { name: "Left", type: "Content", box: box(60, 130, 500, 320) },
        { name: "Right", type: "Content", box: box(620, 130, 300, 320) },
      ],
      [
        zone(box(-200, -40, 1360, 620), "shape", "Bleed frame"),
        zone(box(600, 0, 360, 540), "shape", "Side panel"),
        zone(box(-30, 30, 20, 12), "group", "Crop mark"),
        LOGO,
      ],
    );
    expect(frame.keepOut).toEqual([
      { x: 11.611, y: 6.917, w: 1.278, h: 0.417, kind: "picture" },
    ]);
  });

  it("clips a zone to the slide and gives a line a thickness", () => {
    const frame = frameOf(
      SLIDE,
      [{ name: "Body", type: "Body", box: box(60, 130, 840, 320) }],
      [
        zone(box(900, 500, 100, 60), "picture"),
        zone(box(60, 498, 48, 0), "line"),
      ],
    );
    expect(frame.keepOut).toEqual([
      { x: 12.5, y: 6.944, w: 0.833, h: 0.556, kind: "picture" },
      { x: 0.833, y: 6.917, w: 0.667, h: 0.014, kind: "line" },
    ]);
  });

  it("gives idx and text only to the footer zones a new slide shows, and no text over 200 characters", () => {
    const frame = frameOf(
      SLIDE,
      [
        TITLE,
        { ...FOOTER, idx: 11, text: "Fictive Ltd" },
        {
          name: "Date",
          type: "Date",
          box: box(700, 506, 160, 18),
          idx: 10,
          text: "x".repeat(201),
        },
        {
          name: "Number",
          type: "SlideNumber",
          box: box(60, 506, 40, 18),
          idx: 12,
        },
      ],
      [],
      new Set(["Footer", "Date"]),
    );
    expect(frame.keepOut).toEqual([
      {
        x: 1.806,
        y: 7.028,
        w: 4.167,
        h: 0.25,
        kind: "footer",
        idx: 11,
        text: "Fictive Ltd",
      },
      { x: 9.722, y: 7.028, w: 2.222, h: 0.25, kind: "date", idx: 10 },
      { x: 0.833, y: 7.028, w: 0.556, h: 0.25, kind: "slideNumber" },
    ]);
  });

  it("keeps the 16 largest zones", () => {
    const zones = Array.from({ length: 18 }, (_, i) =>
      zone(box(10 + i * 50, 500, 10 + i, 10), `zone ${i}`),
    );
    const { frame, zonesLeftOut } = layoutFrame(
      SLIDE,
      [{ name: "Body", type: "Body", box: box(60, 130, 840, 320) }],
      zones,
    );
    expect(zonesLeftOut).toBe(2);
    expect(frame?.keepOut.map(({ kind }) => kind)).toEqual(
      zones.slice(2).map(({ kind }) => kind),
    );
  });
});
