// Serialize the parsed cells, since most rows of a virtualized table are
// absent from the DOM. Only the data belongs on the clipboard.
/* eslint-disable lingui/no-unlocalized-strings -- HTML tags and entities for clipboard serialization */
export function tableClipboardData(rows: string[][], columns: number) {
  const htmlRows: string[] = [];
  const textRows: string[] = [];
  for (const row of rows) {
    const cells = Array.from({ length: columns }, (_, i) => row[i] ?? "");
    const html = cells.map((value) =>
      value
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replace(/\r\n?|\n/g, "<br>"),
    );
    htmlRows.push(`<tr><td>${html.join("</td><td>")}</td></tr>`);
    textRows.push(
      cells
        .map((value) =>
          /["\t\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value,
        )
        .join("\t"),
    );
  }
  return {
    html: `<table border="1" cellpadding="4" cellspacing="0" style="border-collapse:collapse;white-space:pre-wrap"><tbody>${htmlRows.join("")}</tbody></table>`,
    text: textRows.join("\r\n"),
  };
}

/* eslint-enable lingui/no-unlocalized-strings */
export async function copyCsvTable(
  rows: string[][],
  columns: number,
): Promise<boolean> {
  const { html, text } = tableClipboardData(rows, columns);
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/html": new Blob([html], { type: "text/html" }),
        "text/plain": new Blob([text], { type: "text/plain" }),
      }),
    ]);
    return true;
  } catch {
    // Embedded Office hosts can block the async API. Supply both formats
    // through the synchronous copy event without changing the selection.
    let handled = false;
    function onCopy(event: ClipboardEvent) {
      event.preventDefault();
      if (!event.clipboardData) return;
      event.clipboardData.setData("text/html", html);
      event.clipboardData.setData("text/plain", text);
      handled = true;
    }
    document.addEventListener("copy", onCopy);
    try {
      return document.execCommand("copy") && handled;
    } catch {
      return false;
    } finally {
      document.removeEventListener("copy", onCopy);
    }
  }
}
