import { describe, expect, it } from "vitest";

import { readClipboardSelection } from "./clipboardSelection";

// Reduced from Word 16.115.2 and Chrome 158 on macOS. Chrome added a PNG
// preview even for T01/T06. T08 exposed only the PNG file.
const preview = new File(["preview"], "image.png", { type: "image/png" });

function paste(html: string, plain = "", rtf = "", files = [preview]) {
  const strings: Record<string, string> = {
    "text/html": html,
    "text/plain": plain,
    "text/rtf": rtf,
  };
  return readClipboardSelection({
    types: Object.keys(strings),
    files,
    getData: (type: string) => strings[type],
    items: files.map((file) => ({ kind: "file", getAsFile: () => file })),
  } as unknown as DataTransfer)!;
}

describe("Office clipboard selections", () => {
  it("preserves text formatting, paragraphs, nested list markers and link destinations", () => {
    const selection =
      paste(`<p class=MsoNormal>Grüße · 日本語 🧪 <b>Fett</b> <i>Kursiv</i><br>Zeile</p>
<p><a href="https://example.com/clipboard-fixture">Referenz öffnen</a></p>
<p style="mso-list:l1 level1 lfo1"><span style="mso-list:Ignore">2. </span>Ergebnis</p>
<p style="mso-list:l0 level2 lfo2"><span style="mso-list:Ignore">◦ </span>Dateinamen prüfen</p><span>Ende</span>`);
    expect(selection.resources).toEqual([]);
    expect(selection.markdown(new Map())).toBe(
      "Grüße · 日本語 🧪 **Fett** *Kursiv*\nZeile\n\n[Referenz öffnen](https://example.com/clipboard-fixture)\n\n2. Ergebnis\n    - Dateinamen prüfen\n\nEnde",
    );
  });

  it("keeps the selected Excel cells when fragment markers are inside the table", () => {
    const selection = paste(
      "<table><!--StartFragment--><col span=2><tr><td>Karton</td><td>24</td></tr><tr><td>Etikett</td><td>12</td></tr><!--EndFragment--></table>",
    );
    expect(selection.markdown(new Map())).toBe(
      "| Karton  | 24  |\n| ------- | --- |\n| Etikett | 12  |",
    );
    expect(selection.resources).toEqual([]);
    expect(paste("<span>Karton</span>").markdown(new Map())).toBe("Karton");
  });

  it("pads wide characters and escaped pipes by their Markdown display width", () => {
    const selection = paste(
      "<table><tr><td>品名</td><td>Qty</td></tr><tr><td>A|B</td><td>9</td></tr></table>",
    );
    expect(selection.markdown(new Map())).toBe(
      "| 品名 | Qty |\n| ---- | --- |\n| A\\|B | 9   |",
    );
  });

  it("escapes backslashes before table pipes and preserves link label escapes", () => {
    const selection = paste(
      '<table><tr><td>A\\|B</td><td><a href="https://example.com">[ref]</a></td></tr></table>',
    );
    expect(selection.markdown(new Map()).split("\n")[0]).toBe(
      "| A\\\\\\|B | [\\[ref\\]](https://example.com) |",
    );
  });

  it("preserves T07's merged heading, multiline and empty cells", () => {
    const selection = paste(
      "<table><tr><td colspan=3>MERGED-707</td></tr><tr><td>Z-02</td><td>Erste Zeile<br>Zweite Zeile</td><td></td></tr></table>",
    );
    expect(selection.markdown(new Map())).toBe(
      "| MERGED-707 |                             |     |\n| ---------- | --------------------------- | --- |\n| Z-02       | Erste Zeile<br>Zweite Zeile |     |",
    );
  });

  it("uses the embedded picture once across HTML, RTF and the full-selection PNG", () => {
    const selection = paste(
      '<p>MIXED-1201</p><table><tr><td>Artikel</td></tr></table><img src="data:image/png;base64,/9j/2Q==" alt="Bars"><p>MIXED-1202</p>',
      "",
      String.raw`{\rtf1{\*\shppict{\pict\pngblip\bliptag1{\*\blipuid 1234}89504e47}}{\nonshppict{\pict\wmetafile8 0100}}}`,
    );
    expect(selection.resources).toHaveLength(1);
    const file = selection.resources[0].file!;
    expect(file).toMatchObject({ type: "image/png", size: 4 });
    expect(
      selection.markdown(
        new Map([[file, { id: "123", filename: "image1.png" }]]),
      ),
    ).toBe(
      "MIXED-1201\n\n| Artikel |\n| ------- |\n\n![Bars](erato-file://123)\n\nMIXED-1202",
    );
  });

  it("keeps plain text alongside previews and reads the shape or equation text", () => {
    expect(paste("", "Fallback").markdown(new Map())).toBe("Fallback");
    expect(paste("", "Fallback").resources).toEqual([]);
    expect(paste("").resources[0].file).toBe(preview);
    expect(
      paste(
        '<!--[if gte vml 1]><v:textbox><p>SHAPE-511</p></v:textbox><![endif]--><img src="file:shape.jpg">',
      ).markdown(new Map()),
    ).toContain("SHAPE-511");
    expect(
      paste('<img src="data:image/png;base64,/9j/2Q==">', "Q=11/7+√5").markdown(
        new Map(),
      ),
    ).toContain("Q=11/7+√5");
  });

  it("chooses one image when a standalone picture has multiple formats", () => {
    const jpeg = new File([], "image.jpg", { type: "image/jpeg" });
    const pdf = new File([], "image.pdf", { type: "application/pdf" });
    expect(
      paste("", "", "", [jpeg, pdf, preview]).resources.map((r) => r.file),
    ).toEqual([preview]);
    const document = new File([], "report.pdf", { type: "application/pdf" });
    expect(
      paste("", "", "", [document, preview]).resources.map((r) => r.file),
    ).toEqual([document, preview]);
  });

  it("retains unresolved labels and links successful non-image resources in place", () => {
    const pdf = new File(["pdf"], "report.pdf", { type: "application/pdf" });
    const selection = paste(
      '<p>Before <img src="file:///lost.png" alt="Diagram"> <object data="cid:report.pdf">Report</object> After</p>',
      "",
      "",
      [preview, pdf],
    );
    expect(selection.resources.map((r) => r.file)).toEqual([undefined, pdf]);
    expect(
      selection.markdown(
        new Map([[pdf, { id: "42", filename: "report.pdf" }]]),
      ),
    ).toBe("Before Diagram [Report](erato-file://42) After");
  });
});
