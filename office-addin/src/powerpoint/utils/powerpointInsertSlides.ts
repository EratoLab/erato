import { fetchGetFile, fetchWithAuthRecovery } from "@erato/frontend/library";

import { slideChecks } from "./powerpointLayoutFrame";
import { layoutAnalysis, readShapes } from "./powerpointLayouts";
import { TITLE_PLACEHOLDER_TYPES } from "./powerpointPackage";
import { invalid, positions } from "./powerpointReads";
import { runPowerPoint } from "./powerpointRun";
import { failed, readEach } from "./powerpointShapeRead";
import { uploadErrorText } from "./powerpointViewSlide";
import {
  elapsedSince,
  officeErrorDetail,
  oncePerCall,
} from "./powerpointWriteCall";

import type { Size } from "./powerpointLayoutFrame";
import type {
  LayoutAnalyses,
  LayoutAnalysis,
  LayoutSupport,
} from "./powerpointLayouts";
import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { ClientToolExecutionResult } from "@erato/frontend/library";

/** Spike probe for ERMAIN-1372; not a product tool. */
export const INSERT_FORMATTINGS = [
  "KeepSourceFormatting",
  "UseDestinationTheme",
] as const;
type Formatting = (typeof INSERT_FORMATTINGS)[number];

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
  const { afterSlideId, applyLayoutId } = input;
  if (
    afterSlideId !== undefined &&
    afterSlideId !== null &&
    (typeof afterSlideId !== "string" || afterSlideId.length === 0)
  )
    return invalid(
      "/afterSlideId",
      "afterSlideId must be a slide id from the overview, or null.",
    );
  if (
    applyLayoutId !== undefined &&
    applyLayoutId !== null &&
    (typeof applyLayoutId !== "string" || applyLayoutId.length === 0)
  )
    return invalid(
      "/applyLayoutId",
      "applyLayoutId must be a layout id from powerpoint_read_layouts, or null.",
    );
  return {
    fileId,
    formatting: formatting as Formatting,
    afterSlideId: afterSlideId ?? null,
    applyLayoutId: applyLayoutId ?? null,
  };
}

async function checkSlides(
  context: PowerPoint.RequestContext,
  slides: readonly PowerPoint.Slide[],
  layouts: LayoutSupport,
  applied: LayoutAnalysis | null,
  slideSize: Size | null,
) {
  const lists = await readShapes(
    context,
    slides.map((slide) => slide.shapes),
    layouts,
    true,
  );
  return slides.map((slide, i) => {
    const shapes = lists[i];
    if (!shapes)
      return {
        slideId: slide.id,
        unread: "PowerPoint refused to read this slide's shapes.",
      };
    const { collisions, offSlide } = slideChecks(
      shapes,
      applied?.zones ?? [],
      slideSize,
    );
    return {
      slideId: slide.id,
      titlePlaceholder: layouts.placeholderTypes
        ? shapes.some(
            (shape) => shape.type && TITLE_PLACEHOLDER_TYPES.has(shape.type),
          )
        : null,
      ...(applied?.frame ? { collisions } : {}),
      offSlide,
    };
  });
}

async function insertSlides(
  support: PowerPointReadSupport,
  layouts: LayoutSupport | undefined,
  cache: LayoutAnalyses,
  rawInput: unknown,
  signal?: AbortSignal,
): Promise<ClientToolExecutionResult> {
  const input = parseInput(rawInput);
  if ("ok" in input) return input;
  const { fileId, formatting, afterSlideId, applyLayoutId } = input;
  const started = Date.now();

  let analysis: LayoutAnalysis | null = null;
  if (applyLayoutId) {
    if (!layouts?.applyLayout)
      return invalid(
        "/applyLayoutId",
        "This PowerPoint version cannot apply layouts (PowerPointApi 1.8): pass null. Nothing was inserted.",
      );
    try {
      analysis = await layoutAnalysis(layouts, support, applyLayoutId, cache);
    } catch (error) {
      return {
        ok: false,
        error: `PowerPoint could not read the layout ${applyLayoutId}: ${officeErrorDetail(error)}. Nothing was inserted.`,
      };
    }
    if (!analysis)
      return invalid(
        "/applyLayoutId",
        `No layout has the id ${applyLayoutId}. Call powerpoint_read_layouts for the current ids. Nothing was inserted.`,
      );
  }

  let file: { name: string; bytes: Uint8Array };
  const downloadStarted = Date.now();
  try {
    file = await downloadFile(fileId, signal);
  } catch (error) {
    return {
      ok: false,
      error: `The file ${fileId} could not be downloaded (${uploadErrorText(error)}).`,
    };
  }
  const base64 = toBase64(file.bytes);
  const downloadMs = elapsedSince(downloadStarted);
  const fileFields = { id: fileId, name: file.name, bytes: file.bytes.length };

  let phase = "reading the slides before the insert";
  let insertMs: number | undefined;
  let applyMs: number | undefined;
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

      let layoutNotApplied: string | undefined;
      if (analysis) {
        phase = "finding the inserted slides";
        const inserted = presentation.slides.load("items/id");
        await context.sync();
        phase = "applyLayout";
        const applyStarted = Date.now();
        const layout = presentation.slideMasters
          .getItem(analysis.master.id)
          .layouts.getItem(analysis.id);
        for (const slide of inserted.items)
          if (!beforeIds.has(slide.id)) slide.applyLayout(layout);
        try {
          await context.sync();
        } catch (error) {
          layoutNotApplied = officeErrorDetail(error);
        }
        applyMs = elapsedSince(applyStarted);
      }

      phase = "reading the slides after the insert";
      const after = presentation.slides.load(
        "items/id,items/layout/name,items/slideMaster/name",
      );
      await context.sync();
      const order = positions(after);
      const added = after.items.filter((slide) => !beforeIds.has(slide.id));

      phase = "checking the inserted slides";
      const [pageSize] =
        !analysis?.slideSize && support.slideSize
          ? await readEach(context, [presentation], (p) => {
              const setup = p.pageSetup.load("slideWidth,slideHeight");
              return () => ({
                width: setup.slideWidth,
                height: setup.slideHeight,
              });
            })
          : [];
      const slideSize =
        analysis?.slideSize ??
        (pageSize && !failed(pageSize) ? pageSize : null);
      const checks = layouts?.shapes
        ? await checkSlides(
            context,
            added,
            layouts,
            layoutNotApplied ? null : analysis,
            slideSize,
          )
        : null;
      return {
        selectedSlideIdsBefore:
          selected === undefined || failed(selected) ? null : selected,
        slideCountBefore,
        slideCountAfter: after.items.length,
        inserted: added.map((slide) => ({
          id: slide.id,
          position: order.get(slide.id),
          layout: slide.layout.name,
          master: slide.slideMaster.name,
        })),
        ...(layoutNotApplied ? { layoutNotApplied } : {}),
        ...(checks ? { checks } : {}),
      };
    });
    return {
      ok: true,
      result: {
        file: fileFields,
        formatting,
        afterSlideId,
        applyLayoutId,
        ...outcome,
        elapsedMs: {
          download: downloadMs,
          insert: insertMs,
          ...(applyMs !== undefined ? { applyLayout: applyMs } : {}),
          total: elapsedSince(started),
        },
      },
    };
  } catch (error) {
    return {
      ok: false,
      error: `PowerPoint failed while ${phase} (file "${file.name}", ${file.bytes.length} bytes, formatting ${formatting}, afterSlideId ${afterSlideId ?? "null"}, applyLayoutId ${applyLayoutId ?? "null"}, ${elapsedSince(started)} ms in total): ${officeErrorDetail(error)}`,
    };
  }
}

/** The executor of `powerpoint_insert_slides`. */
export function insertSlidesTool(
  support: PowerPointReadSupport,
  layouts?: LayoutSupport,
  cache: LayoutAnalyses = new Map(),
) {
  return oncePerCall((rawInput, signal) =>
    insertSlides(support, layouts, cache, rawInput, signal),
  );
}
