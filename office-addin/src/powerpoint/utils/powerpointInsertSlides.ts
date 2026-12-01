import { fetchGetFile, fetchWithAuthRecovery } from "@erato/frontend/library";

import { invalid, positions } from "./powerpointReads";
import { runPowerPoint } from "./powerpointRun";
import { failed, readEach } from "./powerpointShapeRead";
import { uploadErrorText } from "./powerpointViewSlide";

import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type {
  ClientToolCallContext,
  ClientToolExecutionResult,
} from "@erato/frontend/library";

/** Spike probe for ERMAIN-1372; not a product tool. */
export const INSERT_FORMATTINGS = [
  "KeepSourceFormatting",
  "UseDestinationTheme",
] as const;
type Formatting = (typeof INSERT_FORMATTINGS)[number];

const REMEMBERED_CALLS = 20;
const MAX_DEBUG_CHARACTERS = 1500;

export function hostCanInsertSlides(): boolean {
  try {
    return (
      globalThis.Office?.context?.requirements?.isSetSupported(
        "PowerPointApi",
        "1.2",
      ) === true
    );
  } catch {
    return false;
  }
}

async function downloadFile(fileId: string, signal?: AbortSignal) {
  const file = await fetchGetFile({ pathParams: { fileId } }, signal);
  // preview_url is the backend's same-origin proxy, which the pane's cookie session can read.
  const href = file.preview_url ?? file.download_url;
  if (!href) throw new Error("the file has no download link");
  const url = new URL(href, window.location.href);
  const sameOrigin = url.origin === window.location.origin;
  const download = () =>
    fetch(url.href, {
      signal,
      credentials: sameOrigin ? "same-origin" : "omit",
    });
  const response = sameOrigin
    ? await fetchWithAuthRecovery(download, "powerpoint-insert-slides")
    : await download();
  if (!response.ok) throw { status: response.status };
  return {
    name: file.filename,
    bytes: new Uint8Array(await response.arrayBuffer()),
  };
}

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 8192)
    binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(binary);
}

/** Office errors verbatim: code, message and debugInfo, which carries the failing statement. */
export function officeErrorDetail(error: unknown): string {
  if (!error || typeof error !== "object") return String(error);
  const { code, message, debugInfo } = error as Record<string, unknown>;
  const parts = [
    `code: ${String(code ?? "none")}`,
    `message: ${String(message ?? "none")}`,
  ];
  if (debugInfo !== undefined) {
    let debug: string;
    try {
      debug = JSON.stringify(debugInfo);
    } catch {
      debug = String(debugInfo);
    }
    parts.push(`debugInfo: ${debug.slice(0, MAX_DEBUG_CHARACTERS)}`);
  }
  return parts.join("; ");
}

export const elapsedSince = (start: number) => Math.round(Date.now() - start);

function parseInput(rawInput: unknown) {
  const input =
    rawInput && typeof rawInput === "object"
      ? (rawInput as Record<string, unknown>)
      : {};
  const fileId =
    typeof input.fileId === "string"
      ? input.fileId.trim().replace(/^erato-file:\/\//, "")
      : "";
  if (!fileId)
    return invalid(
      "/fileId",
      "fileId must be the Erato file id of a PPTX attached in this chat.",
    );
  const formatting = input.formatting;
  if (!INSERT_FORMATTINGS.includes(formatting as Formatting))
    return invalid(
      "/formatting",
      `formatting must be one of ${INSERT_FORMATTINGS.join(", ")}.`,
    );
  const afterSlideId = input.afterSlideId;
  if (
    afterSlideId !== undefined &&
    afterSlideId !== null &&
    (typeof afterSlideId !== "string" || afterSlideId.length === 0)
  )
    return invalid(
      "/afterSlideId",
      "afterSlideId must be a slide id from the overview, or null.",
    );
  return {
    fileId,
    formatting: formatting as Formatting,
    afterSlideId: afterSlideId ?? null,
  };
}

async function insertSlides(
  support: PowerPointReadSupport,
  rawInput: unknown,
  signal?: AbortSignal,
): Promise<ClientToolExecutionResult> {
  const input = parseInput(rawInput);
  if ("ok" in input) return input;
  const { fileId, formatting, afterSlideId } = input;
  const started = Date.now();

  let file: { name: string; bytes: Uint8Array };
  try {
    file = await downloadFile(fileId, signal);
  } catch (error) {
    return {
      ok: false,
      error: `The file ${fileId} could not be downloaded (${uploadErrorText(error)}).`,
    };
  }
  const base64 = toBase64(file.bytes);
  const downloadMs = elapsedSince(started);
  const fileFields = { id: fileId, name: file.name, bytes: file.bytes.length };

  let phase = "reading the slides before the insert";
  let insertMs: number | undefined;
  try {
    const outcome = await runPowerPoint(async (context) => {
      const { presentation } = context;
      const before = presentation.slides.load("items/id");
      await context.sync();
      // `presentation.slides` is one proxy: reloading it below replaces these items.
      const beforeIds = new Set(before.items.map((slide) => slide.id));
      const slideCountBefore = before.items.length;
      const [selected] = support.selection
        ? await readEach(context, [presentation], (p) => {
            const slides = p.getSelectedSlides().load("items/id");
            return () => slides.items.map((slide) => slide.id);
          })
        : [];

      phase = "insertSlidesFromBase64";
      const insertStarted = Date.now();
      presentation.insertSlidesFromBase64(base64, {
        formatting,
        ...(afterSlideId ? { targetSlideId: afterSlideId } : {}),
      });
      await context.sync();
      insertMs = elapsedSince(insertStarted);

      phase = "reading the slides after the insert";
      const after = presentation.slides.load(
        "items/id,items/layout/name,items/slideMaster/name",
      );
      await context.sync();
      const order = positions(after);
      return {
        selectedSlideIdsBefore:
          selected === undefined || failed(selected) ? null : selected,
        slideCountBefore,
        slideCountAfter: after.items.length,
        inserted: after.items
          .filter((slide) => !beforeIds.has(slide.id))
          .map((slide) => ({
            id: slide.id,
            position: order.get(slide.id),
            layout: slide.layout.name,
            master: slide.slideMaster.name,
          })),
      };
    });
    return {
      ok: true,
      result: {
        file: fileFields,
        formatting,
        afterSlideId,
        ...outcome,
        elapsedMs: {
          download: downloadMs,
          insert: insertMs,
          total: elapsedSince(started),
        },
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: `PowerPoint failed while ${phase} (file "${file.name}", ${file.bytes.length} bytes, formatting ${formatting}, afterSlideId ${afterSlideId ?? "null"}, ${elapsedSince(started)} ms in total): ${officeErrorDetail(error)}`,
    };
  }
}

/** A replayed call gets its first answer, so a write runs once per call id. */
export function oncePerCall(
  write: (
    rawInput: unknown,
    signal?: AbortSignal,
  ) => Promise<ClientToolExecutionResult>,
) {
  const calls = new Map<string, Promise<ClientToolExecutionResult>>();
  return (
    rawInput: unknown,
    context?: ClientToolCallContext,
  ): Promise<ClientToolExecutionResult> => {
    if (!context) return write(rawInput);
    const key = `${context.messageId}:${context.toolCallId}`;
    const earlier = calls.get(key);
    if (earlier) return earlier;
    const call = write(rawInput, context.signal);
    calls.set(key, call);
    while (calls.size > REMEMBERED_CALLS)
      calls.delete(calls.keys().next().value!);
    return call;
  };
}

/** The executor of `powerpoint_insert_slides`. */
export function insertSlidesTool(support: PowerPointReadSupport) {
  return oncePerCall((rawInput, signal) =>
    insertSlides(support, rawInput, signal),
  );
}
