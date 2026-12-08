/**
 * How powerpoint_read_deck writes text from the presentation, and how the write path takes it
 * back. Deck text never starts a line and never forms an anchor: braces are always escaped, `|`
 * in table cells, and a literal `<br>`, which the read writes for a line break inside a paragraph.
 * Inside the read's own quotes, `"` is escaped too. A backslash is doubled where it stands before
 * one of those, before `"`, before another backslash or at the end of a piece, so
 * `unescapeDeckText(escapeDeckText(s)) === s` for any text without control characters. Square
 * brackets are left alone: units such as "[€ m]" are common.
 */
export const DECK_BREAK = "<br>";

/** Characters that would end a line for a reader: C0 controls but tab, NEL, U+2028 and U+2029. */
const LINE_ENDING = /[\u0000-\u0008\u000a-\u001f\u0085\u2028\u2029]/;

const hex4 = (char: string) =>
  `\\u${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;

function escapePiece(text: string, cell: boolean, quoted = false): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      const next = text[i + 1];
      const before =
        next === undefined ||
        next === "\\" ||
        next === "{" ||
        next === "}" ||
        next === "|" ||
        next === '"' ||
        text.startsWith(DECK_BREAK, i + 1);
      out += before ? "\\\\" : "\\";
    } else if (char === "{" || char === "}") out += `\\${char}`;
    else if (char === "|" && cell) out += "\\|";
    else if (char === '"' && quoted) out += '\\"';
    else if (char === "<" && text.startsWith(DECK_BREAK, i)) {
      out += `\\${DECK_BREAK}`;
      i += DECK_BREAK.length - 1;
    } else if (LINE_ENDING.test(char)) out += hex4(char);
    else out += char;
  }
  return out;
}

/** One piece of deck text on one line; line breaks inside it must be split off by the caller. */
export function escapeDeckText(text: string): string {
  return escapePiece(text, false);
}

/** The same in a Markdown table cell, where `|` would end the cell. */
export function escapeCell(text: string): string {
  return escapePiece(text, true);
}

const LINE_BREAKS = /\r\n|\r|\n|\v|\u2028|\u2029/;

/** Text that may hold line breaks, on one line: each break becomes `<br>`. */
export function inlineDeckText(text: string, cell = false): string {
  return text
    .split(LINE_BREAKS)
    .map((piece) => escapePiece(piece, cell))
    .join(DECK_BREAK);
}

/** The same between the read's own double quotes, where `"` would end the quote. */
export function quotedDeckText(text: string): string {
  return text
    .split(LINE_BREAKS)
    .map((piece) => escapePiece(piece, false, true))
    .join(DECK_BREAK);
}

/**
 * Reverses the escaping. An unescaped `<br>` becomes `breakAs`; `breaks` counts them, so the
 * write path can refuse a line break in new text.
 */
export function decodeDeckText(
  text: string,
  breakAs = DECK_BREAK,
): { text: string; breaks: number } {
  let out = "";
  let breaks = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "\\") {
      const next = text[i + 1];
      if (
        next === "\\" ||
        next === "{" ||
        next === "}" ||
        next === "|" ||
        next === '"'
      ) {
        out += next;
        i += 1;
        continue;
      }
      if (text.startsWith(DECK_BREAK, i + 1)) {
        out += DECK_BREAK;
        i += DECK_BREAK.length;
        continue;
      }
      out += char;
      continue;
    }
    if (char === "<" && text.startsWith(DECK_BREAK, i)) {
      out += breakAs;
      breaks += 1;
      i += DECK_BREAK.length - 1;
      continue;
    }
    out += char;
  }
  return { text: out, breaks };
}

export const unescapeDeckText = (text: string): string =>
  decodeDeckText(text).text;

/** Text copied from the deck read as the shape holds it: escapes undone, `<br>` a line break. */
export const fromDeckRead = (text: string): string =>
  decodeDeckText(text, "\n").text;
