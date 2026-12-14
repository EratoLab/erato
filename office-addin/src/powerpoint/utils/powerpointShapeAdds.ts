import { isAddShapeOp } from "./powerpointChangeValidation";
import { overlapArea, slideChecks } from "./powerpointLayoutFrame";
import { readShapes } from "./powerpointLayouts";
import { newOverlap } from "./powerpointShapeChanges";
import { failed, readEach, samePowerPointText } from "./powerpointShapeRead";

import type { PowerPointAcceptedChange } from "./powerpointAcceptedChanges";
import type { AddShapeOp } from "./powerpointChangeValidation";
import type {
  PowerPointSlideChecks,
  PowerPointSlideReport,
} from "./powerpointChangeWrite";
import type { Size } from "./powerpointLayoutFrame";
import type { ShapeRead } from "./powerpointLayouts";

const MAX_CHECKS = 10;

/** A shape the change added, as the result names it for later changes. */
export interface PowerPointNewShape {
  slide: number;
  id: string;
  name: string;
  type: string;
}

const addOps = (draft: PowerPointAcceptedChange) =>
  draft.ops.filter(isAddShapeOp);

const SHAPE_TYPE: Record<AddShapeOp["op"], string> = {
  add_table: "Table",
  add_text_box: "TextBox",
};

/** The ids on each slide that gets a new shape, read before the write to tell the new ones apart. */
export async function readShapeIdsBefore(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
): Promise<Map<string, Set<string>>> {
  const slideIds = [...new Set(addOps(draft).map((op) => op.slideId))];
  const lists = await readEach(context, slideIds, (slideId) => {
    const shapes = context.presentation.slides
      .getItem(slideId)
      .shapes.load("items/id");
    return () => shapes.items.map((shape) => shape.id);
  });
  return new Map(
    slideIds.flatMap((slideId, i) => {
      const list = lists[i];
      return failed(list) ? [] : [[slideId, new Set(list)] as const];
    }),
  );
}

/** Queues the new shapes in list order; returns the commands queued. */
export function queueShapeAdds(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
): number {
  let queued = 0;
  for (const op of addOps(draft)) {
    const shapes = context.presentation.slides.getItem(op.slideId).shapes;
    if (op.op === "add_table")
      shapes.addTable(op.rows, op.columns, {
        ...(op.values ? { values: op.values } : {}),
        ...op.box,
      });
    else shapes.addTextBox(op.text, op.box);
    queued += 1;
  }
  return queued;
}

export interface ShapeAddVerification {
  changed: string[];
  leftOut: string[];
  reports: PowerPointSlideReport[];
  followUp: boolean;
  newShapes: PowerPointNewShape[];
  /** Operations, by their index, that the checks did not find as intended. */
  missed: number[];
}

/**
 * R3 for new shapes: each found among the shapes the slide did not have before, of its type and
 * with its content, and checked for edges and for overlapping the slide's other shapes.
 */
export async function verifyShapeAdds(
  context: PowerPoint.RequestContext,
  draft: PowerPointAcceptedChange,
  before: ReadonlyMap<string, ReadonlySet<string>>,
  {
    slideSize,
    position,
    layoutName,
  }: {
    slideSize: Size | null;
    position: (slideId: string) => number;
    layoutName: (slideId: string) => string;
  },
): Promise<ShapeAddVerification> {
  const out: ShapeAddVerification = {
    changed: [],
    leftOut: [],
    reports: [],
    followUp: false,
    newShapes: [],
    missed: [],
  };
  const ops = addOps(draft);
  if (ops.length === 0) return out;
  const slideIds = [...new Set(ops.map((op) => op.slideId))];
  const lists = await readShapes(
    context,
    slideIds.map(
      (slideId) => context.presentation.slides.getItem(slideId).shapes,
    ),
    false,
    true,
  );
  const where = (slideId: string) => `slide ${position(slideId)}`;
  const taken = new Set<ShapeRead>();
  const found = ops.map((op) => {
    const list = lists[slideIds.indexOf(op.slideId)];
    const known = before.get(op.slideId);
    const shape = known
      ? list?.find(
          (item) =>
            !known.has(item.id) &&
            !taken.has(item) &&
            item.shapeType === SHAPE_TYPE[op.op],
        )
      : undefined;
    if (shape) taken.add(shape);
    return shape;
  });
  const placed = ops.flatMap((op, i) =>
    found[i] ? [{ op, shape: found[i] }] : [],
  );
  const contents = await readEach(context, placed, ({ op, shape }) => {
    if (op.op === "add_text_box") {
      const range = shape.proxy
        .getTextFrameOrNullObject()
        .textRange.load("text");
      return () => samePowerPointText(range.text, op.text);
    }
    const table = shape.proxy.getTable().load("rowCount,columnCount,values");
    return () =>
      table.rowCount === op.rows &&
      table.columnCount === op.columns &&
      (op.values === null ||
        table.values.every((row, r) =>
          row.every((cell, c) =>
            samePowerPointText(cell, op.values?.[r]?.[c] ?? ""),
          ),
        ));
  });
  ops.forEach((op, i) => {
    const shape = found[i];
    const at = placed.findIndex((item) => item.op === op);
    const right = at >= 0 && contents[at] === true;
    const what = op.op === "add_table" ? "new table" : "new text box";
    if (!shape) {
      out.leftOut.push(`${where(op.slideId)}: ${what} not found`);
      out.missed.push(op.index);
      return;
    }
    out.newShapes.push({
      slide: position(op.slideId),
      id: shape.id,
      name: shape.name,
      type: shape.shapeType,
    });
    if (right)
      out.changed.push(`${where(op.slideId)}: ${what} “${shape.name}”`);
    else {
      out.leftOut.push(
        `${where(op.slideId)}: ${what} “${shape.name}” not as intended`,
      );
      out.missed.push(op.index);
    }
  });
  slideIds.forEach((slideId, i) => {
    const list = lists[i];
    const added = placed
      .map(({ shape }) => shape)
      .filter((shape) => list?.includes(shape));
    if (!list || added.length === 0) return;
    const pairs = new Set<string>();
    const checks: PowerPointSlideChecks = {
      titlePlaceholder: null,
      collisions: [],
      offSlide: slideChecks(added, [], slideSize).offSlide.slice(0, MAX_CHECKS),
      emptyPlaceholders: [],
      fitUnchecked: [],
      overlaps: added
        .flatMap((shape) =>
          list.flatMap((other) => {
            const pair = [shape.id, other.id].sort().join("|");
            const area = overlapArea(shape.box, other.box);
            if (other === shape || pairs.has(pair) || !newOverlap(0, area))
              return [];
            pairs.add(pair);
            return [
              {
                shape: shape.name,
                with: other.name,
                areaPt2: Math.round(area),
              },
            ];
          }),
        )
        .slice(0, MAX_CHECKS),
    };
    out.followUp ||= checks.offSlide.length > 0 || checks.overlaps!.length > 0;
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
