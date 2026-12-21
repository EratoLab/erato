import type { TextSource } from "./readTextPreview";

const MAX_ROWS = 2000;
const MAX_COLUMNS = 50;

// Count separators outside quotes across complete records. Decimal commas
// in semicolon exports can be just as frequent as the field separator.
function detectDelimiter({ text, truncated }: TextSource) {
  let quoted = false;
  const commas: number[] = [];
  const semis: number[] = [];
  let commaCount = 0;
  let semiCount = 0;
  let decimalCount = 0;
  let allDecimal = true;
  let records = 0;
  for (let i = 0; i <= text.length && records < 20; i++) {
    const ch = text[i];
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === ";") semiCount++;
    if (ch === ",") {
      commaCount++;
      if (/\d/.test(text[i - 1]) && /\d/.test(text[i + 1])) decimalCount++;
    }
    if (ch === "\n" || ch === "\r" || (i === text.length && !truncated)) {
      if (commaCount) commas.push(commaCount);
      if (commaCount !== decimalCount) allDecimal = false;
      if (semiCount) semis.push(semiCount);
      if (ch === "\r" && text[i + 1] === "\n") i++;
      records++;
      commaCount = semiCount = decimalCount = 0;
    }
  }
  if (semis.length !== commas.length)
    return semis.length > commas.length ? ";" : ",";
  if (!semis.length) return ",";
  // Prefer a stable width when both candidates occur in every record.
  const stableSemis = new Set(semis).size === 1;
  const stableCommas = new Set(commas).size === 1;
  if (allDecimal && stableSemis) return ";";
  if (stableSemis !== stableCommas) return stableSemis ? ";" : ",";
  return ",";
}

export function parseCsvPreview(source: TextSource) {
  const { text, truncated } = source;
  const delimiter = detectDelimiter(source);
  const rows: string[][] = [];
  let columns = 0;
  let moreColumns = false;
  let i = 0;
  while (i < text.length && rows.length < MAX_ROWS) {
    const row: string[] = [];
    let width = 0;
    for (;;) {
      const start = i;
      const quoted = text[i] === '"';
      if (quoted) {
        i++;
        while (i < text.length) {
          if (text[i] !== '"') {
            i++;
            continue;
          }
          if (text[i + 1] !== '"') break;
          i += 2;
        }
        if (i === text.length && !truncated) return null;
        if (i < text.length) i++;
      } else {
        while (
          i < text.length &&
          text[i] !== delimiter &&
          text[i] !== "\r" &&
          text[i] !== "\n"
        ) {
          if (text[i] === '"') return null;
          i++;
        }
      }
      // A byte-limited prefix never proves the final record is complete.
      if (i === text.length && truncated) break;
      if (width++ < MAX_COLUMNS) {
        row.push(
          quoted
            ? text.slice(start + 1, i - 1).replaceAll('""', '"')
            : text.slice(start, i),
        );
      }
      if (text[i] === delimiter) {
        i++;
        continue;
      }
      if (text[i] === "\r") {
        i++;
        if (text[i] === "\n") i++;
      } else if (text[i] === "\n") i++;
      else if (i < text.length) return null;
      rows.push(row);
      columns = Math.max(columns, row.length);
      if (width > MAX_COLUMNS) moreColumns = true;
      break;
    }
  }
  return { rows, columns, moreColumns, moreRows: i < text.length };
}
