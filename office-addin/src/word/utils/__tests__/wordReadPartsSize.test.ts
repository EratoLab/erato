import { MAX_SOURCE_BYTES } from "@erato/frontend/word-review";
import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  fictiveReportPackageXml,
  noteHeavyPackageXml,
  onPlatform,
} from "../../../test/mocks/word/partsFixtures";
import {
  buildWordDocumentArgs,
  DOCUMENT_TEXT_BUDGET_BYTES,
} from "../buildWordDocumentArgs";
import { wordDocumentOutline } from "../wordDocumentOutline";
import { WordDocumentReadSession } from "../wordDocumentReadTool";
import { captureWordAuthoringSnapshot } from "../wordDocumentXml";
import { wordExcerptWithParts } from "../wordExcerptParts";
import {
  estimateWordTokens,
  WORD_STYLE_PROFILE_MAX_TOKENS,
  wordStyleProfile,
} from "../wordStyleProfile";

import type { ClientToolExecutionResult } from "@erato/frontend/library";

/**
 * What the parts cost on fictive 12- and 40-page reports, against the same document through
 * today's read: bytes and approximate tokens (bytes / 3.6) of the complete read, of every section
 * read, of the review excerpt and of the style profile. The table is printed for the PR.
 */

const context = { chatId: "chat-S", messageId: "message-S", toolCallId: "s" };
const utf8 = (value: unknown) =>
  new TextEncoder().encode(
    typeof value === "string" ? value : JSON.stringify(value),
  ).length;
const tokens = (bytes: number) => Math.ceil(bytes / 3.6);
const result = (response: ClientToolExecutionResult) => {
  if (!response.ok) throw new Error(response.error);
  return response.result as Record<string, unknown> & {
    nextCursor: string | null;
  };
};

interface Measure {
  document: string;
  completeToday?: number;
  completeParts?: number;
  completePages?: [number, number];
  sectionsToday: number;
  sectionsParts: number;
  excerptToday: number;
  excerptParts: number;
  paragraphsSentToday: string;
  paragraphsSentParts: string;
  profileTokens: number;
}
const rows: Measure[] = [];

async function completeRead(ooxml: string, readParts: boolean) {
  const snapshot = captureWordAuthoringSnapshot(ooxml, "doc", "Off", true);
  const session = new WordDocumentReadSession();
  session.activate(snapshot, context, undefined, { readParts });
  if (snapshot.completeReadIssue) return undefined;
  let bytes = 0;
  let pages = 0;
  let cursor: string | null = null;
  do {
    const page = result(
      await session.execute({ snapshot: snapshot.token, cursor }, context),
    );
    bytes += utf8(page);
    pages++;
    cursor = page.nextCursor;
  } while (cursor);
  return { bytes, pages };
}

async function sectionReads(ooxml: string, readParts: boolean) {
  const snapshot = captureWordAuthoringSnapshot(ooxml, "doc", "Off", true);
  const session = new WordDocumentReadSession();
  session.activate(snapshot, context, undefined, { readParts });
  const outline = wordDocumentOutline(snapshot);
  const top = Math.min(...outline.map((e) => e.level));
  let bytes = 0;
  for (const entry of outline.filter((e) => e.level === top)) {
    let cursor: string | null = null;
    do {
      const page = result(
        await session.execute(
          {
            snapshot: snapshot.token,
            documentIdentity: snapshot.identity,
            section: { ref: entry.ref, ...(cursor ? { cursor } : {}) },
          },
          context,
        ),
      );
      bytes += utf8(page);
      cursor = page.nextCursor;
    } while (cursor);
  }
  return bytes;
}

describe("what the parts cost on fictive reports", () => {
  beforeEach(() => onPlatform("PC"));
  afterEach(() => onPlatform());
  afterAll(() => {
    const kib = (bytes?: number) =>
      bytes === undefined ? "too large" : `${(bytes / 1024).toFixed(1)} KiB`;
    const line = (cells: string[]) => `| ${cells.join(" | ")} |`;
    console.log(
      [
        line([
          "document",
          "complete read today",
          "with parts",
          "sections today",
          "with parts",
          "excerpt today",
          "with parts",
          "profile",
        ]),
        line(Array(8).fill("---")),
        ...rows.map((r) =>
          line([
            r.document,
            r.completeToday === undefined
              ? "too large"
              : `${kib(r.completeToday)} (~${tokens(r.completeToday)} tok, ${r.completePages![0]} pages)`,
            r.completeParts === undefined
              ? "too large"
              : `${kib(r.completeParts)} (~${tokens(r.completeParts)} tok, ${r.completePages![1]} pages)`,
            `${kib(r.sectionsToday)} (~${tokens(r.sectionsToday)} tok)`,
            `${kib(r.sectionsParts)} (~${tokens(r.sectionsParts)} tok)`,
            `${kib(r.excerptToday)}, ${r.paragraphsSentToday} paragraphs`,
            `${kib(r.excerptParts)}, ${r.paragraphsSentParts} paragraphs`,
            `${r.profileTokens} tok`,
          ]),
        ),
      ].join("\n"),
    );
  });

  it.each([
    [12, "de"],
    [12, "en"],
    [40, "de"],
    [40, "en"],
  ] as const)(
    "%i pages, %s: the parts stay within every read's limits",
    async (pages, lang) => {
      const { ooxml, paragraphs } = fictiveReportPackageXml({ pages, lang });
      const today = await completeRead(ooxml, false);
      const parts = await completeRead(ooxml, true);
      const sectionsToday = await sectionReads(ooxml, false);
      const sectionsParts = await sectionReads(ooxml, true);
      const tracked = captureWordAuthoringSnapshot(
        ooxml,
        "doc",
        "TrackAll",
        true,
      );
      const excerptToday = buildWordDocumentArgs(paragraphs).args;
      const excerptParts = wordExcerptWithParts(paragraphs, tracked).args;
      const profile = wordStyleProfile(
        captureWordAuthoringSnapshot(ooxml, "doc", "Off", true),
      );
      rows.push({
        document: `${pages} pages ${lang}`,
        completeToday: today?.bytes,
        completeParts: parts?.bytes,
        ...(today && parts
          ? { completePages: [today.pages, parts.pages] }
          : {}),
        sectionsToday,
        sectionsParts,
        excerptToday: utf8(excerptToday.document_text),
        excerptParts: utf8(excerptParts.document_text),
        paragraphsSentToday: excerptToday.paragraphs_sent,
        paragraphsSentParts: excerptParts.paragraphs_sent,
        profileTokens: estimateWordTokens(profile),
      });
      expect(utf8(excerptParts.document_text)).toBeLessThanOrEqual(
        DOCUMENT_TEXT_BUDGET_BYTES,
      );
      expect(estimateWordTokens(profile)).toBeLessThanOrEqual(
        WORD_STYLE_PROFILE_MAX_TOKENS,
      );
      expect(excerptParts.document_text).toMatch(/\[parts\] \d+ of \d+ sent/);
      // The parts add less than a tenth to the section reads.
      expect(sectionsParts).toBeLessThan(sectionsToday * 1.1);
      // A document readable whole today stays readable whole with the parts, and the other way.
      expect(!!parts).toBe(!!today);
      if (today && parts) {
        expect(parts.bytes).toBeLessThan(today.bytes * 1.1);
        expect(parts.bytes).toBeLessThan(MAX_SOURCE_BYTES * 1.5);
      }
    },
  );

  it("keeps a document just under the complete read's limits readable whole with many footnotes", async () => {
    const ooxml = noteHeavyPackageXml(400);
    const today = await completeRead(ooxml, false);
    const parts = await completeRead(ooxml, true);
    expect(today).toBeDefined();
    // The same pages, without the parts; page 1 adds the profile and why the parts are missing.
    expect(parts?.pages).toBe(today?.pages);
    // Past the limits it is too large either way.
    const larger = noteHeavyPackageXml(450);
    expect(await completeRead(larger, false)).toBeUndefined();
    expect(await completeRead(larger, true)).toBeUndefined();
  }, 30_000);
});
