import {
  child,
  children,
  descendants,
  EditablePackage,
  element,
  insertChild,
  OOXML,
  OOXML_REL,
} from "../../utils/officePackage";

const { x: X, r: R } = OOXML;

export interface CellRange {
  sheet: string;
  /** The sheet name as the formula wrote it, quotes included, kept when the range is written back. */
  sheetToken: string;
  r1: number;
  c1: number;
  r2: number;
  c2: number;
}

const columnName = (c: number) => {
  let name = "";
  for (let n = c; n > 0; n = Math.floor((n - 1) / 26))
    name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
};
const columnIndex = (letters: string) =>
  [...letters.toUpperCase()].reduce(
    (n, char) => n * 26 + char.charCodeAt(0) - 64,
    0,
  );
export const cellName = (r: number, c: number) => `${columnName(c)}${r}`;

function parseCell(ref: string): [number, number] | null {
  const match = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/.exec(ref);
  return match ? [Number(match[2]), columnIndex(match[1])] : null;
}

/** `Sheet1!$B$2:$B$5` or `'Q1 data'!$A$1`: one rectangle on one sheet, nothing else. */
export function parseRange(formula: string): CellRange | null {
  const match =
    /^((?:'(?:[^']|'')+')|[^!'\s,()]+)!([^!,:\s]+)(?::([^!,:\s]+))?$/.exec(
      formula.trim(),
    );
  if (!match) return null;
  const sheet = match[1].startsWith("'")
    ? match[1].slice(1, -1).replace(/''/g, "'")
    : match[1];
  const a = parseCell(match[2]);
  const b = match[3] ? parseCell(match[3]) : a;
  if (!a || !b) return null;
  return {
    sheet,
    sheetToken: match[1],
    r1: Math.min(a[0], b[0]),
    c1: Math.min(a[1], b[1]),
    r2: Math.max(a[0], b[0]),
    c2: Math.max(a[1], b[1]),
  };
}

export const formatRange = (range: CellRange) => {
  const a = `$${columnName(range.c1)}$${range.r1}`;
  const b = `$${columnName(range.c2)}$${range.r2}`;
  return `${range.sheetToken}!${a === b ? a : `${a}:${b}`}`;
};

/** The cells of a range in reading order. */
export function rangeCells(range: CellRange): [number, number][] {
  const out: [number, number][] = [];
  for (let r = range.r1; r <= range.r2; r++)
    for (let c = range.c1; c <= range.c2; c++) out.push([r, c]);
  return out;
}

export type CellValue = string | number | null;

interface SheetState {
  part: string;
  doc: Document;
  rows: Map<number, Element>;
  tables: { part: string; doc: Document }[];
  touched: boolean;
}

/** A chart's embedded workbook, opened to write the chart's cells. */
export class ChartWorkbook {
  private readonly sheets = new Map<string, SheetState>();
  private sharedStrings: {
    part: string;
    doc: Document;
    texts: string[];
  } | null = null;
  private workbookPart = "";
  private hasFormulas = false;
  private touchedAny = false;

  private constructor(private readonly pkg: EditablePackage) {}

  static async open(bytes: Uint8Array): Promise<ChartWorkbook> {
    const book = new ChartWorkbook(await EditablePackage.open(bytes));
    await book.load();
    return book;
  }

  private async load() {
    const { pkg } = this;
    const main = (await pkg.relationshipOfType("", OOXML_REL.officeDocument))
      ?.target;
    if (!main || !pkg.has(main)) throw new Error("it has no workbook part");
    this.workbookPart = main;
    const workbook = await pkg.xml(main);
    for (const sheet of descendants(workbook, X, "sheet")) {
      const rel = await pkg.relationship(
        main,
        sheet.getAttributeNS(R, "id") ?? "",
      );
      if (!rel || rel.type !== OOXML_REL.worksheet || !pkg.has(rel.target))
        continue;
      const doc = await pkg.xml(rel.target);
      const rows = new Map<number, Element>();
      for (const row of descendants(doc, X, "row")) {
        const r = Number(row.getAttribute("r"));
        if (!Number.isInteger(r) || r < 1)
          throw new Error("a row of its sheet has no number");
        rows.set(r, row);
        for (const cell of children(row, X, "c"))
          if (!cell.getAttribute("r"))
            throw new Error("a cell of its sheet has no reference");
      }
      if (descendants(doc, X, "f").length > 0) this.hasFormulas = true;
      const tables = [];
      for (const tableRel of await pkg.relationships(rel.target))
        if (tableRel.type === OOXML_REL.table && pkg.has(tableRel.target))
          tables.push({
            part: tableRel.target,
            doc: await pkg.xml(tableRel.target),
          });
      this.sheets.set(sheet.getAttribute("name") ?? "", {
        part: rel.target,
        doc,
        rows,
        tables,
        touched: false,
      });
    }
    const shared = await pkg.relationshipOfType(main, OOXML_REL.sharedStrings);
    if (shared && pkg.has(shared.target)) {
      const doc = await pkg.xml(shared.target);
      this.sharedStrings = {
        part: shared.target,
        doc,
        texts: children(doc.documentElement, X, "si").map((si) =>
          descendants(si, X, "t")
            .map((t) => t.textContent ?? "")
            .join(""),
        ),
      };
    }
  }

  /** A cell was written, so the workbook needs saving. */
  get changed() {
    return this.touchedAny;
  }

  hasSheet(name: string) {
    return this.sheets.has(name);
  }

  private sheet(name: string): SheetState {
    const sheet = this.sheets.get(name);
    if (!sheet) throw new Error(`the chart's workbook has no sheet "${name}"`);
    return sheet;
  }

  private cell(sheet: SheetState, r: number, c: number): Element | null {
    const ref = cellName(r, c);
    return (
      children(sheet.rows.get(r), X, "c").find(
        (cell) => cell.getAttribute("r") === ref,
      ) ?? null
    );
  }

  get(
    sheetName: string,
    r: number,
    c: number,
  ): { value: CellValue; formula: boolean } {
    const cell = this.cell(this.sheet(sheetName), r, c);
    if (!cell) return { value: null, formula: false };
    const formula = !!child(cell, X, "f");
    const type = cell.getAttribute("t") ?? "n";
    const v = child(cell, X, "v")?.textContent ?? null;
    if (type === "inlineStr")
      return {
        value: descendants(cell, X, "t")
          .map((t) => t.textContent ?? "")
          .join(""),
        formula,
      };
    if (v === null) return { value: null, formula };
    if (type === "s")
      return { value: this.sharedStrings?.texts[Number(v)] ?? "", formula };
    if (type === "n" || type === "") return { value: Number(v), formula };
    return { value: v, formula };
  }

  private ensureCell(
    sheet: SheetState,
    r: number,
    c: number,
    styleFrom?: [number, number],
  ) {
    let row = sheet.rows.get(r);
    const doc = sheet.doc;
    if (!row) {
      row = element(doc, X, "row", { r: String(r) });
      const data = descendants(doc, X, "sheetData")[0];
      if (!data) throw new Error("the chart's sheet has no data");
      const after = [...sheet.rows.keys()]
        .filter((n) => n > r)
        .sort((a, b) => a - b)[0];
      data.insertBefore(row, after ? sheet.rows.get(after)! : null);
      sheet.rows.set(r, row);
    }
    // Spans are optional hints; a stale one makes Excel repair the file.
    row.removeAttribute("spans");
    let cell = this.cell(sheet, r, c);
    if (!cell) {
      cell = element(doc, X, "c", { r: cellName(r, c) });
      const next = children(row, X, "c").find(
        (other) => (parseCell(other.getAttribute("r") ?? "")?.[1] ?? 0) > c,
      );
      row.insertBefore(cell, next ?? null);
      const style =
        styleFrom &&
        this.cell(sheet, styleFrom[0], styleFrom[1])?.getAttribute("s");
      if (style) cell.setAttribute("s", style);
    }
    sheet.touched = true;
    this.touchedAny = true;
    return cell;
  }

  /** Writes a value; the caller refuses formula cells before. */
  set(
    sheetName: string,
    r: number,
    c: number,
    value: CellValue,
    styleFrom?: [number, number],
  ) {
    const sheet = this.sheet(sheetName);
    const existing = this.cell(sheet, r, c);
    if (existing && child(existing, X, "f"))
      throw new Error(`${cellName(r, c)} holds a formula`);
    if (value === null && !existing) return;
    const cell = this.ensureCell(sheet, r, c, styleFrom);
    for (const item of children(cell)) cell.removeChild(item);
    cell.removeAttribute("t");
    if (value === null) return;
    const doc = sheet.doc;
    if (typeof value === "number") {
      cell.appendChild(element(doc, X, "v", {}, String(value)));
      return;
    }
    const text = (owner: Document) => {
      const t = element(owner, X, "t", {}, value);
      if (/^\s|\s$/.test(value))
        t.setAttributeNS(OOXML.xml, "xml:space", "preserve");
      return t;
    };
    if (this.sharedStrings) {
      const shared = this.sharedStrings;
      let index = shared.texts.indexOf(value);
      if (index < 0) {
        const root = shared.doc.documentElement;
        root.appendChild(element(shared.doc, X, "si", {}, text(shared.doc)));
        index = shared.texts.push(value) - 1;
        root.setAttribute("uniqueCount", String(shared.texts.length));
      }
      const root = shared.doc.documentElement;
      if (root.hasAttribute("count"))
        root.setAttribute(
          "count",
          String(Number(root.getAttribute("count")) + 1),
        );
      this.pkg.touch(shared.part);
      cell.setAttribute("t", "s");
      cell.appendChild(element(doc, X, "v", {}, String(index)));
    } else {
      cell.setAttribute("t", "inlineStr");
      cell.appendChild(element(doc, X, "is", {}, text(doc)));
    }
  }

  /**
   * The tables over the chart's data keep up with it, as Excel keeps them: one the data grew past
   * grows (same top-left corner), and a header cell the change renamed renames its column.
   */
  fitTables(
    sheetName: string,
    data: { r1: number; c1: number; r2: number; c2: number },
  ): string[] {
    const sheet = this.sheet(sheetName);
    const problems: string[] = [];
    for (const table of sheet.tables) {
      const root = table.doc.documentElement;
      const ref = parseRange(`x!${root.getAttribute("ref") ?? ""}`);
      if (!ref) continue;
      const overlaps = !(
        data.r2 < ref.r1 ||
        data.r1 > ref.r2 ||
        data.c2 < ref.c1 ||
        data.c1 > ref.c2
      );
      if (!overlaps) continue;
      if (Number(root.getAttribute("totalsRowCount") ?? 0) > 0) {
        problems.push("its data table has a totals row");
        continue;
      }
      if (data.r1 < ref.r1 || data.c1 < ref.c1) {
        problems.push("its data starts above or left of its table");
        continue;
      }
      const next = {
        ...ref,
        r2: Math.max(ref.r2, data.r2),
        c2: Math.max(ref.c2, data.c2),
      };
      const refText = `${cellName(next.r1, next.c1)}:${cellName(next.r2, next.c2)}`;
      root.setAttribute("ref", refText);
      child(root, X, "autoFilter")?.setAttribute("ref", refText);
      const columns = child(root, X, "tableColumns");
      if (!columns) {
        problems.push("its data table lists no columns");
        continue;
      }
      const list = children(columns, X, "tableColumn");
      const headerRows = Number(root.getAttribute("headerRowCount") ?? 1);
      let nextId =
        Math.max(
          0,
          ...list.map((column) => Number(column.getAttribute("id"))),
        ) + 1;
      const names: string[] = [];
      for (let c = next.c1; c <= next.c2; c++) {
        const i = c - next.c1;
        const column =
          list[i] ??
          columns.appendChild(
            element(table.doc, X, "tableColumn", { id: String(nextId++) }),
          );
        if (headerRows === 0) continue;
        const header = this.get(sheetName, next.r1, c).value;
        const empty = header === null || header === "";
        // An empty header keeps its column's name; only a new column gets one, as Excel gives it.
        if (empty && list[i]) {
          names.push(list[i].getAttribute("name") ?? "");
          continue;
        }
        let name = empty ? `Column${i + 1}` : String(header);
        if (empty) this.set(sheetName, next.r1, c, name);
        if (names.some((other) => other.toLowerCase() === name.toLowerCase())) {
          problems.push(
            `two columns of its data table would be named "${name}"`,
          );
          name = `${name}${i + 1}`;
        }
        names.push(name);
        column.setAttribute("name", name);
      }
      columns.setAttribute(
        "count",
        String(children(columns, X, "tableColumn").length),
      );
      this.pkg.touch(table.part);
    }
    return problems;
  }

  async save(): Promise<Uint8Array> {
    for (const sheet of this.sheets.values()) {
      if (!sheet.touched) continue;
      const cells = descendants(sheet.doc, X, "c")
        .map((cell) => parseCell(cell.getAttribute("r") ?? ""))
        .filter((rc): rc is [number, number] => !!rc);
      const dimension = descendants(sheet.doc, X, "dimension")[0];
      if (dimension && cells.length > 0) {
        const rows = cells.map(([r]) => r);
        const columns = cells.map(([, c]) => c);
        dimension.setAttribute(
          "ref",
          `${cellName(Math.min(...rows), Math.min(...columns))}:${cellName(Math.max(...rows), Math.max(...columns))}`,
        );
      }
      this.pkg.touch(sheet.part);
    }
    if (this.touchedAny && this.hasFormulas) {
      const doc = await this.pkg.xml(this.workbookPart);
      const calc =
        descendants(doc, X, "calcPr")[0] ??
        insertChild(doc.documentElement, element(doc, X, "calcPr"), [
          "oleSize",
          "customWorkbookViews",
          "pivotCaches",
          "smartTagPr",
          "smartTagTypes",
          "webPublishing",
          "fileRecoveryPr",
          "webPublishObjects",
          "extLst",
        ]);
      calc.setAttribute("fullCalcOnLoad", "1");
      this.pkg.touch(this.workbookPart);
    }
    return this.pkg.save();
  }
}
