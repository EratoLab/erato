import { describe, expect, it } from "vitest";

import { normalizeWordDocumentPlan } from "../wordDocumentPlan";

import type {
  WordAuthoringSnapshot,
  WordDocumentPlan,
  WordPlanBlock,
} from "../wordDocumentPlan";

const snapshot = (defaultTable: boolean) =>
  ({
    styles: [
      { id: "Normal", name: "Normal", type: "paragraph", default: true },
      { id: "TableNormal", name: "Normal Table", type: "table" },
      {
        id: "FictiveTable",
        name: "Fictive Table",
        type: "table",
        ...(defaultTable ? { defaultTable: true } : {}),
      },
      { id: "TableGrid", name: "Table Grid", type: "table" },
    ],
    blocks: [],
  }) as unknown as WordAuthoringSnapshot;

const table = (extra: Record<string, unknown> = {}) =>
  ({
    id: "t1",
    type: "table",
    rows: [
      { cells: [{ blocks: [{ id: "c1", type: "paragraph", text: "A" }] }] },
    ],
    ...extra,
  }) as unknown as WordPlanBlock;

const plan = (block: WordPlanBlock): WordDocumentPlan => ({
  version: 1,
  snapshot: "s",
  readToken: "r",
  scope: "body",
  entries: [{ kind: "new", blocks: [block] } as never],
  deleted: [],
});

const tableOf = (normalized: WordDocumentPlan) =>
  (normalized.entries[0] as unknown as { blocks: WordPlanBlock[] })
    .blocks[0] as WordPlanBlock & { format?: { styleRef?: string } };

describe("a new table's style", () => {
  it("is the document's default table style when the plan names none", () => {
    expect(
      tableOf(normalizeWordDocumentPlan(plan(table()), snapshot(true))).format
        ?.styleRef,
    ).toBe("FictiveTable");
  });

  it("stays as the plan names it, and as Word's plain table without a default", () => {
    expect(
      tableOf(
        normalizeWordDocumentPlan(
          plan(table({ format: { styleRef: "TableGrid" } })),
          snapshot(true),
        ),
      ).format?.styleRef,
    ).toBe("TableGrid");
    expect(
      tableOf(normalizeWordDocumentPlan(plan(table()), snapshot(false))).format,
    ).toBeUndefined();
  });

  it("leaves a kept table alone", () => {
    expect(
      tableOf(
        normalizeWordDocumentPlan(
          plan(table({ sourceRef: "b3" })),
          snapshot(true),
        ),
      ).format,
    ).toBeUndefined();
  });
});
