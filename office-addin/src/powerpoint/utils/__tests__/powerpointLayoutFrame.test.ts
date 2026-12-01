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

describe("layoutFrame", () => {
  it("names the small text placeholder right under the title as the subtitle and frames the area below it", () => {
    const { frame } = layoutFrame(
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
    const { frame } = layoutFrame(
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
    const far = layoutFrame(
      SLIDE,
      [
        TITLE,
        { name: "Note", type: "Body", box: box(60, 114, 600, 24), idx: 12 },
      ],
      [LOGO],
    ).frame;
    expect(far.subtitle).toBeNull();
    expect(far.content.y).toBe(1.028);

    const chart = layoutFrame(
      SLIDE,
      [
        TITLE,
        { name: "Spark", type: "Chart", box: box(60, 80, 300, 40), idx: 5 },
      ],
      [LOGO],
    ).frame;
    expect(chart.subtitle).toBeNull();
    expect(chart.content.y).toBe(1.667);
  });

  it("has no subtitle without the placeholder's idx or without a title, and still frames below the band", () => {
    const subline = {
      name: "Subline",
      type: "Body",
      box: box(60, 80, 600, 24),
    };
    const noIdx = layoutFrame(SLIDE, [TITLE, subline], [LOGO]).frame;
    expect(noIdx.subtitle).toBeNull();
    expect(noIdx.content.y).toBe(1.444);

    expect(
      layoutFrame(SLIDE, [{ ...subline, idx: 12 }], [LOGO]).frame,
    ).toMatchObject({ title: null, subtitle: null });
  });

  it("frames the area above a title that sits at the bottom", () => {
    const { frame } = layoutFrame(
      SLIDE,
      [{ name: "Title", type: "Title", box: box(100, 440, 430, 64) }],
      [],
    );
    expect(frame.content).toEqual({ x: 1.389, y: 0.375, w: 10.556, h: 5.736 });
  });

  it("keeps no backdrop: a shape over half the slide, a panel behind a content placeholder, or one off the slide", () => {
    const { frame } = layoutFrame(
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
    const { frame } = layoutFrame(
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
    expect(frame.keepOut.map(({ kind }) => kind)).toEqual(
      zones.slice(2).map(({ kind }) => kind),
    );
  });
});
