import {
  FOOTER_KINDS,
  overlapArea,
  slideChecks,
} from "./powerpointLayoutFrame";
import { readShapes } from "./powerpointLayouts";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import {
  GROW_TO_FIT,
  isShapeDraftOp,
  newOverlap,
  plannedTexts,
  shapeKey,
  zonesOf,
} from "./powerpointShapeChanges";
import {
  failed,
  normalizePowerPointText,
  readEach,
} from "./powerpointShapeRead";

import type { PowerPointAcceptedChange } from "./powerpointAcceptedChanges";
import type {
  PowerPointSlideChecks,
  PowerPointSlideReport,
} from "./powerpointChangeWrite";
import type { Box, Size } from "./powerpointLayoutFrame";
import type { ShapeRead } from "./powerpointLayouts";
import type { ShapeDraftOp } from "./powerpointShapeChanges";

const SAME_BOX_PT = 1;
const GROWN_PT = 0.5;
const MAX_CHECKS = 10;

export interface ShapeTargets {
  proxies: Map<string, PowerPoint.Shape>;
  autoSize: Map<string, string | null>;
}

const shapeOps = (draft: PowerPointAcceptedChange) =>
  draft.ops.filter(isShapeDraftOp);

const opKey = (op: ShapeDraftOp) => shapeKey(op.slideId, op.shape.id);

const SIDES = ["left", "top", "width", "height"] as const;

/** Within the tolerance; a grow-to-fit box's height is PowerPoint's, so it is left out. */
const near = (a: Box, b: Box, height: boolean) =>
  SIDES.every(
    (side) =>
      (side === "height" && !height) ||
      Math.abs(a[side] - b[side]) <= SAME_BOX_PT,
  );

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * R1 for the shape operations: every written shape is still at the top level of its slide, its
 * whole text and each target range read as checked, a placed shape keeps its box and every cell
 * its old text. Reads only.
 */
export async function recheckShapes(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
): Promise<{ leftOut: string[]; targets: ShapeTargets }> {
  const targets: ShapeTargets = { proxies: new Map(), autoSize: new Map() };
  const ops = shapeOps(draft);
  const leftOut = new Set<string>();
  if (ops.length === 0) return { leftOut: [], targets };
  const where = (slideId: string) =>
    `slide ${draft.before.indexOf(slideId) + 1}`;
  const slideIds = [...new Set(ops.map((op) => op.slideId))];
  const lists = await readEach(context, slideIds, (slideId) => {
    const shapes = context.presentation.slides
      .getItem(slideId)
      .shapes.load("items/id,items/left,items/top,items/width,items/height");
    return () => shapes.items;
  });
  for (const op of ops) {
    const list = lists[slideIds.indexOf(op.slideId)];
    if (failed(list)) {
      leftOut.add(
        `${where(op.slideId)}: PowerPoint did not hand over its shapes`,
      );
      continue;
    }
    const proxy = list.find((item) => item.id === op.shape.id);
    if (proxy) targets.proxies.set(opKey(op), proxy);
    else leftOut.add(`${where(op.slideId)}: “${op.shape.name}” is gone`);
  }
  const changed = (op: { slideId: string; shape: { name: string } }) =>
    leftOut.add(
      `${where(op.slideId)}: “${op.shape.name}” changed since the check`,
    );

  const planned = plannedTexts(draft.ops).filter((item) =>
    targets.proxies.has(shapeKey(item.slideId, item.shape.id)),
  );
  const proxyOf = (item: { slideId: string; shape: { id: string } }) =>
    targets.proxies.get(shapeKey(item.slideId, item.shape.id))!;
  const texts = await readEach(context, planned, (item) => {
    const frame = proxyOf(item)
      .getTextFrameOrNullObject()
      .load("autoSizeSetting");
    const range = frame.textRange.load("text");
    return () => ({ raw: range.text, autoSize: frame.autoSizeSetting });
  });
  const same = planned.filter((item, i) => {
    const read = texts[i];
    if (failed(read) || read.raw !== item.shape.raw) {
      changed(item);
      return false;
    }
    targets.autoSize.set(shapeKey(item.slideId, item.shape.id), read.autoSize);
    return true;
  });
  const edits = same.flatMap((item) =>
    item.edits.map((edit) => ({ item, edit })),
  );
  const ranges = await readEach(context, edits, ({ item, edit }) => {
    const range = proxyOf(item)
      .getTextFrameOrNullObject()
      .textRange.getSubstring(edit.start, edit.length)
      .load("text");
    return () => range.text;
  });
  edits.forEach(({ item, edit }, i) => {
    const text = ranges[i];
    if (failed(text) || text !== edit.old) changed(item);
  });

  const boxOf = (proxy: PowerPoint.Shape): Box => ({
    left: proxy.left,
    top: proxy.top,
    width: proxy.width,
    height: proxy.height,
  });
  for (const op of ops) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "place_shape" || !proxy) continue;
    if (!near(boxOf(proxy), op.shape.box, op.shape.autoSize !== GROW_TO_FIT))
      changed(op);
    const { reference } = op;
    const list = lists[slideIds.indexOf(op.slideId)];
    if (!reference || failed(list)) continue;
    const now = list.find((item) => item.id === reference.id);
    if (!now) leftOut.add(`${where(op.slideId)}: “${reference.name}” is gone`);
    else if (!near(boxOf(now), reference.box, true))
      changed({ slideId: op.slideId, shape: reference });
  }

  const cells = ops.flatMap((op) =>
    op.op === "edit_table" && targets.proxies.has(opKey(op))
      ? op.cells.map((cell) => ({ op, cell }))
      : [],
  );
  const cellTexts = await readEach(context, cells, ({ op, cell }) => {
    const read = targets.proxies
      .get(opKey(op))!
      .getTable()
      .getCellOrNullObject(cell.row, cell.column)
      .load("text");
    return () => (read.isNullObject ? null : read.text);
  });
  cells.forEach(({ op, cell }, i) => {
    const text = cellTexts[i];
    if (failed(text) || text !== cell.old) changed(op);
  });
  return { leftOut: [...leftOut], targets };
}

/** Text from the highest start down, then boxes, then cells; returns the commands queued. */
export function queueShapeWrites(
  draft: PowerPointAcceptedChange,
  targets: ShapeTargets,
): number {
  let queued = 0;
  for (const item of plannedTexts(draft.ops)) {
    const proxy = targets.proxies.get(shapeKey(item.slideId, item.shape.id));
    if (!proxy) continue;
    const range = proxy.textFrame.textRange;
    if (item.whole !== null) {
      range.text = item.whole;
      queued += 1;
    }
    for (const edit of item.edits) {
      range.getSubstring(edit.start, edit.length).text = edit.text;
      queued += 1;
    }
  }
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "place_shape" || !proxy) continue;
    for (const side of SIDES) {
      const value = op.write[side];
      if (value !== undefined) proxy[side] = value;
    }
    queued += 1;
  }
  for (const op of shapeOps(draft)) {
    const proxy = targets.proxies.get(opKey(op));
    if (op.op !== "edit_table" || !proxy) continue;
    const table = proxy.getTable();
    for (const cell of op.cells)
      table.getCellOrNullObject(cell.row, cell.column).text = cell.text;
    queued += 1;
  }
  return queued;
}

/**
 * PowerPoint leaves a grow-to-fit box at its old height after an add-in write; assigning the
 * setting again makes it grow (measured on Windows). Queued last, so a throw here loses nothing.
 */
export function queueAutoFit(
  draft: PowerPointAcceptedChange,
  targets: ShapeTargets,
): number {
  let queued = 0;
  for (const item of plannedTexts(draft.ops)) {
    const key = shapeKey(item.slideId, item.shape.id);
    const proxy = targets.proxies.get(key);
    if (!proxy || targets.autoSize.get(key) !== GROW_TO_FIT) continue;
    proxy.getTextFrameOrNullObject().autoSizeSetting = GROW_TO_FIT;
    queued += 1;
  }
  return queued;
}

export interface ShapeVerification {
  changed: string[];
  leftOut: string[];
  reports: PowerPointSlideReport[];
  followUp: boolean;
}

/**
 * R3 for the shape operations: the written texts, boxes and cells, and per edited slide the checks
 * on the written shapes only, against their boxes before the change: new keep-out collisions, new
 * overlaps, edges, emptied placeholders, and text that got longer where no check covers its fit.
 */
export async function verifyShapes(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
  {
    targets,
    slideSize,
    position,
    layoutName,
  }: {
    targets: ShapeTargets;
    slideSize: Size | null;
    position: (slideId: string) => number;
    layoutName: (slideId: string) => string;
  },
): Promise<ShapeVerification> {
  const ops = shapeOps(draft);
  const out: ShapeVerification = {
    changed: [],
    leftOut: [],
    reports: [],
    followUp: false,
  };
  if (ops.length === 0) return out;
  const slideIds = [...new Set(ops.map((op) => op.slideId))];
  const lists = await readShapes(
    context,
    slideIds.map(
      (slideId) => context.presentation.slides.getItem(slideId).shapes,
    ),
    true,
    true,
  );
  const after = new Map<string, ShapeRead>();
  slideIds.forEach((slideId, i) =>
    (lists[i] ?? []).forEach((shape) =>
      after.set(shapeKey(slideId, shape.id), shape),
    ),
  );
  const where = (slideId: string) => `slide ${position(slideId)}`;

  const planned = plannedTexts(draft.ops);
  const found = planned.filter((item) =>
    after.has(shapeKey(item.slideId, item.shape.id)),
  );
  const reads = await readEach(context, found, (item) => {
    const range = after
      .get(shapeKey(item.slideId, item.shape.id))!
      .proxy.getTextFrameOrNullObject()
      .textRange.load("text");
    return () => range.text;
  });
  const texts = planned.map((item) => {
    const at = found.indexOf(item);
    return at < 0 ? null : reads[at];
  });
  const textAfter = new Map<string, string>();
  planned.forEach((item, i) => {
    const text = texts[i];
    const key = shapeKey(item.slideId, item.shape.id);
    if (
      text !== null &&
      !failed(text) &&
      normalizePowerPointText(text) === normalizePowerPointText(item.after)
    ) {
      textAfter.set(key, normalizePowerPointText(text));
      out.changed.push(`${where(item.slideId)}: text of “${item.shape.name}”`);
    } else
      out.leftOut.push(
        `${where(item.slideId)}: text of “${item.shape.name}” not as intended`,
      );
  });

  for (const op of ops) {
    if (op.op !== "place_shape") continue;
    const shape = after.get(opKey(op));
    if (shape && near(shape.box, op.box, op.shape.autoSize !== GROW_TO_FIT))
      out.changed.push(`${where(op.slideId)}: “${op.shape.name}” placed`);
    else
      out.leftOut.push(
        `${where(op.slideId)}: “${op.shape.name}” not where intended`,
      );
  }

  const cells = ops.flatMap((op) =>
    op.op === "edit_table" && after.has(opKey(op))
      ? op.cells.map((cell) => ({ op, cell }))
      : [],
  );
  const cellTexts = await readEach(context, cells, ({ op, cell }) => {
    const read = after
      .get(opKey(op))!
      .proxy.getTable()
      .getCellOrNullObject(cell.row, cell.column)
      .load("text");
    return () => (read.isNullObject ? null : read.text);
  });
  for (const op of ops) {
    if (op.op !== "edit_table") continue;
    const right = new Set(
      cells.flatMap(({ op: owner, cell }, i) => {
        const text = cellTexts[i];
        return owner === op &&
          !failed(text) &&
          text !== null &&
          normalizePowerPointText(text) === cell.text
          ? [cell]
          : [];
      }),
    );
    const wrong = op.cells.filter((cell) => !right.has(cell));
    for (const cell of wrong)
      out.leftOut.push(
        `${where(op.slideId)}: cell (${cell.row}, ${cell.column}) of “${op.shape.name}” not as intended`,
      );
    if (wrong.length < op.cells.length)
      out.changed.push(
        `${where(op.slideId)}: ${plural(op.cells.length - wrong.length, "cell")} of “${op.shape.name}”`,
      );
  }

  slideIds.forEach((slideId, i) => {
    const shapes = lists[i];
    const edited = draft.editedSlides.get(slideId);
    if (!shapes || !edited) return;
    const { checks, followUp } = editedChecks(
      draft,
      slideId,
      shapes,
      edited.shapes,
      zonesOf(draft.analyses, edited.layoutId),
      slideSize,
      { targets, textAfter },
    );
    out.followUp ||= followUp;
    out.reports.push({
      id: slideId,
      position: position(slideId),
      change: "edited",
      layout: layoutName(slideId),
      checks,
    });
  });
  return out;
}

function editedChecks(
  draft: PowerPointAcceptedChange,
  slideId: string,
  shapes: readonly ShapeRead[],
  beforeShapes: readonly { id: string; box: Box }[],
  zones: ReturnType<typeof zonesOf>,
  slideSize: Size | null,
  {
    targets,
    textAfter,
  }: { targets: ShapeTargets; textAfter: Map<string, string> },
): { checks: PowerPointSlideChecks; followUp: boolean } {
  const ops = shapeOps(draft).filter((op) => op.slideId === slideId);
  const before = new Map(beforeShapes.map((shape) => [shape.id, shape.box]));
  const announced = new Set(
    ops.flatMap((op) => (op.op === "place_shape" ? op.announced : [])),
  );
  const written = [...new Set(ops.map((op) => op.shape.id))];
  const placeholders = shapes.filter(
    (shape) => shape.shapeType === "Placeholder",
  );
  const checks: PowerPointSlideChecks = {
    titlePlaceholder: placeholders.every((shape) => shape.type !== null)
      ? placeholders.some(
          (shape) => shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
        )
      : null,
    collisions: [],
    offSlide: [],
    emptyPlaceholders: [],
    fitUnchecked: [],
    overlaps: [],
  };
  let followUp = false;
  const pairs = new Set<string>();
  for (const id of written) {
    const shape = shapes.find((item) => item.id === id);
    const was = before.get(id);
    if (!shape || !was) continue;
    const off = slideChecks([shape], [], slideSize).offSlide[0];
    const offBefore = slideChecks([{ ...shape, box: was }], [], slideSize)
      .offSlide[0];
    if (
      off &&
      Object.entries(off.byPt).some(
        ([side, by]) => by > (offBefore?.byPt[side] ?? 0) + GROWN_PT,
      )
    ) {
      checks.offSlide.push(off);
      followUp = true;
    }
    if (!(shape.type && FOOTER_KINDS[shape.type]))
      for (const zone of zones) {
        const area = overlapArea(shape.box, zone.box);
        if (!newOverlap(overlapArea(was, zone.box), area)) continue;
        checks.collisions.push({
          shape: shape.name,
          kind: zone.kind,
          areaPt2: Math.round(area),
        });
        followUp ||= !announced.has(`${id}|zone:${zone.kind}`);
      }
    for (const other of shapes) {
      const pair = [id, other.id].sort().join("|");
      if (other.id === id || pairs.has(pair)) continue;
      const area = overlapArea(shape.box, other.box);
      if (
        !newOverlap(overlapArea(was, before.get(other.id) ?? other.box), area)
      )
        continue;
      pairs.add(pair);
      checks.overlaps!.push({
        shape: shape.name,
        with: other.name,
        areaPt2: Math.round(area),
      });
      followUp ||=
        !announced.has(`${id}|${other.id}`) &&
        !announced.has(`${other.id}|${id}`);
    }
    const key = shapeKey(slideId, id);
    const text = textAfter.get(key);
    if (text === undefined) continue;
    if (shape.shapeType === "Placeholder" && text === "") {
      checks.emptyPlaceholders.push({
        id,
        key: null,
        name: shape.name,
        type: shape.type ?? "unknown",
      });
      followUp ||=
        !!shape.type &&
        (TITLE_PLACEHOLDER_TYPES.has(shape.type) || shape.type === "Subtitle");
    }
    const raw = ops.find((op) => op.shape.id === id)?.shape.raw ?? "";
    // A grow-to-fit box counts as fitted only once it measurably grew: the re-set is unmeasured on Mac.
    const grew =
      targets.autoSize.get(key) === GROW_TO_FIT &&
      shape.box.height > was.height + GROWN_PT;
    if (!grew && text.length > normalizePowerPointText(raw).length)
      checks.fitUnchecked.push(shape.name);
  }
  for (const list of [
    "collisions",
    "offSlide",
    "emptyPlaceholders",
    "fitUnchecked",
    "overlaps",
  ] as const)
    (checks[list] as unknown[]).splice(MAX_CHECKS);
  return { checks, followUp };
}
