import {
  parseWordParagraphFormatting,
  parseWordRunFormatting,
} from "./wordBlockFormatting";
import {
  isWordCrossReference,
  isWordFieldSpec,
  isWordBookmarkSpec,
  isWordContentControlSpec,
  isWordNativeStructureEdit,
} from "./wordInlineStructures";
import { isWordImageSpec, isWordDrawingSpec } from "./wordMediaContent";
import { wordPlanError, wordPointerSegment } from "./wordPlanDiagnostics";
import { parseWordTableBlock } from "./wordTableContent";

import type { WordPlanBlock, WordPlanRun } from "./wordDocumentPlan";
import type { WordNativeStructureEdit } from "./wordInlineStructures";
import type { WordPlanDiagnostics } from "./wordPlanDiagnostics";

const object = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: string[]) =>
  Object.keys(v).every((k) => allowed.includes(k));
const id = (v: unknown): v is string =>
  typeof v === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(v);
const text = (v: unknown): v is string =>
  typeof v === "string" &&
  !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(v);

export function parseWordBlock(
  value: unknown,
  depth = 0,
  issues?: WordPlanDiagnostics,
  path = "",
): WordPlanBlock | null {
  const fail = (code: string, message: string, at = path) =>
    wordPlanError(issues, at, code, message);
  if (!object(value) || !id(value.id) || depth > 12)
    return fail(
      "block-shape",
      "Each block needs an identifier of 1–100 letters, digits, underscores or hyphens; nesting cannot exceed 12.",
    );
  const parseChild = (v: unknown, childPath = path) =>
    parseWordBlock(v, depth + 1, issues, childPath);
  const validChild = (v: unknown): v is WordPlanBlock => parseChild(v) !== null;
  const normalize = (blocks: unknown[]) => blocks.map((v) => parseChild(v)!);
  if (value.type === "table") {
    const table = parseWordTableBlock(value, parseChild, issues, path);
    if (!table) return null;
    return {
      ...table,
      text: table.rows
        .map((row) =>
          row.cells
            .map((cell) => cell.blocks?.map((b) => b.text).join("\n") ?? "")
            .join("\t"),
        )
        .join("\n"),
    };
  }
  if (value.type === "image") {
    if (
      !keys(value, ["id", "type", "text", "image"]) ||
      !isWordImageSpec(value.image)
    )
      return fail(
        "image-shape",
        "Invalid image specification; use the corresponding read-tool contract.",
        `${path}/image`,
      );
    return {
      id: value.id,
      type: "image",
      text: value.image.alt ?? "",
      image: value.image,
    };
  }
  if (value.type === "drawing") {
    if (
      !keys(value, ["id", "type", "text", "drawing"]) ||
      !isWordDrawingSpec(value.drawing)
    )
      return fail(
        "drawing-shape",
        "Invalid drawing specification; use the corresponding read-tool contract.",
        `${path}/drawing`,
      );
    return {
      id: value.id,
      type: "drawing",
      text: value.drawing.text ?? "",
      drawing: value.drawing,
    };
  }
  if (value.type === "field") {
    if (
      !keys(value, ["id", "type", "text", "field"]) ||
      !isWordFieldSpec(value.field)
    )
      return fail(
        "field-shape",
        "Invalid field specification; use the corresponding read-tool contract.",
        `${path}/field`,
      );
    return {
      id: value.id,
      type: "field",
      text: value.field.text,
      field: value.field,
    };
  }
  if (value.type === "bookmark") {
    if (
      !keys(value, ["id", "type", "text", "bookmark"]) ||
      !isWordBookmarkSpec(value.bookmark, validChild)
    )
      return fail(
        "bookmark-shape",
        "Invalid bookmark specification; use the corresponding read-tool contract.",
        `${path}/bookmark`,
      );
    const children = normalize(value.bookmark.children);
    return {
      id: value.id,
      type: "bookmark",
      text: children.map((b) => b.text).join("\n"),
      bookmark: { ...value.bookmark, children },
    };
  }
  if (value.type === "content-control") {
    if (
      !keys(value, ["id", "type", "text", "control"]) ||
      !isWordContentControlSpec(value.control, validChild)
    )
      return fail(
        "content-control-shape",
        "Invalid content-control specification; use the corresponding read-tool contract.",
        `${path}/control`,
      );
    const children = normalize(value.control.children);
    return {
      id: value.id,
      type: "content-control",
      text: children.map((b) => b.text).join("\n"),
      control: { ...value.control, children },
    };
  }
  if (value.type === "native-edit") {
    const shape =
      "Invalid native-edit specification; use the corresponding read-tool contract.";
    if (
      !keys(value, ["id", "type", "text", "sourceRef", "edits"]) ||
      !id(value.sourceRef) ||
      !Array.isArray(value.edits) ||
      !value.edits.length ||
      value.edits.length > 2000
    )
      return fail("native-edit-shape", shape, `${path}/edits`);
    const edits: WordNativeStructureEdit[] = [];
    for (const [index, edit] of value.edits.entries()) {
      const at = `${path}/edits/${index}`;
      // A content control's children are checked in order and the check stops at the first
      // invalid one, so the last child seen is the one that failed.
      let child = -1;
      let childFailed = false;
      const validEditChild = (v: unknown) => {
        child++;
        childFailed = parseChild(v, `${at}/children/${child}`) === null;
        return !childFailed;
      };
      if (!isWordNativeStructureEdit(edit, validEditChild))
        return childFailed ? null : fail("native-edit-shape", shape, at);
      edits.push(edit);
    }
    return {
      id: value.id,
      type: "native-edit",
      text: "",
      sourceRef: value.sourceRef,
      edits: edits.map((e) =>
        e.kind === "content-control" && e.children
          ? { ...e, children: normalize(e.children) }
          : e,
      ),
    } as WordPlanBlock;
  }
  const unknownKey = Object.keys(value).find(
    (key) =>
      ![
        "id",
        "type",
        "text",
        "runs",
        "level",
        "styleRef",
        "list",
        "ordered",
        "format",
      ].includes(key),
  );
  if (unknownKey !== undefined)
    return fail(
      "block-key",
      `Unsupported field "${unknownKey.slice(0, 40)}" on a text block; use only the documented fields.`,
      `${path}/${wordPointerSegment(unknownKey.slice(0, 40))}`,
    );
  if (!text(value.text) || /[\r\n]/.test(value.text))
    return fail(
      "paragraph-shape",
      "Text blocks require text without newlines or control characters.",
      `${path}/text`,
    );
  if (
    value.runs !== undefined &&
    (!Array.isArray(value.runs) ||
      value.runs.length > 2000 ||
      !value.runs.every(
        (r) =>
          object(r) &&
          text(r.text) &&
          parseWordRunFormatting(r, ["text", "field"]) !== null &&
          (r.field === undefined || isWordCrossReference(r.field)),
      ) ||
      value.runs.map((r: WordPlanRun) => r.text).join("") !== value.text)
  )
    return fail(
      "runs-shape",
      "Runs must use supported formatting and concatenate exactly to text; a run's field is a REF, PAGEREF or NOTEREF instruction to a bookmark.",
      `${path}/runs`,
    );
  if (value.format !== undefined && !parseWordParagraphFormatting(value.format))
    return fail(
      "paragraph-format",
      "Invalid paragraph formatting. Use only the properties, units and values in paragraphFormatting.",
      `${path}/format`,
    );
  if (
    value.styleRef !== undefined &&
    (typeof value.styleRef !== "string" || value.styleRef.length > 200)
  )
    return fail(
      "style-shape",
      "styleRef must be a string of at most 200 characters.",
      `${path}/styleRef`,
    );
  const present = (fields: string[]) =>
    fields.find((field) => value[field] !== undefined);
  if (value.type === "paragraph") {
    const extra = present(["level", "list", "ordered"]);
    if (extra)
      return fail(
        "paragraph-fields",
        `Paragraphs do not accept ${extra}; use a heading or list-item block instead.`,
        `${path}/${extra}`,
      );
  } else if (value.type === "heading") {
    if (
      !Number.isInteger(value.level) ||
      Number(value.level) < 1 ||
      Number(value.level) > 9
    )
      return fail(
        "heading-level",
        "Headings require an integer level from 1 to 9.",
        `${path}/level`,
      );
    const extra = present(["list", "ordered"]);
    if (extra)
      return fail(
        "heading-list",
        `Headings do not accept ${extra}; use list-item blocks for lists.`,
        `${path}/${extra}`,
      );
  } else if (value.type === "list-item") {
    if (!id(value.list))
      return fail(
        "list-id",
        "List items require a list identifier of 1–100 letters, digits, underscores or hyphens.",
        `${path}/list`,
      );
    if (typeof value.ordered !== "boolean")
      return fail(
        "list-ordered",
        "List items require ordered as a boolean.",
        `${path}/ordered`,
      );
    if (
      !Number.isInteger(value.level) ||
      Number(value.level) < 0 ||
      Number(value.level) > 8
    )
      return fail(
        "list-level",
        "List items require an integer level from 0 to 8.",
        `${path}/level`,
      );
  } else
    return fail(
      "block-type",
      "Unsupported block type; use supportedBlocks from the read tool.",
      `${path}/type`,
    );
  return value as unknown as WordPlanBlock;
}

export function wordBlockChildren(block: WordPlanBlock): WordPlanBlock[] {
  return wordBlockChildEntries(block, "").map((entry) => entry.block);
}

export function wordBlockChildEntries(
  block: WordPlanBlock,
  path: string,
): { block: WordPlanBlock; path: string }[] {
  const entries = (blocks: WordPlanBlock[], prefix: string) =>
    blocks.map((child, i) => ({ block: child, path: `${prefix}/${i}` }));
  switch (block.type) {
    case "table":
      return block.rows.flatMap((row, r) =>
        row.cells.flatMap((cell, c) =>
          entries(cell.blocks ?? [], `${path}/rows/${r}/cells/${c}/blocks`),
        ),
      );
    case "bookmark":
      return entries(block.bookmark.children, `${path}/bookmark/children`);
    case "content-control":
      return entries(block.control.children, `${path}/control/children`);
    case "native-edit":
      return block.edits.flatMap((e, i) =>
        e.kind === "content-control"
          ? entries(e.children ?? [], `${path}/edits/${i}/children`)
          : [],
      );
    default:
      return [];
  }
}
