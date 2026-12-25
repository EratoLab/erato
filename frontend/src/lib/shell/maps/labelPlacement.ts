import type { MapsArea, MapsPlacedPin } from "@/lib/shell/contract/maps";

export interface LabelSize {
  width: number;
  height: number;
}

export interface LabelSpot {
  x: number;
  y: number;
  /** Drawn at `shortWidth`, cut, where the full label found no room. */
  short: boolean;
}

export interface LabelLayout {
  pins: readonly MapsPlacedPin[];
  /** Each label's full size, by pin id; a pin without one gets no label. */
  sizes: ReadonlyMap<string, LabelSize>;
  width: number;
  height: number;
  /** What labels keep clear of besides pins: the page's buttons, a badge. */
  reserved: readonly MapsArea[];
  shortWidth: number;
  /** Room between a label and its point. */
  gap?: number;
  /** Room kept free along the map's edge. */
  edge?: number;
  /** A pin's own box, centred on its point. */
  pinSize?: number;
}

const overlaps = (a: MapsArea, b: MapsArea) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

/**
 * Where each pin's label goes: around its point, above first, never over
 * another label, a pin or a reserved box, and inside the map. A label
 * without room tries again cut to `shortWidth`; one that still finds none
 * is null, and its pin stays unlabelled. Upper pins choose first.
 */
export function placeLabels({
  pins,
  sizes,
  width,
  height,
  reserved,
  shortWidth,
  gap = 8,
  edge = 6,
  pinSize = 14,
}: LabelLayout): Record<string, LabelSpot | null> {
  const taken: MapsArea[] = [
    ...reserved,
    ...pins.map((pin) => ({
      x: pin.x - pinSize / 2,
      y: pin.y - pinSize / 2,
      width: pinSize,
      height: pinSize,
    })),
  ];
  const fits = (box: MapsArea) =>
    box.x >= edge &&
    box.x + box.width <= width - edge &&
    box.y >= edge &&
    box.y + box.height <= height - edge &&
    !taken.some((other) => overlaps(other, box));
  const around = (pin: MapsPlacedPin, w: number, h: number) => {
    const centred = Math.min(
      Math.max(pin.x - w / 2, edge),
      Math.max(edge, width - edge - w),
    );
    const half = gap / 2;
    return [
      { x: centred, y: pin.y - gap - h },
      { x: centred, y: pin.y + gap },
      { x: pin.x + gap, y: pin.y - h / 2 },
      { x: pin.x - gap - w, y: pin.y - h / 2 },
      { x: pin.x + half, y: pin.y - half - h },
      { x: pin.x - half - w, y: pin.y - half - h },
      { x: pin.x + half, y: pin.y + half },
      { x: pin.x - half - w, y: pin.y + half },
    ];
  };

  const spots: Record<string, LabelSpot | null> = {};
  const order = [...pins].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const short of [false, true]) {
    for (const pin of order) {
      if (spots[pin.id]) continue;
      const size = sizes.get(pin.id);
      if (!size) {
        spots[pin.id] = null;
        continue;
      }
      const w = short ? Math.min(size.width, shortWidth) : size.width;
      const h = size.height;
      const spot = around(pin, w, h).find((candidate) =>
        fits({ ...candidate, width: w, height: h }),
      );
      spots[pin.id] = spot ? { ...spot, short } : null;
      if (spot) taken.push({ ...spot, width: w, height: h });
    }
  }
  return spots;
}

/** The pin a tap at (`x`, `y`) on the map means: on its label or near it. */
export function pinAt(
  x: number,
  y: number,
  pins: readonly MapsPlacedPin[],
  labels: Readonly<Record<string, (LabelSpot & LabelSize) | null>>,
  reach = 22,
): string | undefined {
  const onLabel = pins.find((pin) => {
    const label = labels[pin.id];
    return (
      !!label &&
      x >= label.x &&
      x <= label.x + label.width &&
      y >= label.y &&
      y <= label.y + label.height
    );
  });
  if (onLabel) return onLabel.id;
  let nearest: { id: string; distance: number } | undefined;
  for (const pin of pins) {
    const distance = Math.hypot(pin.x - x, pin.y - y);
    if (distance <= reach && (!nearest || distance < nearest.distance))
      nearest = { id: pin.id, distance };
  }
  return nearest?.id;
}
