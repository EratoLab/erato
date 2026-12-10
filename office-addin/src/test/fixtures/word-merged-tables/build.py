"""Writes tables.json: fictive Word tables with merged cells and their truth, read from the XML.

Run with `python3 build.py` from this folder. The truth is an independent reading of each
table's XML: per origin cell, its row, physical w:tc index, grid column, colSpan, rowSpan and
text. A nested table's text joins its cells by a tab and its rows by a newline, and rows or
cells inside w:sdt or w:customXml wrappers count. wordMergedTables.test.ts checks the Word read
against it.
"""

import json
import os
import xml.etree.ElementTree as ET

HERE = os.path.dirname(os.path.abspath(__file__))
WNS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
W = "{%s}" % WNS


def esc(s):
    return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")


def p(text):
    return (
        f'<w:p><w:r><w:t xml:space="preserve">{esc(text)}</w:t></w:r></w:p>'
        if text
        else "<w:p/>"
    )


def tc(text="", span=1, vmerge=None, width=2000, inner=None):
    props = f'<w:tcW w:w="{width * span if width else 0}" w:type="dxa"/>'
    if span > 1:
        props += f'<w:gridSpan w:val="{span}"/>'
    if vmerge == "restart":
        props += '<w:vMerge w:val="restart"/>'
    elif vmerge == "continue":
        props += "<w:vMerge/>"
    body = inner if inner is not None else p(text)
    return f"<w:tc><w:tcPr>{props}</w:tcPr>{body}</w:tc>"


def tr(*cells, before=0):
    trpr = f'<w:trPr><w:gridBefore w:val="{before}"/></w:trPr>' if before else ""
    return f"<w:tr>{trpr}{''.join(cells)}</w:tr>"


def tbl(grid, *rows):
    cols = "".join(f'<w:gridCol w:w="{w}"/>' for w in grid)
    return (
        '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/>'
        '<w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/>'
        f"</w:tblPr><w:tblGrid>{cols}</w:tblGrid>{''.join(rows)}</w:tbl>"
    )


G3 = [2000] * 3
FIXTURES = {
    "f0-plain": (
        "A plain 3x3 table (control).",
        tbl(
            G3,
            tr(tc("Region"), tc("Q1"), tc("Q2")),
            tr(tc("North"), tc("10"), tc("12")),
            tr(tc("South"), tc("7"), tc("9")),
        ),
    ),
    "f1-hmerge": (
        "A horizontal merge in a body row, with a cell after it.",
        tbl(
            G3,
            tr(tc("Region"), tc("Q1"), tc("Q2")),
            tr(tc("North"), tc("10"), tc("12")),
            tr(tc("Subtotal", span=2), tc("22")),
            tr(tc("South"), tc("7"), tc("9")),
        ),
    ),
    "f2-vmerge": (
        "A vertical merge: restart in row 1, continue in row 2.",
        tbl(
            G3,
            tr(tc("Region"), tc("Product"), tc("Units")),
            tr(tc("North", vmerge="restart"), tc("Pens"), tc("40")),
            tr(tc("", vmerge="continue"), tc("Ink"), tc("15")),
            tr(tc("South"), tc("Pens"), tc("30")),
        ),
    ),
    "f3-mergedheader": (
        "A two-level merged header: Region spans two rows, each year two columns.",
        tbl(
            [2000] * 5,
            tr(
                tc("Region", vmerge="restart"),
                tc("2026", span=2),
                tc("2025", span=2),
            ),
            tr(tc("", vmerge="continue"), tc("H1"), tc("H2"), tc("H1"), tc("H2")),
            tr(tc("North"), tc("10"), tc("11"), tc("8"), tc("9")),
            tr(tc("South"), tc("20"), tc("21"), tc("18"), tc("19")),
        ),
    ),
    "f4-nested": (
        "A nested table inside a cell.",
        tbl(
            [2000, 4000],
            tr(tc("Item"), tc("Detail", width=4000)),
            tr(
                tc("Plan"),
                tc(
                    width=4000,
                    inner=p("Phases")
                    + tbl(
                        [2000, 2000],
                        tr(tc("Phase"), tc("Weeks")),
                        tr(tc("Build"), tc("6")),
                        tr(tc("Test"), tc("2")),
                    )
                    + "<w:p/>",
                ),
            ),
            tr(tc("Budget"), tc("40", width=4000)),
        ),
    ),
    "f5-block": (
        "A 2x2 block: gridSpan and vMerge together.",
        tbl(
            G3,
            tr(tc("Summary", span=2, vmerge="restart"), tc("Note A")),
            tr(tc("", span=2, vmerge="continue"), tc("Note B")),
            tr(tc("x"), tc("y"), tc("z")),
        ),
    ),
    "f6-jagged": (
        "A jagged grid: visually 3 columns, but one row boundary is 20 twips off, so the grid "
        "has 4 and ordinary cells span 2 grid columns.",
        tbl(
            [2000, 20, 1980, 2000],
            tr(tc("A1", width=2000), tc("B1", span=2, width=1000), tc("C1")),
            tr(tc("A2", span=2, width=1010), tc("B2", width=1980), tc("C2")),
            tr(tc("A3", width=2000), tc("B3", span=2, width=1000), tc("C3")),
        ),
    ),
    "f7-gridbefore": (
        "gridBefore rows: a row that starts in grid column 1, and a vertical merge continued "
        "from such a row.",
        tbl(
            G3,
            tr(tc("Region"), tc("Q1"), tc("Q2")),
            tr(tc("10"), tc("12"), before=1),
            tr(tc("South"), tc("5", vmerge="restart"), tc("6")),
            tr(tc("", vmerge="continue"), tc("7"), before=1),
        ),
    ),
    "f8-sdtrow": (
        "A row wrapped in a content control (a repeating section).",
        tbl(
            [3000, 3000],
            tr(tc("Name", width=3000), tc("Role", width=3000)),
            '<w:sdt><w:sdtPr><w:alias w:val="Member"/></w:sdtPr><w:sdtContent>'
            + tr(tc("Ada", width=3000), tc("Lead", width=3000))
            + "</w:sdtContent></w:sdt>",
            tr(tc("Ben", width=3000), tc("Dev", width=3000)),
        ),
    ),
}


def rows_of(t):
    """Rows in document order, including rows inside sdt/customXml wrappers."""
    out = []
    for e in t:
        if e.tag == W + "tr":
            out.append(e)
        elif e.tag in (W + "sdt", W + "customXml"):
            content = e.find(W + "sdtContent") if e.tag == W + "sdt" else e
            out.extend(rows_of(content))
    return out


def text_of(el):
    """Paragraphs joined by a newline; a nested table as rows joined by a newline, cells by a tab."""
    parts = []
    for child in el:
        if child.tag == W + "p":
            parts.append("".join(t.text or "" for t in child.iter(W + "t")))
        elif child.tag == W + "tbl":
            parts.append(
                "\n".join(
                    "\t".join(text_of(c) for c in r.findall(W + "tc"))
                    for r in rows_of(child)
                )
            )
    return "\n".join(parts)


def truth(table):
    rows = rows_of(table)
    origins = []
    open_by_col = {}
    for ri, row in enumerate(rows):
        trpr = row.find(W + "trPr")
        gb = trpr.find(W + "gridBefore") if trpr is not None else None
        col = int(gb.get(W + "val")) if gb is not None else 0
        for pi, cell in enumerate(row.findall(W + "tc")):
            props = cell.find(W + "tcPr")
            gs = props.find(W + "gridSpan") if props is not None else None
            span = int(gs.get(W + "val")) if gs is not None else 1
            vm = props.find(W + "vMerge") if props is not None else None
            cont = vm is not None and vm.get(W + "val") != "restart"
            if cont and col in open_by_col:
                open_by_col[col]["rowSpan"] += 1
            else:
                o = {
                    "row": ri,
                    "physical": pi,
                    "gridCol": col,
                    "colSpan": span,
                    "rowSpan": 1,
                    "text": text_of(cell),
                }
                origins.append(o)
                if vm is not None:
                    open_by_col[col] = o
                else:
                    open_by_col.pop(col, None)
            col += span
    return {
        "rows": len(rows),
        "gridCols": len(table.find(W + "tblGrid")),
        "origins": origins,
    }


def main():
    out = {}
    for name, (about, table) in FIXTURES.items():
        root = ET.fromstring(f'<w:body xmlns:w="{WNS}">{table}</w:body>')
        out[name] = {"about": about, "table": table, "truth": truth(root.find(W + "tbl"))}
    with open(os.path.join(HERE, "tables.json"), "w") as f:
        json.dump(out, f, indent=1, ensure_ascii=False)
        f.write("\n")
    print("wrote", len(out), "tables")


if __name__ == "__main__":
    main()
