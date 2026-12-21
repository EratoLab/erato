import {
  POWERPOINT_WRITE_SUPPORT_ARG,
  powerpointCapabilities,
  powerpointWriteSupportText,
} from "./powerpointCapabilities";
import { POWERPOINT_FILE_CONTENT, hasFileRoute } from "./powerpointFileContent";
import { powerpointHostLimits } from "./powerpointReads";
import { powerpointErrorText, runPowerPoint } from "./powerpointRun";
import { capText } from "./powerpointShapeRead";
import { advertisedFacetArgs } from "../../core/clientActions/actionFacetArgs";

import type { PowerPointReadSupport } from "./powerpointReadSupport";
import type { ActionFacetRequest } from "@erato/frontend/library";

export const POWERPOINT_PRESENTATION_FACET_ID = "powerpoint_presentation";

/**
 * What this pane can do that an older one could not, as tokens separated by spaces: the
 * configuration package's facet template shows a section only to panes that say they have it
 * (`{{#language}}…{{/language}}`). Sent where the package's allowed_args lists `pane_features`.
 * `language`: powerpoint_submit_changes takes the conversation's language.
 */
export const POWERPOINT_PANE_FEATURES = ["language"] as const;
/** The facet argument that carries the tokens. */
export const PANE_FEATURES_ARG = "pane_features";

/**
 * `notes_chart_write`: this pane writes speaker notes, chart data and the hidden state by replacing
 * the slide with an updated copy (set_notes, set_chart_data, hide_slide, unhide_slide), and the
 * host lets it (Windows and Mac; not the web, LTSC 2024 or iPad). Only then does the package show
 * the operations and their rules. The write_support argument stays the informational write line
 * on every host.
 */
export const POWERPOINT_NOTES_CHART_WRITE_FEATURE = "notes_chart_write";

/**
 * `apply_master`: this pane applies a master from an uploaded file on this host (Windows; off on
 * Mac until measured, not on the web). The package shows apply_master only to such a pane.
 */
export const POWERPOINT_APPLY_MASTER_FEATURE = "apply_master";

/** The pane_features tokens for this host: the fixed ones, and those of the writes it has. */
export function powerpointPaneFeatures(
  support: Pick<PowerPointReadSupport, "writes" | "roundTrip" | "applyMaster">,
): string[] {
  return [
    ...POWERPOINT_PANE_FEATURES,
    ...(support.writes && support.roundTrip
      ? [POWERPOINT_NOTES_CHART_WRITE_FEATURE]
      : []),
    ...(support.writes && support.applyMaster
      ? [POWERPOINT_APPLY_MASTER_FEATURE]
      : []),
  ];
}

const SELECTION_SUMMARY_TIMEOUT_MS = 1500;
const MAX_LISTED = 12;
const MAX_NAME_CHARACTERS = 60;

/** The file name without its folder or extension; empty for a deck that was never saved. */
export function powerpointPresentationName(url: string | undefined): string {
  const file = (url ?? "").split(/[\\/]/).pop()?.split("?")[0] ?? "";
  let name = file;
  try {
    name = decodeURIComponent(file);
  } catch {
    // Keep the raw name.
  }
  return name.replace(/\.(pptx|pptm|ppt|potx|ppsx)$/i, "");
}

export function currentPowerPointPresentationName(): string {
  return powerpointPresentationName(globalThis.Office?.context?.document?.url);
}

/**
 * One line on what is selected, so a request like "shorten this" needs no read first. Only ids,
 * positions and shape names: the content stays behind the read tools.
 */
export async function readPowerPointSelectionSummary(
  support: PowerPointReadSupport,
): Promise<string> {
  if (!support.selection) return "Not readable in this PowerPoint version.";
  const read = runPowerPoint(async (context) => {
    const { presentation } = context;
    const all = presentation.slides.load("items/id");
    const slides = presentation.getSelectedSlides().load("items/id");
    const shapes = presentation.getSelectedShapes().load("items/id,items/name");
    await context.sync();
    const order = new Map(all.items.map((slide, i) => [slide.id, i + 1]));
    const listed = <T>(items: readonly T[], show: (item: T) => string) => {
      const shown = items.slice(0, MAX_LISTED).map(show).join(", ");
      const more = items.length - MAX_LISTED;
      return more > 0 ? `${shown} and ${more} more` : shown;
    };
    const slideText = listed(
      slides.items,
      (slide) => `${order.get(slide.id) ?? "?"} (id ${slide.id})`,
    );
    const shapeText = shapes.items.length
      ? `; selected shapes: ${listed(
          shapes.items,
          (shape) =>
            `"${capText(shape.name, MAX_NAME_CHARACTERS)}" (id ${shape.id})`,
        )}`
      : "";
    return slideText
      ? `Selected slides: ${slideText}${shapeText}.`
      : "Nothing is selected.";
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<string>((resolve) => {
    timer = setTimeout(
      () => resolve("Unknown: PowerPoint did not answer in time."),
      SELECTION_SUMMARY_TIMEOUT_MS,
    );
  });
  try {
    return await Promise.race([read, timeout]);
  } catch (error) {
    return `Unknown: ${powerpointErrorText(error)}`;
  } finally {
    clearTimeout(timer);
  }
}

export function powerpointTierText(support: PowerPointReadSupport): string {
  const limits = powerpointHostLimits(support);
  const version = support.highestVersion
    ? `PowerPointApi ${support.highestVersion}`
    : "below PowerPointApi 1.3";
  const tier = limits.length
    ? `${support.tier} (${version}); this host cannot read ${limits.join(", ")}`
    : `${support.tier} (${version})`;
  return hasFileRoute(support)
    ? `${tier}; slide reads also return ${POWERPOINT_FILE_CONTENT.slice(0, -1).join(", ")} and ${POWERPOINT_FILE_CONTENT.at(-1)} from the presentation file`
    : tier;
}

/**
 * One switch for notes, chart data and the hidden state: the pane declares notes_chart_write where
 * it writes them on this host (powerpointPaneFeatures), and the package hears the token where its
 * facet allows pane_features; the package shows set_notes, set_chart_data, hide_slide and
 * unhide_slide only on that token. So the reads, the token and the submission follow this, and
 * write_support is the informational write line only: whether a package advertises it decides
 * nothing.
 */
export const powerpointRoundTripOffered = (
  availableFacetArgs: ReadonlyMap<string, ReadonlySet<string>>,
): boolean =>
  availableFacetArgs
    .get(POWERPOINT_PRESENTATION_FACET_ID)
    ?.has(PANE_FEATURES_ARG) ?? false;

export function resolvePowerPointFacet(input: {
  support: PowerPointReadSupport;
  presentationName: string;
  selectionSummary: string;
  availableFacetIds: ReadonlySet<string>;
  availableFacetArgs: ReadonlyMap<string, ReadonlySet<string>>;
}): ActionFacetRequest | undefined {
  if (!input.availableFacetIds.has(POWERPOINT_PRESENTATION_FACET_ID))
    return undefined;
  const capabilities = powerpointCapabilities(input.support, {
    roundTripOffered: powerpointRoundTripOffered(input.availableFacetArgs),
  });
  return {
    id: POWERPOINT_PRESENTATION_FACET_ID,
    args: advertisedFacetArgs(
      {
        presentation_name: input.presentationName || "Untitled presentation",
        read_tier: powerpointTierText(input.support),
        selection_summary: input.selectionSummary,
        [POWERPOINT_WRITE_SUPPORT_ARG]:
          powerpointWriteSupportText(capabilities),
        pane_features: powerpointPaneFeatures(input.support).join(" "),
      },
      input.availableFacetArgs.get(POWERPOINT_PRESENTATION_FACET_ID),
    ),
  };
}
