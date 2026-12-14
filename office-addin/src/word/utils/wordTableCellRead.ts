import {
  MAX_WORD_SCOPES,
  expandWordTableCellSubmission,
  WordTableCellSubmissionError,
  wordTableCellGrid,
} from "@erato/frontend/word-review";

import { cutToUtf8Bytes } from "./buildWordDocumentArgs";
import { WORD_AUTHORING_CONTRACT } from "./wordAuthoringContract";
import { wordBlockIndex } from "./wordDocumentOutline";
import { wordReadRefusedByIssue } from "./wordReadAccess";

import type { WordReadAccess } from "./wordReadAccess";
import type { WordReadOutcome } from "./wordReadFreshness";
import type { ClientToolExecutionResult } from "@erato/frontend/library";
import type {
  WordAuthoringSnapshot,
  WordTableCellScope,
} from "@erato/frontend/word-review";

export const WORD_TABLE_CELL_READ_KEYS: readonly string[] = [
  "snapshot",
  "documentIdentity",
  "table_cell",
];

const PAGE_SIZE = 5;
const CELL_BYTES = 4096;
const SNIPPET_BYTES = 256;

const encoder = new TextEncoder();
const normalize = (text: string) =>
  text.normalize("NFKC").toLowerCase().replace(/\s+/gu, " ").trim();
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const integer = (v: unknown) =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const snippet = (text: string) => {
  let bounded = cutToUtf8Bytes(text, SNIPPET_BYTES);
  while (encoder.encode(JSON.stringify(bounded)).length > SNIPPET_BYTES)
    bounded = cutToUtf8Bytes(
      bounded,
      Math.floor(encoder.encode(bounded).length / 2),
    );
  return { text: bounded, truncated: bounded !== text };
};

/** Snapshot-only discovery and authorization: no Office, network or live-document access. A
 * read-only read returns the cell without a scope and may read a capture under Track Changes. */
export function readWordTableCell(
  snapshot: WordAuthoringSnapshot,
  input: Record<string, unknown>,
  access: WordReadAccess = "write",
): WordReadOutcome {
  const fail = (code: string, message: string): WordReadOutcome => ({
    result: {
      ok: false,
      error: message,
      validationErrors: [{ path: "/table_cell", code, message }],
    },
  });
  const readOnly = access === "read-only";
  if (
    snapshot.revoked ||
    snapshot.used ||
    wordReadRefusedByIssue(snapshot, access)
  )
    return fail(
      "snapshot-unavailable",
      "Use the current request's active, available snapshot.",
    );
  if (
    input.snapshot !== snapshot.token ||
    input.documentIdentity !== snapshot.identity
  )
    return fail(
      "snapshot-mismatch",
      "Targeted reads require the exact snapshot and documentIdentity from this request; they do not refresh old references.",
    );
  const query = input.table_cell;
  const textKeys = ["nearbyText", "header", "rowLabel", "text", "sourceRef"];
  const indexKeys = ["rowIndex", "cellIndex", "offset"];
  if (
    Object.keys(input).some((k) => !WORD_TABLE_CELL_READ_KEYS.includes(k)) ||
    !object(query) ||
    !Object.keys(query).length ||
    Object.keys(query).some((k) => ![...textKeys, ...indexKeys].includes(k)) ||
    textKeys.some(
      (k) =>
        query[k] !== undefined &&
        (typeof query[k] !== "string" ||
          query[k].length > 256 ||
          (k !== "text" && !normalize(query[k]))),
    ) ||
    indexKeys.some((k) => query[k] !== undefined && !integer(query[k])) ||
    !textKeys.some((k) => query[k] !== undefined) ||
    ((query.rowIndex !== undefined || query.cellIndex !== undefined) &&
      !query.sourceRef)
  )
    return fail(
      "cell-read-arguments",
      "Supply one or more bounded text filters; sourceRef is required with original rowIndex/cellIndex. offset pages candidates, never document blocks.",
    );

  const matches: {
    sourceRef: string;
    rowIndex: number;
    cellIndex: number;
    text: string;
    header: string;
    rowLabel: string;
    before: string;
    after: string;
  }[] = [];
  const contains = (value: string, key: string) =>
    query[key] === undefined ||
    normalize(value).includes(normalize(query[key] as string));
  for (const [position, block] of snapshot.blocks.entries()) {
    const content = block.content;
    if (
      !content ||
      (query.sourceRef !== undefined && query.sourceRef !== block.ref)
    )
      continue;
    const before = snapshot.blocks[position - 1]?.text ?? "";
    const after = snapshot.blocks[position + 1]?.text ?? "";
    if (!contains(before + "\n" + after, "nearbyText")) continue;
    // By grid column, not by physical index: a merged cell is named by the header cells over the
    // columns it covers, and a row's label is the cell covering column 0, even from a row above.
    const { start, cover } = wordTableCellGrid(content);
    for (const [r, row] of content.rows.entries()) {
      if (query.rowIndex !== undefined && row.sourceIndex !== query.rowIndex)
        continue;
      const rowLabel = cover[r][0]?.text ?? "";
      if (!contains(rowLabel, "rowLabel")) continue;
      for (const cell of row.cells) {
        if (
          query.cellIndex !== undefined &&
          cell.sourceIndex !== query.cellIndex
        )
          continue;
        const column = start.get(cell) ?? 0;
        const header = [
          ...new Set(cover[0]?.slice(column, column + (cell.colSpan ?? 1))),
        ]
          .flatMap((c) => (c ? [c.text] : []))
          .join(" / ");
        if (!contains(header, "header") || !contains(cell.text, "text"))
          continue;
        matches.push({
          sourceRef: block.ref,
          rowIndex: row.sourceIndex,
          cellIndex: cell.sourceIndex,
          text: cell.text,
          header,
          rowLabel,
          before,
          after,
        });
      }
    }
  }
  const offset = (query.offset as number | undefined) ?? 0;
  if (offset > 0 && offset >= matches.length)
    return fail(
      "cell-read-offset",
      "offset must identify a page of the current query's matches.",
    );
  const result = {
    snapshot: snapshot.token,
    documentIdentity: snapshot.identity,
    scope: "table-cell",
    totalMatches: matches.length,
    candidates: matches
      .slice(offset, offset + PAGE_SIZE)
      .map(({ text, header, rowLabel, before, after, ...refs }) => ({
        ...refs,
        text: snippet(text),
        header: snippet(header),
        rowLabel: snippet(rowLabel),
        before: snippet(before),
        after: snippet(after),
      })),
    nextOffset: offset + PAGE_SIZE < matches.length ? offset + PAGE_SIZE : null,
    limits: {
      candidates: PAGE_SIZE,
      snippetBytes: SNIPPET_BYTES,
      cellBytes: CELL_BYTES,
    },
  };
  // A search that found no single cell looked through every table of the capture.
  if (matches.length !== 1)
    return {
      scope: { kind: "document" },
      result: {
        ok: true,
        result: {
          ...result,
          status: matches.length ? "ambiguous" : "not-found",
        },
      },
    };
  const match = matches[0];
  const at = wordBlockIndex(snapshot).get(match.sourceRef);
  const read = (response: ClientToolExecutionResult): WordReadOutcome => ({
    scope: { kind: "blocks", blocks: new Set(at === undefined ? [] : [at]) },
    result: response,
  });
  const fallback = readOnly
    ? "section"
    : snapshot.completeReadIssue
      ? "target"
      : "complete-read";
  if (encoder.encode(match.text).length > CELL_BYTES)
    return read({
      ok: true,
      result: {
        ...result,
        status: "unsupported",
        reason: "cell-context-limit",
        fallback,
      },
    });
  if (readOnly)
    return read({
      ok: true,
      result: {
        ...result,
        status: "ready",
        cell: {
          sourceRef: match.sourceRef,
          rowIndex: match.rowIndex,
          cellIndex: match.cellIndex,
          text: match.text,
        },
      },
    });
  const scope: WordTableCellScope = {
    kind: "table-cell",
    snapshot: snapshot.token,
    identity: snapshot.identity,
    fingerprint: snapshot.fingerprint,
    sourceRef: match.sourceRef,
    rowIndex: match.rowIndex,
    cellIndex: match.cellIndex,
    expectedText: match.text,
  };
  // Validate eligibility through the same concise operation as submission. The
  // provisional capability is isolated until all exact target context can be returned.
  const readToken = globalThis.crypto.randomUUID();
  try {
    expandWordTableCellSubmission(
      {
        snapshot: snapshot.token,
        readToken,
        table_cell: {
          sourceRef: scope.sourceRef,
          rowIndex: scope.rowIndex,
          cellIndex: scope.cellIndex,
          expectedText: scope.expectedText,
          text: scope.expectedText,
        },
      },
      { ...snapshot, readScopes: new Map([[readToken, scope]]) },
    );
  } catch (error) {
    if (!(error instanceof WordTableCellSubmissionError)) throw error;
    return read({
      ok: true,
      result: {
        ...result,
        status: "unsupported",
        reason: error.code,
        fallback,
      },
    });
  }
  snapshot.readScopes ??= new Map();
  if (snapshot.readScopes.size >= MAX_WORD_SCOPES)
    return fail(
      "cell-read-limit",
      "This request has reached its scoped-read capability limit; use a complete read or a fresh request.",
    );
  snapshot.readScopes.set(readToken, scope);
  return read({
    ok: true,
    result: {
      ...result,
      status: "ready",
      readToken,
      target: {
        sourceRef: scope.sourceRef,
        rowIndex: scope.rowIndex,
        cellIndex: scope.cellIndex,
        expectedText: scope.expectedText,
      },
      contract: { tableCell: WORD_AUTHORING_CONTRACT.tableCell },
    },
  });
}
