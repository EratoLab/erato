import { describe, expect, it } from "vitest";

import { layoutFrame, slideChecks } from "../powerpointLayoutFrame";

import type { Box, Zone } from "../powerpointLayoutFrame";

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

describe("layoutFrame", () => {
  it("takes a subtitle line under the title into the title band", () => {
    const { frame } = layoutFrame(
      SLIDE,
      [
        { name: "Title", type: "Title", box: box(54, 48, 850, 26) },
        { name: "Subtitle line", type: "Body", box: box(54, 88, 850, 20) },
      ],
      [zone(box(790, 482, 124, 42), "picture")],
    );
    expect(frame.content).toEqual({ x: 0.75, y: 1.5, w: 11.833, h: 5.194 });
  });

  it("frames the area above a title that sits at the bottom", () => {
    const { frame } = layoutFrame(
      SLIDE,
      [{ name: "Title", type: "Title", box: box(106, 443, 425, 65) }],
      [],
    );
    expect(frame.content).toEqual({ x: 1.472, y: 0.375, w: 10.389, h: 5.778 });
  });

  it("keeps no backdrop: a shape over half the slide, a panel behind a content placeholder, or one off the slide", () => {
    const { frame } = layoutFrame(
      SLIDE,
      [
        { name: "Title", type: "Title", box: box(54, 48, 500, 26) },
        { name: "Left", type: "Content", box: box(54, 140, 500, 326) },
        { name: "Right", type: "Content", box: box(640, 140, 280, 326) },
      ],
      [
        zone(box(-430, -53, 1820, 647), "shape", "Frame"),
        zone(box(608, 0, 352, 540), "shape", "Black half"),
        zone(box(-21, 48, 19, 13), "group", "Guide mark"),
        zone(box(790, 482, 124, 42), "picture", "Logo"),
      ],
    );
    expect(frame.keepOut).toEqual([
      { x: 10.972, y: 6.694, w: 1.722, h: 0.583, kind: "picture" },
    ]);
  });

  it("clips a zone to the slide and gives a line a thickness", () => {
    const { frame } = layoutFrame(
      SLIDE,
      [{ name: "Body", type: "Body", box: box(54, 140, 850, 326) }],
      [
        zone(box(900, 500, 100, 60), "picture"),
        zone(box(72, 502, 14, 0), "line"),
      ],
    );
    expect(frame.keepOut).toEqual([
      { x: 12.5, y: 6.944, w: 0.833, h: 0.556, kind: "picture" },
      { x: 1, y: 6.972, w: 0.194, h: 0.014, kind: "line" },
    ]);
  });

  it("keeps the 16 largest zones", () => {
    const zones = Array.from({ length: 18 }, (_, i) =>
      zone(box(10 + i * 50, 500, 10 + i, 10), `zone ${i}`),
    );
    const { frame, zonesLeftOut } = layoutFrame(
      SLIDE,
      [{ name: "Body", type: "Body", box: box(54, 140, 850, 326) }],
      zones,
    );
    expect(zonesLeftOut).toBe(2);
    expect(frame.keepOut.map(({ kind }) => kind)).toEqual(
      zones.slice(2).map(({ kind }) => kind),
    );
  });
});

describe("slideChecks", () => {
  const zones = [
    zone(box(92, 492, 388, 22), "footer"),
    zone(box(790, 482, 124, 42), "picture"),
  ];

  it("names shapes in a zone with the overlap and shapes past the slide's edges", () => {
    expect(
      slideChecks(
        [
          { name: "Takeaways", type: null, box: box(54, 470, 860, 40) },
          { name: "Source", type: null, box: box(-6, 530, 300, 20) },
          { name: "Footer 3", type: "Footer", box: box(92, 492, 388, 22) },
        ],
        zones,
        SLIDE,
      ),
    ).toEqual({
      collisions: [
        { shape: "Takeaways", kind: "footer", areaPt2: 6984 },
        { shape: "Takeaways", kind: "picture", areaPt2: 3472 },
      ],
      offSlide: [{ shape: "Source", byPt: { left: 6, bottom: 10 } }],
    });
  });
});
